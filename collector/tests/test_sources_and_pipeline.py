"""Tests for xbt_blake2b-only mocked collectors, Kilombino fallback, retries, and CLI --dry-run."""

from __future__ import annotations

import json
from datetime import datetime, timezone

import httpx
import pytest
import respx

from collector.config import (
    ChainSiloConfig,
    DEFAULT_TENANT_ID,
    KILOMBINO_WIDGET_URL,
    MRR_API_BASE,
    NICEHASH_API_BASE,
    PYBLOCK_CANDLES_URL,
    Settings,
    XBT_BLAKE2B_SILO,
    XBT_LIVE_WIDGET_URL,
)
from collector.http_client import get_json_with_retry
from collector.main import floor_to_15m_utc, main as cli_main, run_collection
from collector.sources.mrr import fetch_mrr_listings
from collector.sources.nicehash import fetch_nicehash_buy_info, fetch_nicehash_listings
from collector.sources.pyblock import fetch_pyblock_spot
from collector.sources.xbt_live import derive_block_reward_from_height, fetch_xbt_live_telemetry

SNAPSHOT_TS = datetime(2026, 12, 27, 16, 45, 0, tzinfo=timezone.utc)


def _foreign_silo() -> ChainSiloConfig:
    return ChainSiloConfig(
        chain_id="btc_sha256",
        display_label="BTC (SHA-256)",
        mrr_algo="sha256",
        nicehash_algos=("SHA256ASICBOOST",),
        native_unit="BTC/PH/day",
        btc_unit="BTC/PH/day",
        price_hash_unit="ph",
        btc_to_native_multiplier=1.0,
        min_hash_th=0.1,
    )


def test_floor_to_15m_utc() -> None:
    dt = datetime(2026, 12, 27, 16, 58, 42, 123456, tzinfo=timezone.utc)
    assert floor_to_15m_utc(dt) == datetime(2026, 12, 27, 16, 45, 0, tzinfo=timezone.utc)


def test_derive_block_reward_from_height() -> None:
    assert derive_block_reward_from_height(0) == 50.0
    assert derive_block_reward_from_height(210_000) == 25.0
    assert derive_block_reward_from_height(840_000) == 3.125
    assert derive_block_reward_from_height(987_813) == 3.125


def test_collectors_reject_non_xbt_blake2b_silos() -> None:
    foreign = _foreign_silo()
    with httpx.Client() as client:
        with pytest.raises(ValueError, match="xbt_blake2b"):
            fetch_mrr_listings(client, foreign, SNAPSHOT_TS)
        with pytest.raises(ValueError, match="xbt_blake2b"):
            fetch_nicehash_listings(client, foreign, SNAPSHOT_TS)


@respx.mock
def test_http_retry_recovers_from_transient_503_and_429() -> None:
    route = respx.get("https://example.test/data").mock(
        side_effect=[
            httpx.Response(503),
            httpx.Response(429, headers={"Retry-After": "0"}),
            httpx.Response(200, json={"ok": True}),
        ]
    )
    slept: list[float] = []
    with httpx.Client() as client:
        data = get_json_with_retry(
            client,
            "https://example.test/data",
            max_retries=3,
            base_backoff=0.01,
            sleep_fn=slept.append,
        )
    assert data == {"ok": True}
    assert route.call_count == 3
    assert len(slept) == 2


@respx.mock
def test_mrr_parses_mixed_units_new_rpi_idle_and_dual_btc_sats() -> None:
    route = respx.get(f"{MRR_API_BASE}/rig").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "total": "2",
                    "records": [
                        {
                            "id": "387552",
                            "type": "blake2b",
                            "online": True,
                            "status": {"status": "available", "rented": False, "online": True},
                            "rpi": "new",
                            "price": {"type": "th", "BTC": {"enabled": True, "price": "0.00002873"}},
                            "hashrate": {
                                "advertised": {"hash": 0.9, "type": "th"},
                                "last_15min": {"hash": "810000.0", "type": "mh"},  # 0.81 TH/s (90%)
                            },
                            "description": "<p>huge html omitted</p>",
                        },
                        {
                            "id": "384589",
                            "type": "blake2b",
                            "online": True,
                            "status": {"status": "rented", "rented": True, "online": True},
                            "rpi": "98.50",
                            "price": {"type": "th", "BTC": {"enabled": True, "price": "0.00003100"}},
                            "hashrate": {
                                "advertised": {"hash": 2.0, "type": "th"},
                                "last_15min": {"hash": "0.000", "type": "mh"},
                                "last_30min": {"hash": "0.000", "type": "mh"},
                                "last_5min": {"hash": "0.000", "type": "mh"},
                            },
                        },
                    ],
                },
            },
        )
    )

    with httpx.Client() as client:
        rows = fetch_mrr_listings(
            client,
            XBT_BLAKE2B_SILO,
            SNAPSHOT_TS,
            page_pause_seconds=0.0,
        )

    assert route.call_count == 1
    assert dict(route.calls[0].request.url.params)["type"] == "blake2b"
    assert len(rows) == 2
    by_id = {r.rig_id: r for r in rows}
    assert by_id["387552"].ask_btc_th_day == pytest.approx(0.00002873)
    assert by_id["387552"].ask_native_day == pytest.approx(2873.0)
    assert by_id["387552"].to_db_dict()["raw_payload"]["ask_btc_th_day"] == pytest.approx(0.00002873)
    assert by_id["387552"].posted_hash_th == pytest.approx(0.9)
    assert by_id["387552"].delivered_hash_th == pytest.approx(0.81)
    assert by_id["387552"].rpi_score is None
    assert "description" not in by_id["387552"].raw_payload

    assert by_id["384589"].status == "rented"
    assert by_id["384589"].delivered_hash_th is None
    assert by_id["384589"].rpi_score == pytest.approx(98.5)


@respx.mock
def test_nicehash_strictly_queries_blake2b_sia_and_handles_400_and_valid_orders() -> None:
    respx.get(f"{NICEHASH_API_BASE}/public/buy/info").mock(
        return_value=httpx.Response(
            200,
            json={"miningAlgorithms": [{"name": "BLAKE2B_SIA", "speed_text": "TH"}]},
        )
    )
    ob_route = respx.get(f"{NICEHASH_API_BASE}/hashpower/orderBook").mock(
        side_effect=[
            httpx.Response(400, json={"error": "bad algo"}),
            httpx.Response(
                200,
                json={
                    "stats": {
                        "BTC": {
                            "orders": [
                                {
                                    "id": "ord-b2b-1",
                                    "price": "0.00002950",
                                    "limit": "10.0",
                                    "acceptedSpeed": "8.5",
                                    "rigsCount": 12,
                                    "alive": True,
                                    "currencyMarket": "BTC",
                                }
                            ]
                        },
                        "USDT": {
                            "orders": [
                                {
                                    "id": "ord-usdt-ignore",
                                    "price": "1.5",
                                    "limit": "10.0",
                                    "acceptedSpeed": "9.0",
                                    "rigsCount": 3,
                                    "alive": True,
                                    "currencyMarket": "USDT",
                                }
                            ]
                        },
                    }
                },
            ),
        ]
    )

    with httpx.Client() as client:
        info = fetch_nicehash_buy_info(client)
        assert info["BLAKE2B_SIA"] == "th"

        unavailable_rows = fetch_nicehash_listings(client, XBT_BLAKE2B_SILO, SNAPSHOT_TS, info)
        assert unavailable_rows == []

        valid_rows = fetch_nicehash_listings(client, XBT_BLAKE2B_SILO, SNAPSHOT_TS, info)
        assert len(valid_rows) == 1
        assert valid_rows[0].ask_btc_th_day == pytest.approx(0.00002950)
        assert valid_rows[0].ask_native_day == pytest.approx(2950.0)
        assert valid_rows[0].posted_hash_th == pytest.approx(10.0)
        assert valid_rows[0].delivered_hash_th == pytest.approx(8.5)

    assert ob_route.call_count == 2
    for call in ob_route.calls:
        assert dict(call.request.url.params)["algorithm"] == "BLAKE2B_SIA"


@respx.mock
def test_pyblock_and_xbt_live_parsers() -> None:
    respx.get(PYBLOCK_CANDLES_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "ok": True,
                "now": {
                    "ts": 1798390140,
                    "last": 0.00353517,
                    "bid": 0.00353,
                    "ask": 0.00354,
                    "spm_usd": 49846,
                    "btc_usd": 176.21,
                    "vol24_btc": 2000.0,
                    "stale": False,
                },
            },
        )
    )
    respx.get(XBT_LIVE_WIDGET_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "price": 175.24,
                "btcUsd": 49865.7,
                "xbtPerBtc": 0.003514,
                "height": 987812,
                "hashrate": 38873984328358670,
                "difficulty": 25917030819676480000,
                "blocks24h": 145,
            },
        )
    )
    with httpx.Client() as client:
        spot = fetch_pyblock_spot(client)
        telem = fetch_xbt_live_telemetry(client)

    assert spot is not None
    assert spot.xbt_usd == pytest.approx(176.21)
    assert spot.btc_usd == pytest.approx(49846.0)
    assert spot.xbt_per_btc == pytest.approx(0.00353517)
    assert spot.spot_vol_btc_24h == pytest.approx(2000.0 * 0.00353517)
    assert spot.spot_vol_usd_24h == pytest.approx(2000.0 * 176.21)

    assert telem is not None
    assert telem.source == "xbt_live"
    assert telem.height == 987812
    assert telem.block_reward == pytest.approx(3.125)
    assert telem.net_hash_ths == pytest.approx(38873.98432835867)


@respx.mock
def test_xbt_live_falls_back_to_mempool_kilombino() -> None:
    respx.get(XBT_LIVE_WIDGET_URL).mock(side_effect=httpx.ReadTimeout("xbt.live down"))
    respx.get(KILOMBINO_WIDGET_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "height": 987813,
                "networkHashps": 44340514661550860,
                "difficulty": 6034278967.342451,
                "xbtUsd": 172.17,
                "spamUsd": 49924.9,
                "xbtPoolsats": 344858,
            },
        )
    )
    with httpx.Client() as client:
        telem = fetch_xbt_live_telemetry(client, max_retries=0, enable_fallback=True)

    assert telem is not None
    assert telem.source == "mempool_kilombino"
    assert telem.chain_id == "xbt_blake2b"
    assert telem.height == 987813
    assert telem.block_reward == pytest.approx(3.125)
    assert telem.net_hash_ths == pytest.approx(44340.51466155086)
    assert telem.difficulty == pytest.approx(6034278967.342451)
    assert telem.xbt_per_btc_fallback == pytest.approx(0.00344858)
    assert telem.xbt_usd_fallback == pytest.approx(172.17)
    assert telem.btc_usd_fallback == pytest.approx(49924.9)


@respx.mock
def test_xbt_live_parses_blocks_height_when_top_level_null() -> None:
    respx.get(XBT_LIVE_WIDGET_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "height": None,
                "hashrate": 39163913857141420,
                "difficulty": 6034278967.342451,
                "price": 172.66,
                "btcUsd": 50151.83,
                "xbtPerBtc": 0.00344274,
                "blocks": [{"height": 987832, "pool": "AlphaPool"}],
            },
        )
    )
    with httpx.Client() as client:
        telem = fetch_xbt_live_telemetry(client, max_retries=0, enable_fallback=True)

    assert telem is not None
    assert telem.source == "xbt_live"
    assert telem.height == 987832
    assert telem.difficulty == pytest.approx(6034278967.342451)
    assert telem.block_reward == pytest.approx(3.125)


@respx.mock
def test_xbt_live_falls_back_when_difficulty_is_null() -> None:
    respx.get(XBT_LIVE_WIDGET_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "height": 987832,
                "hashrate": 39163913857141420,
                "difficulty": None,
            },
        )
    )
    respx.get(KILOMBINO_WIDGET_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "height": 987834,
                "networkHashps": 49136340079172820,
                "difficulty": 6034278967.342451,
                "xbtUsd": 172.8,
                "spamUsd": 50107.9,
                "xbtPoolsats": 344856,
            },
        )
    )
    with httpx.Client() as client:
        telem = fetch_xbt_live_telemetry(client, max_retries=0, enable_fallback=True)

    assert telem is not None
    assert telem.source == "mempool_kilombino"
    assert telem.difficulty == pytest.approx(6034278967.342451)
    assert telem.height == 987834


@respx.mock
def test_graceful_fallback_on_upstream_timeouts_skips_write() -> None:
    respx.get(PYBLOCK_CANDLES_URL).mock(side_effect=httpx.ReadTimeout("timeout"))
    respx.get(XBT_LIVE_WIDGET_URL).mock(side_effect=httpx.ReadTimeout("timeout"))
    respx.get(KILOMBINO_WIDGET_URL).mock(side_effect=httpx.ReadTimeout("timeout"))
    respx.get(f"{NICEHASH_API_BASE}/public/buy/info").mock(side_effect=httpx.ReadTimeout("timeout"))
    respx.get(f"{MRR_API_BASE}/rig").mock(side_effect=httpx.ReadTimeout("timeout"))
    respx.get(f"{NICEHASH_API_BASE}/hashpower/orderBook").mock(side_effect=httpx.ReadTimeout("timeout"))

    class _SpyRepo:
        def __init__(self) -> None:
            self.raw_calls = 0
            self.snap_calls = 0
            self.rollup_calls = 0

        def upsert_raw_listings(self, records):
            self.raw_calls += 1

        def upsert_survey_snapshot(self, record):
            self.snap_calls += 1

        def rollup_daily_tickers(self, chain_ids=("xbt_blake2b",), ticker_date=None, tenant_id=None):
            self.rollup_calls += 1
            return []

    spy = _SpyRepo()
    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_service_role_key="fake-service-key",
        tenant_id=DEFAULT_TENANT_ID,
        mrr_api_key=None,
        mrr_api_secret=None,
        http_timeout_seconds=1.0,
        http_max_retries=0,
        mrr_max_pages=1,
        enable_kilombino_fallback=True,
        log_level="WARNING",
    )

    with httpx.Client() as client:
        result = run_collection(
            settings=settings,
            snapshot_ts=SNAPSHOT_TS,
            dry_run=False,
            http_client=client,
            repository=spy,  # type: ignore[arg-type]
        )

    assert result["chain_id"] == "xbt_blake2b"
    assert result["skipped_write"] is True
    assert result["snapshot"] is None
    assert result["snapshot_btc_th_day"] is None
    assert spy.raw_calls == 0
    assert spy.snap_calls == 0
    assert spy.rollup_calls == 0


@respx.mock
def test_cli_dry_run_outputs_single_chain_dual_unit_json(capsys: pytest.CaptureFixture[str]) -> None:
    respx.get(PYBLOCK_CANDLES_URL).mock(
        return_value=httpx.Response(
            200,
            json={"ok": True, "now": {"ts": 1, "last": 0.0035, "spm_usd": 50000, "btc_usd": 175}},
        )
    )
    respx.get(XBT_LIVE_WIDGET_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "height": 987812,
                "hashrate": 38873984328358670,
                "difficulty": 2.59e19,
                "xbtPerBtc": 0.0035,
            },
        )
    )
    respx.get(f"{NICEHASH_API_BASE}/public/buy/info").mock(
        return_value=httpx.Response(200, json={"miningAlgorithms": []})
    )
    respx.get(f"{MRR_API_BASE}/rig").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "total": "1",
                    "records": [
                        {
                            "id": "101",
                            "type": "blake2b",
                            "online": True,
                            "status": {"status": "available", "rented": False, "online": True},
                            "rpi": "95.0",
                            "price": {"type": "th", "BTC": {"enabled": True, "price": "0.00003000"}},
                            "hashrate": {
                                "advertised": {"hash": 2.0, "type": "th"},
                                "last_15min": {"hash": "1700000", "type": "mh"},
                            },
                        }
                    ],
                },
            },
        )
    )
    respx.get(f"{NICEHASH_API_BASE}/hashpower/orderBook").mock(
        return_value=httpx.Response(400, json={"error": "unsupported"})
    )

    exit_code = cli_main(["--dry-run", "--snapshot-ts", "2026-12-27T16:45:12Z"])
    assert exit_code == 0

    captured = capsys.readouterr()
    parsed = json.loads(captured.out)
    assert parsed["chain_id"] == "xbt_blake2b"
    assert parsed["dry_run"] is True
    assert parsed["snapshot_ts"] == "2026-12-27T16:45:00Z"
    assert parsed["sources_status"]["xbt_live"]["active_source"] == "xbt_live"

    snap = parsed["snapshot"]
    snap_btc = parsed["snapshot_btc_th_day"]
    assert snap["chain_id"] == "xbt_blake2b"
    assert snap["rent_p50_median"] == pytest.approx(3000.0)
    assert snap_btc["unit"] == "BTC/TH/day"
    assert snap_btc["rent_p50_median"] == pytest.approx(0.00003)
    assert snap["avg_delivery_eff_pct"] == pytest.approx(85.0)
    assert snap["network_yield_native"] is not None
    assert snap["regime_signal"] in ("BUY_SPOT", "NEUTRAL", "RENT_HASH")


def test_xbt_live_normalizes_raw_hash_difficulty():
    from collector.sources.xbt_live import parse_kilombino_payload, parse_xbt_live_payload

    std_diff = 5_588_258_188.78
    raw_hash_diff = std_diff * 4_294_967_296.0  # ~2.400e19

    t_live = parse_xbt_live_payload(
        {
            "height": 1_000_000,
            "hashrate": 4.839e16,
            "difficulty": raw_hash_diff,
            "blockReward": 3.125,
        }
    )
    assert t_live is not None
    assert t_live.difficulty == pytest.approx(std_diff, rel=1e-9)

    t_kilo = parse_kilombino_payload(
        {
            "height": 1_000_000,
            "networkHashps": 4.756e16,
            "difficulty": std_diff,
            "blockReward": 3.125,
        }
    )
    assert t_kilo is not None
    assert t_kilo.difficulty == pytest.approx(std_diff, rel=1e-9)

