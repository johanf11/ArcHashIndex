"""Fixture-backed unit tests for TideHash order-book collector & analytics guardrails."""

from __future__ import annotations

from datetime import datetime, timezone

import httpx

from collector.analytics import compute_survey_snapshot
from collector.config import DEFAULT_TENANT_ID, XBT_BLAKE2B_SILO
from collector.models import RawListingRecord
from collector.sources.tidehash import (
    fetch_tidehash_listings,
    normalize_tidehash_orderbook,
    parse_tidehash_tertiary_network,
    parse_tidehash_tertiary_spot,
)


def _sample_ts() -> datetime:
    return datetime(2026, 12, 30, 1, 0, tzinfo=timezone.utc)


def test_tiingo_normalization_and_queued_exclusion() -> None:
    pricing = {"btc_usd": 48_000.0, "xbt_usd_rate": 148.0, "min_bid_usd_th_day": 1.23}
    orderbook = {
        "base_price_usd_th_day": 1.23,
        "available_ths": 0.0,
        "capacity_ths": 200.0,
        "bids": [
            {
                "price_usd_th_day": 1.92,
                "speed_ths": 120.0,
                "measured_ths": 118.5,
                "state": "running",
                "alloc_row": 0,
            },
            {
                "price_usd_th_day": 1.44,
                "speed_ths": 80.0,
                "measured_ths": 79.0,
                "state": "running",
                "alloc_row": 1,
            },
            {
                "price_usd_th_day": 1.25,
                "speed_ths": 50.0,
                "state": "queued",
                "alloc_row": 2,
            },
        ],
    }
    stats = {
        "capacity_ths": 200.0,
        "allocated_ths": 200.0,
        "available_ths": 0.0,
        "accepted": 9900,
        "rejected": 100,
        "connected_miners": 42,
    }

    rows, telemetry = normalize_tidehash_orderbook(
        pricing_payload=pricing,
        orderbook_payload=orderbook,
        stats_payload=stats,
        silo=XBT_BLAKE2B_SILO,
        snapshot_ts=_sample_ts(),
        tenant_id=DEFAULT_TENANT_ID,
        verified_btc_usd=48_000.0,
        verified_xbt_usd=148.0,
    )

    # available_ths == 0.0 -> no synthetic available row; queued bid excluded -> 2 rows
    assert len(rows) == 2
    assert all(r.status == "rented" for r in rows)
    assert all(r.source == "tidehash" for r in rows)
    assert all(r.stale_reject_pct is None for r in rows)

    first = rows[0]
    # (1.92 / 48000) * 1e8 = 4000.0 sats/TH/day
    assert first.ask_native_day == 4000.0
    assert first.raw_payload["price_usd_th_day"] == 1.92
    assert first.raw_payload["btc_usd_ref"] == 48_000.0
    assert first.raw_payload["fee_pct"] == 0.0
    assert abs(first.raw_payload["price_xbt_th_day"] - (1.92 / 148.0)) < 1e-6
    assert first.raw_payload["is_synthetic"] is False

    assert telemetry is not None
    assert telemetry.running_bids_count == 2
    assert telemetry.queued_bids_excluded == 1
    assert telemetry.stale_reject_pct == 1.0  # 100 / 10000 * 100
    assert telemetry.fleet_utilization_pct == 100.0


def test_available_ths_positive_emits_single_synthetic_row() -> None:
    orderbook = {
        "base_price_usd_th_day": 1.20,
        "available_ths": 50.0,
        "capacity_ths": 200.0,
        "bids": [
            {"price_usd_th_day": 1.44, "speed": 150.0, "state": "running", "alloc_row": 0}
        ],
    }
    rows, telemetry = normalize_tidehash_orderbook(
        pricing_payload={"min_bid_usd_th_day": 1.20, "btc_usd": 48_000.0, "xbt_usd": 148.0},
        orderbook_payload=orderbook,
        stats_payload=None,
        silo=XBT_BLAKE2B_SILO,
        snapshot_ts=_sample_ts(),
        tenant_id=DEFAULT_TENANT_ID,
    )
    assert len(rows) == 2
    avail = [r for r in rows if r.status == "available"]
    assert len(avail) == 1
    assert avail[0].rig_id == "tidehash-base-avail"
    assert avail[0].posted_hash_th == 50.0
    assert avail[0].ask_native_day == 2500.0  # (1.20 / 48000) * 1e8
    assert avail[0].raw_payload["is_synthetic"] is True
    assert telemetry is not None and telemetry.available_ths == 50.0


def test_tertiary_spot_rejects_inverted_btc_usd() -> None:
    # Inverted XBT price (148) passed as btc_usd must be rejected by Tiingo sanity check
    assert parse_tidehash_tertiary_spot({"btc_usd": 148.0, "xbt_usd_rate": 48_000.0}) is None
    spot = parse_tidehash_tertiary_spot({"btc_usd": 48_000.0, "xbt_usd_rate": 148.0})
    assert spot is not None
    assert spot.source == "tidehash_tertiary_fallback"
    assert spot.btc_usd == 48_000.0
    assert spot.xbt_usd == 148.0

    net = parse_tidehash_tertiary_network(
        {"block_height": 988173, "difficulty": 5.588e9, "network_hashrate_ths": 40520.47},
        chain_id="xbt_blake2b",
    )
    assert net is not None
    assert net.source == "tidehash_tertiary_fallback"


def test_fetch_handles_403_and_timeouts_gracefully() -> None:
    def handler_403(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, text="Forbidden")

    with httpx.Client(transport=httpx.MockTransport(handler_403)) as client:
        rows, telemetry, status = fetch_tidehash_listings(
            client,
            XBT_BLAKE2B_SILO,
            _sample_ts(),
            tenant_id=DEFAULT_TENANT_ID,
            max_retries=1,
        )
        assert rows == []
        assert telemetry is None
        assert status["ok"] is False

    def handler_timeout(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    with httpx.Client(transport=httpx.MockTransport(handler_timeout)) as client:
        rows, telemetry, status = fetch_tidehash_listings(
            client,
            XBT_BLAKE2B_SILO,
            _sample_ts(),
            tenant_id=DEFAULT_TENANT_ID,
            max_retries=1,
        )
        assert rows == []
        assert telemetry is None
        assert status["ok"] is False


def test_analytics_keeps_tidehash_out_of_rig_percentiles_and_synthetic_turnover() -> None:
    ts = _sample_ts()
    mrr_rows = [
        RawListingRecord(
            chain_id="xbt_blake2b",
            snapshot_ts=ts,
            source="mrr",
            rig_id="101",
            posted_hash_th=100.0,
            delivered_hash_th=None,
            ask_native_day=2000.0,
            native_unit="sats/TH/day",
            status="available",
            is_online=True,
            rpi_score=95.0,
            tenant_id=DEFAULT_TENANT_ID,
        ),
        RawListingRecord(
            chain_id="xbt_blake2b",
            snapshot_ts=ts,
            source="mrr",
            rig_id="102",
            posted_hash_th=100.0,
            delivered_hash_th=None,
            ask_native_day=2400.0,
            native_unit="sats/TH/day",
            status="rented",
            is_online=True,
            rpi_score=98.0,
            tenant_id=DEFAULT_TENANT_ID,
        ),
    ]
    th_rows = [
        RawListingRecord(
            chain_id="xbt_blake2b",
            snapshot_ts=ts,
            source="tidehash",
            rig_id="order-0",
            posted_hash_th=500.0,
            delivered_hash_th=495.0,
            ask_native_day=3900.0,
            native_unit="sats/TH/day",
            status="rented",
            is_online=True,
            rpi_score=None,
            tenant_id=DEFAULT_TENANT_ID,
            raw_payload={"is_synthetic": False},
        ),
        RawListingRecord(
            chain_id="xbt_blake2b",
            snapshot_ts=ts,
            source="tidehash",
            rig_id="tidehash-base-avail",
            posted_hash_th=100.0,
            delivered_hash_th=None,
            ask_native_day=3000.0,
            native_unit="sats/TH/day",
            status="available",
            is_online=True,
            rpi_score=None,
            tenant_id=DEFAULT_TENANT_ID,
            raw_payload={"is_synthetic": True},
        ),
    ]

    prev = [
        {"source": "tidehash", "rig_id": "tidehash-base-avail", "status": "rented", "posted_hash_th": 100.0},
        {"source": "mrr", "rig_id": "102", "status": "available", "posted_hash_th": 100.0},
    ]

    snap = compute_survey_snapshot(
        chain_id="xbt_blake2b",
        snapshot_ts=ts,
        listings=mrr_rows + th_rows,
        silo=XBT_BLAKE2B_SILO,
        previous_listings=prev,
        include_tidehash_in_cap_weighted=False,
    )
    assert snap is not None
    assert snap.provider_count == 2
    # Rig percentiles strictly from MRR (2000 & 2400 -> P50 = 2200), unaffected by TideHash 3900/3000
    assert snap.rent_p50_median == 2200.0
    assert snap.rent_mean_cap_weighted == 2200.0
    # Synthetic tidehash-base-avail excluded from turnover -> only MRR 102 (100 TH) counted
    assert snap.newly_rented_th == 100.0
    assert snap.released_th == 0.0


def test_last_cleared_telemetry_running_pinned_empty_and_missing_ts() -> None:
    # 1. Running bids present + available_ths > 0 + explicit updated_at
    ob_running = {
        "base_price_usd_th_day": 1.20,
        "available_ths": 25.0,
        "capacity_ths": 200.0,
        "updated_at": "2026-12-30T01:35:00Z",
        "bids": [
            {"price_usd_th_day": 1.92, "speed_ths": 100.0, "state": "running", "alloc_row": 0},
            {"price_usd_th_day": 1.44, "speed_ths": 75.0, "state": "running", "alloc_row": 1},
        ],
    }
    rows_r, tel_r = normalize_tidehash_orderbook(
        pricing_payload={"btc_usd": 48_000.0, "xbt_usd_rate": 148.0},
        orderbook_payload=ob_running,
        stats_payload=None,
        silo=XBT_BLAKE2B_SILO,
        snapshot_ts=_sample_ts(),
        tenant_id=DEFAULT_TENANT_ID,
    )
    assert tel_r is not None
    assert tel_r.last_cleared_usd_th_day == 1.92
    assert tel_r.last_cleared_sats_th_day == 4000.0
    assert tel_r.last_cleared_ts == "2026-12-30T01:35:00Z"
    assert tel_r.last_cleared_state == "running"
    assert rows_r[0].raw_payload["book_telemetry"]["last_cleared_state"] == "running"

    # 2. Sold-out (available_ths == 0.0) with running bids + missing timestamp -> pinned, last_cleared_ts is None
    ob_pinned = {
        "base_price_usd_th_day": 1.20,
        "available_ths": 0.0,
        "capacity_ths": 200.0,
        "bids": [
            {"price_usd_th_day": 1.68, "speed_ths": 200.0, "state": "running", "alloc_row": 0},
        ],
    }
    _, tel_p = normalize_tidehash_orderbook(
        pricing_payload={"btc_usd": 48_000.0},
        orderbook_payload=ob_pinned,
        stats_payload=None,
        silo=XBT_BLAKE2B_SILO,
        snapshot_ts=_sample_ts(),
        tenant_id=DEFAULT_TENANT_ID,
    )
    assert tel_p is not None
    assert tel_p.last_cleared_usd_th_day == 1.68
    assert tel_p.last_cleared_sats_th_day == 3500.0
    assert tel_p.last_cleared_ts is None
    assert tel_p.last_cleared_state == "pinned"

    # 3. Empty running bids -> falls back to base_price_usd_th_day with state="empty"
    ob_empty = {
        "base_price_usd_th_day": 1.20,
        "available_ths": 100.0,
        "capacity_ths": 100.0,
        "bids": [],
    }
    _, tel_e = normalize_tidehash_orderbook(
        pricing_payload={"btc_usd": 48_000.0},
        orderbook_payload=ob_empty,
        stats_payload=None,
        silo=XBT_BLAKE2B_SILO,
        snapshot_ts=_sample_ts(),
        tenant_id=DEFAULT_TENANT_ID,
    )
    assert tel_e is not None
    assert tel_e.last_cleared_usd_th_day == 1.20
    assert tel_e.last_cleared_sats_th_day == 2500.0
    assert tel_e.last_cleared_ts is None
    assert tel_e.last_cleared_state == "empty"


def test_partner_v1_optional_key_and_public_fallback_without_retrying_auth() -> None:
    calls: list[tuple[str, str | None]] = []

    def handler_partner_ok(request: httpx.Request) -> httpx.Response:
        calls.append((str(request.url), request.headers.get("X-API-Key")))
        if str(request.url).endswith("/orderbook"):
            return httpx.Response(
                200,
                json={
                    "base_price_usd_th_day": 1.25,
                    "available_ths": 10.0,
                    "capacity_ths": 200.0,
                    "bids": [
                        {"price_usd_th_day": 1.92, "speed_ths": 190.0, "state": "running", "alloc_row": 0},
                        {"price_usd_th_day": 1.20, "speed_ths": 40.0, "state": "queued", "alloc_row": 1},
                    ],
                },
            )
        if str(request.url).endswith("/pricing"):
            return httpx.Response(200, json={"btc_usd": 48_000.0, "xbt_usd_rate": 148.0, "min_bid_usd_th_day": 1.25})
        if str(request.url).endswith("/stats"):
            return httpx.Response(200, json={"capacity_ths": 200.0, "allocated_ths": 190.0, "available_ths": 10.0})
        return httpx.Response(404)

    with httpx.Client(transport=httpx.MockTransport(handler_partner_ok)) as client:
        rows, telemetry, status = fetch_tidehash_listings(
            client,
            XBT_BLAKE2B_SILO,
            _sample_ts(),
            tenant_id=DEFAULT_TENANT_ID,
            partner_api_key="th_partner_test_key",
            max_retries=2,
        )
        assert status["ok"] is True
        assert status["api_tier"] == "partner_v1"
        assert telemetry is not None
        assert telemetry.queued_bids_excluded == 1
        assert rows[0].raw_payload["order_url"] == "https://tidehash.com/?ref=arcxbt#place"
        assert rows[0].raw_payload["book_telemetry"]["queued_bids_count"] == 1
        assert all("/api/v1/" in url and key == "th_partner_test_key" for url, key in calls)

    # 401 on partner /api/v1/orderbook must NOT retry 401 and must fall back cleanly to public /api/* without X-API-Key
    fallback_calls: list[tuple[str, str | None]] = []

    def handler_partner_401(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        fallback_calls.append((url, request.headers.get("X-API-Key")))
        if "/api/v1/" in url:
            return httpx.Response(401, json={"error": "Unauthorized"})
        if url.endswith("/orderbook"):
            return httpx.Response(
                200,
                json={
                    "base_price_usd_th_day": 1.20,
                    "available_ths": 25.0,
                    "capacity_ths": 200.0,
                    "bids": [{"price_usd_th_day": 1.44, "speed_ths": 175.0, "state": "running", "alloc_row": 0}],
                },
            )
        if url.endswith("/pricing"):
            return httpx.Response(200, json={"btc_usd": 48_000.0, "xbt_usd_rate": 148.0})
        return httpx.Response(200, json={"capacity_ths": 200.0, "allocated_ths": 175.0, "available_ths": 25.0})

    with httpx.Client(transport=httpx.MockTransport(handler_partner_401)) as client:
        rows, telemetry, status = fetch_tidehash_listings(
            client,
            XBT_BLAKE2B_SILO,
            _sample_ts(),
            tenant_id=DEFAULT_TENANT_ID,
            partner_api_key="bad_partner_key",
            max_retries=3,
        )
        assert status["ok"] is True
        assert status["api_tier"] == "public"
        assert telemetry is not None
        assert len(rows) == 2
        # Exactly one /api/v1/ call (never retried on 401)
        v1_calls = [c for c in fallback_calls if "/api/v1/" in c[0]]
        pub_calls = [c for c in fallback_calls if "/api/v1/" not in c[0]]
        assert len(v1_calls) == 1
        assert all(key is None for _, key in pub_calls)

