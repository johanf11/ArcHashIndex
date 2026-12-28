"""Unit tests for Arc Hash Index 2.0 Data Lake (`collector/v2_lake.py`)."""

from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any

import httpx
import pytest
import respx

from collector import v2_lake
from collector.analytics import compute_survey_snapshot
from collector.config import (
    DEFAULT_TENANT_ID,
    MRR_API_BASE,
    NICEHASH_API_BASE,
    PRIMARY_CHAIN_ID,
    PYBLOCK_CANDLES_URL,
    Settings,
    XBT_BLAKE2B_SILO,
    XBT_LIVE_WIDGET_URL,
)
from collector.main import run_collection
from collector.models import ExchangeSpotData, NetworkTelemetry, RawListingRecord

SNAPSHOT_TS = datetime(2026, 12, 28, 0, 45, 0, tzinfo=timezone.utc)


def _make_listing(
    rig_id: str,
    ask_sats: float,
    *,
    status: str = "available",
    posted_th: float = 1.0,
    owner: str | None = "alice",
    is_outlier_filtered: bool = False,
) -> RawListingRecord:
    return RawListingRecord(
        chain_id=PRIMARY_CHAIN_ID,
        snapshot_ts=SNAPSHOT_TS,
        source="mrr",
        rig_id=rig_id,
        posted_hash_th=posted_th,
        delivered_hash_th=posted_th * 0.85,
        ask_native_day=ask_sats,
        ask_btc_th_day=ask_sats / 100_000_000.0,
        native_unit="sats/TH/day",
        status=status,
        is_online=True,
        rpi_score=95.0,
        tenant_id=DEFAULT_TENANT_ID,
        is_outlier_filtered=is_outlier_filtered,
        owner=owner,
    )


def _sample_telemetry() -> NetworkTelemetry:
    return NetworkTelemetry(
        source="xbt_live",
        chain_id=PRIMARY_CHAIN_ID,
        height=988_000,
        block_reward=3.125,
        net_hash_hs=450e12,
        net_hash_ths=450.0,
        difficulty=65_000.0,
        blocks_per_day=144.0,
        blocks_24h_observed=144,
    )


def _sample_spot() -> ExchangeSpotData:
    return ExchangeSpotData(
        source="pyblock",
        ts=1798418700,
        xbt_usd=180.0,
        btc_usd=50_000.0,
        xbt_per_btc=0.0036,
        spot_vol_btc_24h=10.0,
        spot_vol_usd_24h=500_000.0,
    )


def test_efficiency_tiers_math_and_validation() -> None:
    base_sats = 1000.0
    assert v2_lake.calculate_efficiency_tier(base_sats, 0.75) == pytest.approx(1373.3333)
    assert v2_lake.calculate_efficiency_tier(base_sats, 0.80) == pytest.approx(1287.5)
    assert v2_lake.calculate_efficiency_tier(base_sats, 0.85) == pytest.approx(1211.7647)
    assert v2_lake.calculate_efficiency_tier(base_sats, 0.90) == pytest.approx(1144.4444)

    with pytest.raises(ValueError, match="strictly positive"):
        v2_lake.calculate_efficiency_tier(1000.0, 0.0)
    with pytest.raises(ValueError, match="strictly positive"):
        v2_lake.calculate_efficiency_tier(1000.0, -0.5)


def test_bid_ask_spread_calculation_and_null_safety() -> None:
    assert v2_lake.compute_bid_ask_spread(1250.50, 1100.25) == pytest.approx(150.25)
    assert v2_lake.compute_bid_ask_spread(1000.0, 1120.0) == pytest.approx(-120.0)
    assert v2_lake.compute_bid_ask_spread(None, 1100.0) is None
    assert v2_lake.compute_bid_ask_spread(1250.0, None) is None


def test_herfindahl_index_and_owner_hhi() -> None:
    assert v2_lake.calculate_herfindahl_index([100.0]) == 10000.0
    assert v2_lake.calculate_herfindahl_index([50.0, 50.0]) == 5000.0
    assert v2_lake.calculate_herfindahl_index([]) is None

    listings = [
        _make_listing("r1", 2800.0, posted_th=3.0, owner="alice"),
        _make_listing("r2", 2900.0, posted_th=1.0, owner="bob"),
        _make_listing("r3", 99999.0, posted_th=100.0, owner="whale", is_outlier_filtered=True),
    ]
    # Valid capacity shares: alice = 75%, bob = 25% -> 75^2 + 25^2 = 5625 + 625 = 6250.0
    assert v2_lake.compute_owner_hhi(listings) == 6250.0


def test_rolling_volatility_graceful_null_and_populated() -> None:
    # Insufficient trailing points -> gracefully None
    assert (
        v2_lake.compute_rolling_volatility_pct(
            [1.0] * 23,
            1.02,
            min_points=24,
            max_points=96,
        )
        is None
    )
    assert (
        v2_lake.compute_rolling_volatility_pct(
            [],
            1.02,
            min_points=24,
            max_points=96,
        )
        is None
    )
    assert (
        v2_lake.compute_rolling_volatility_pct(
            [1.0] * 30,
            None,
            min_points=24,
            max_points=96,
        )
        is None
    )

    # Sufficient trailing points with alternating +/-2% moves -> positive annualized vol %
    trailing = [1.00 if i % 2 == 0 else 1.02 for i in range(30)]
    vol = v2_lake.compute_rolling_volatility_pct(
        trailing,
        1.00,
        min_points=24,
        max_points=96,
    )
    assert vol is not None
    assert vol > 0
    assert math.isfinite(vol)


class _FakeQueryBuilder:
    def __init__(
        self,
        schema_name: str,
        table_name: str,
        *,
        trailing_rows: list[dict[str, Any]],
        recorded_upserts: list[dict[str, Any]],
    ) -> None:
        self.schema_name = schema_name
        self.table_name = table_name
        self._trailing_rows = trailing_rows
        self._recorded_upserts = recorded_upserts
        self._mode: str | None = None
        self._range_start = 0
        self._range_end = 999

    def select(self, *_args: Any, **_kwargs: Any) -> "_FakeQueryBuilder":
        self._mode = "select"
        return self

    def eq(self, *_args: Any, **_kwargs: Any) -> "_FakeQueryBuilder":
        return self

    def lt(self, *_args: Any, **_kwargs: Any) -> "_FakeQueryBuilder":
        return self

    def order(self, *_args: Any, **_kwargs: Any) -> "_FakeQueryBuilder":
        return self

    def range(self, start: int, end: int) -> "_FakeQueryBuilder":
        self._range_start = start
        self._range_end = end
        return self

    def upsert(self, payload: Any, *, on_conflict: str) -> "_FakeQueryBuilder":
        self._mode = "upsert"
        self._recorded_upserts.append(
            {
                "schema": self.schema_name,
                "table": self.table_name,
                "on_conflict": on_conflict,
                "payload": payload,
            }
        )
        return self

    def execute(self) -> Any:
        if self._mode == "select":
            sliced = self._trailing_rows[self._range_start : self._range_end + 1]
            return type("Resp", (), {"data": sliced})()
        return type("Resp", (), {"data": []})()


class _FakeSchemaClient:
    def __init__(
        self,
        schema_name: str,
        *,
        trailing_rows: list[dict[str, Any]],
        recorded_upserts: list[dict[str, Any]],
    ) -> None:
        self.schema_name = schema_name
        self._trailing_rows = trailing_rows
        self._recorded_upserts = recorded_upserts

    def table(self, table_name: str) -> _FakeQueryBuilder:
        return _FakeQueryBuilder(
            self.schema_name,
            table_name,
            trailing_rows=self._trailing_rows,
            recorded_upserts=self._recorded_upserts,
        )


class _FakeSupabaseClient:
    def __init__(self, trailing_rows: list[dict[str, Any]] | None = None) -> None:
        self.trailing_rows = trailing_rows or []
        self.upserts: list[dict[str, Any]] = []

    def schema(self, schema_name: str) -> _FakeSchemaClient:
        return _FakeSchemaClient(
            schema_name,
            trailing_rows=self.trailing_rows,
            recorded_upserts=self.upserts,
        )


class _FakeRepository:
    def __init__(self, trailing_rows: list[dict[str, Any]] | None = None) -> None:
        self.client = _FakeSupabaseClient(trailing_rows=trailing_rows)
        self.raw_upserted = False
        self.snapshot_upserted = False

    def fetch_previous_raw_listings(self, *_args: Any, **_kwargs: Any) -> None:
        return None

    def upsert_raw_listings(self, *_args: Any, **_kwargs: Any) -> int:
        self.raw_upserted = True
        return 1

    def upsert_survey_snapshot(self, *_args: Any, **_kwargs: Any) -> dict[str, Any]:
        self.snapshot_upserted = True
        return {}

    def rollup_daily_tickers(self, *_args: Any, **_kwargs: Any) -> list[Any]:
        return []


def test_write_snapshot_idempotent_upserts_and_graceful_null_vol() -> None:
    listings = [
        _make_listing("r1", 3000.0, status="available", posted_th=2.0, owner="alice"),
        _make_listing("r2", 2800.0, status="rented", posted_th=2.0, owner="bob"),
    ]
    snapshot = compute_survey_snapshot(
        chain_id=PRIMARY_CHAIN_ID,
        snapshot_ts=SNAPSHOT_TS,
        listings=listings,
        silo=XBT_BLAKE2B_SILO,
        telemetry=_sample_telemetry(),
        spot_data=_sample_spot(),
    )
    assert snapshot is not None

    # Only 5 trailing rows -> all 3 volatility columns must gracefully be None
    repo = _FakeRepository(
        trailing_rows=[{"snapshot_ts": f"2026-12-28T00:{i:02d}:00Z", "usd_th_day": 1.45} for i in range(5)]
    )
    payloads = v2_lake.write_snapshot(
        repository=repo,
        snapshot=snapshot,
        listings=listings,
        telemetry=_sample_telemetry(),
        pool_records=[
            {
                "pool_name": "ArcPool",
                "share_hashrate_pct": 12.5,
                "blocks_found_24h": 18,
                "avg_fee_per_block": 0.01,
                "pool_delivered_eff_pct": 91.2,
                "payout_method": "DATUM",
            }
        ],
        dry_run=False,
    )

    hp = payloads["hashprice_series"]
    assert hp["chain_id"] == PRIMARY_CHAIN_ID
    assert hp["sats_th_day"] == pytest.approx(2900.0)
    assert hp["btc_th_day"] == pytest.approx(0.000029)
    assert hp["usd_th_day"] == pytest.approx(1.45)
    assert hp["eff_75_sats"] == pytest.approx(v2_lake.calculate_efficiency_tier(2900.0, 0.75))
    assert hp["eff_80_sats"] == pytest.approx(v2_lake.calculate_efficiency_tier(2900.0, 0.80))
    assert hp["eff_85_sats"] == pytest.approx(v2_lake.calculate_efficiency_tier(2900.0, 0.85))
    assert hp["eff_90_sats"] == pytest.approx(v2_lake.calculate_efficiency_tier(2900.0, 0.90))
    assert hp["vol_24h_pct"] is None
    assert hp["vol_7d_pct"] is None
    assert hp["vol_30d_pct"] is None

    micro = payloads["market_microstructure"]
    assert micro["rent_p50_available"] == pytest.approx(3000.0)
    assert micro["rent_p50_rented"] == pytest.approx(2800.0)
    assert micro["bid_ask_spread_sats"] == pytest.approx(200.0)
    assert micro["hhi_score"] == 5000.0
    assert micro["unique_owners_count"] == 2

    epochs = payloads["onchain_epochs"]
    assert epochs is not None
    assert epochs["block_height"] == 988_000
    assert epochs["avg_block_time_sec"] == pytest.approx(600.0)
    assert 0.0 <= epochs["epoch_progress_pct"] < 100.0

    # Verify idempotent upsert calls & exact conflict targets
    by_table = {u["table"]: u for u in repo.client.upserts}
    assert set(by_table.keys()) == {
        "hashprice_series",
        "onchain_epochs",
        "market_microstructure",
        "pool_telemetry",
    }
    assert all(u["schema"] == "ahi_v2" for u in repo.client.upserts)
    assert by_table["hashprice_series"]["on_conflict"] == "chain_id,snapshot_ts"
    assert by_table["onchain_epochs"]["on_conflict"] == "chain_id,snapshot_ts"
    assert by_table["market_microstructure"]["on_conflict"] == "chain_id,snapshot_ts"
    assert by_table["pool_telemetry"]["on_conflict"] == "chain_id,snapshot_ts,pool_name"


def test_write_snapshot_dry_run_skips_db_calls() -> None:
    listings = [_make_listing("r1", 2500.0, status="available", posted_th=1.0, owner="alice")]
    snapshot = compute_survey_snapshot(
        chain_id=PRIMARY_CHAIN_ID,
        snapshot_ts=SNAPSHOT_TS,
        listings=listings,
        silo=XBT_BLAKE2B_SILO,
        telemetry=_sample_telemetry(),
        spot_data=_sample_spot(),
    )
    assert snapshot is not None
    repo = _FakeRepository()
    preview = v2_lake.write_snapshot(
        repository=repo,
        snapshot=snapshot,
        listings=listings,
        telemetry=_sample_telemetry(),
        dry_run=True,
    )
    assert repo.client.upserts == []
    assert preview["hashprice_series"]["chain_id"] == PRIMARY_CHAIN_ID
    assert preview["onchain_epochs"]["block_height"] == 988_000
    assert preview["market_microstructure"]["hhi_score"] == 10000.0


@respx.mock
def test_main_run_collection_non_blocking_on_v2_error_and_dry_run_preview(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    respx.get(PYBLOCK_CANDLES_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "ok": True,
                "now": {
                    "ts": 1798418700,
                    "last": 0.0036,
                    "spm_usd": 50000.0,
                    "btc_usd": 180.0,
                    "vol24_btc": 10.0,
                    "stale": False,
                },
            },
        )
    )
    respx.get(XBT_LIVE_WIDGET_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "height": 988000,
                "hashrate": 450e12,
                "difficulty": 65000.0,
                "blockReward": 3.125,
                "blocks24h": 144,
            },
        )
    )
    respx.get(f"{NICEHASH_API_BASE}/public/buy/info").mock(
        return_value=httpx.Response(200, json={"miningAlgorithms": []})
    )
    respx.get(f"{NICEHASH_API_BASE}/hashpower/orderBook").mock(
        return_value=httpx.Response(200, json={"stats": {"BTC": {"orders": []}}})
    )
    respx.get(f"{MRR_API_BASE}/rig").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "total": "2",
                    "records": [
                        {
                            "id": "101",
                            "type": "blake2b",
                            "owner": "alice",
                            "online": True,
                            "status": {"status": "available", "rented": False, "online": True},
                            "price": {"type": "th", "BTC": {"enabled": True, "price": "0.00003000"}},
                            "hashrate": {"advertised": {"hash": 2.0, "type": "th"}},
                        },
                        {
                            "id": "102",
                            "type": "blake2b",
                            "owner": "bob",
                            "online": True,
                            "status": {"status": "rented", "rented": True, "online": True},
                            "price": {"type": "th", "BTC": {"enabled": True, "price": "0.00002800"}},
                            "hashrate": {"advertised": {"hash": 2.0, "type": "th"}},
                        },
                    ],
                },
            },
        )
    )

    settings = Settings(
        supabase_url=None,
        supabase_service_role_key=None,
        tenant_id=DEFAULT_TENANT_ID,
        mrr_api_key=None,
        mrr_api_secret=None,
        http_timeout_seconds=5.0,
        http_max_retries=1,
        mrr_max_pages=1,
        enable_kilombino_fallback=False,
        log_level="WARNING",
    )

    # 1. Dry-run includes ahi_v2 preview payload and preserves exact 22-column csv_row
    dry_result = run_collection(
        settings=settings,
        snapshot_ts=SNAPSHOT_TS,
        dry_run=True,
        rollup_daily=False,
    )
    assert len(dry_result["csv_row"]) == 22
    assert "ahi_v2" in dry_result
    assert dry_result["ahi_v2"]["hashprice_series"]["sats_th_day"] == pytest.approx(2900.0)
    assert dry_result["ahi_v2"]["market_microstructure"]["bid_ask_spread_sats"] == pytest.approx(200.0)

    # 2. Live run with failing v2_lake.write_snapshot NEVER blocks v1 harvest
    def _boom(**_kwargs: Any) -> dict[str, Any]:
        raise RuntimeError("simulated ahi_v2 failure")

    monkeypatch.setattr(v2_lake, "write_snapshot", _boom)
    repo = _FakeRepository()
    live_result = run_collection(
        settings=settings,
        snapshot_ts=SNAPSHOT_TS,
        dry_run=False,
        rollup_daily=False,
        repository=repo,
    )
    assert repo.raw_upserted is True
    assert repo.snapshot_upserted is True
    assert live_result["skipped_write"] is False
    assert len(live_result["csv_row"]) == 22
    assert live_result["ahi_v2"] == {"ok": False, "error": "simulated ahi_v2 failure"}


def test_parse_xbt_live_and_kilombino_onchain_epoch_fields() -> None:
    from collector.sources.xbt_live import parse_kilombino_payload, parse_xbt_live_payload

    xbt_parsed = parse_xbt_live_payload(
        {
            "height": 987877,
            "hashrate": 39752697556322460,
            "difficulty": 5588258188.78,
            "blocks24h": 166,
            "retarget": {
                "change": 0.69044956,
                "remainingBlocks": 1979,
                "eta": 1799603945530,
            },
        }
    )
    assert xbt_parsed is not None
    assert xbt_parsed.est_retarget_pct == pytest.approx(0.69044956)
    assert xbt_parsed.est_retarget_ts is not None
    assert xbt_parsed.est_retarget_ts.tzinfo == timezone.utc
    assert xbt_parsed.fee_share_pct is None
    assert xbt_parsed.mempool_tx_count is None

    kb_parsed = parse_kilombino_payload(
        {
            "height": 987877,
            "networkHashps": 54308581918067020,
            "difficulty": 5588258188.78,
            "difficultyChangePct": 0.544818,
            "difficultyRetargetDate": 1799606092365,
            "cleanBlockTxs": 641,
            "recentBlocks": [
                {"height": 987877, "totalFees": 312_500},
                {"height": 987876, "totalFees": 312_500},
            ],
        }
    )
    assert kb_parsed is not None
    assert kb_parsed.est_retarget_pct == pytest.approx(0.544818)
    assert kb_parsed.est_retarget_ts is not None
    # 312,500 sats fee / (312,500,000 + 312,500) = 0.0999%
    assert kb_parsed.fee_share_pct == pytest.approx(0.0999)
    assert kb_parsed.mempool_tx_count == 641


def test_onchain_epochs_derives_retarget_pct_and_preserves_null_fallbacks() -> None:
    listings = [_make_listing("r1", 2800.0, status="available", posted_th=1.0, owner="alice")]
    snapshot = compute_survey_snapshot(
        chain_id=PRIMARY_CHAIN_ID,
        snapshot_ts=SNAPSHOT_TS,
        listings=listings,
        silo=XBT_BLAKE2B_SILO,
        telemetry=_sample_telemetry(),
        spot_data=_sample_spot(),
    )
    assert snapshot is not None

    # 1. Upstream est_retarget_pct omitted, blocks_24h_observed=160 -> avg_block_time=540s -> +11.11%
    derived_telem = NetworkTelemetry(
        source="xbt_live",
        chain_id=PRIMARY_CHAIN_ID,
        height=988_000,
        block_reward=3.125,
        net_hash_hs=450e12,
        net_hash_ths=450.0,
        difficulty=65_000.0,
        blocks_24h_observed=160,
    )
    payloads = v2_lake.build_v2_payloads(
        snapshot=snapshot,
        listings=listings,
        telemetry=derived_telem,
    )
    ep = payloads["onchain_epochs"]
    assert ep["avg_block_time_sec"] == pytest.approx(540.0)
    assert ep["est_retarget_pct"] == pytest.approx(11.11)
    assert ep["fee_share_pct"] is None
    assert ep["mempool_tx_count"] is None

    # 2. Both upstream est_retarget_pct and blocks_24h_observed omitted -> gracefully NULL
    sparse_telem = NetworkTelemetry(
        source="mempool_kilombino",
        chain_id=PRIMARY_CHAIN_ID,
        height=988_000,
        block_reward=3.125,
        net_hash_hs=450e12,
        net_hash_ths=450.0,
        difficulty=65_000.0,
        blocks_24h_observed=None,
    )
    sparse_ep = v2_lake.build_v2_payloads(
        snapshot=snapshot,
        listings=listings,
        telemetry=sparse_telem,
    )["onchain_epochs"]
    assert sparse_ep["est_retarget_pct"] is None
    assert sparse_ep["fee_share_pct"] is None
    assert sparse_ep["mempool_tx_count"] is None

