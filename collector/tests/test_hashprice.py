"""Tests for dedicated Hashprice pooling collector & SQLite WAL revenue store."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from collector.models import NetworkTelemetry
from collector.revenue_store import RevenueObservationStore
from collector.sources.hashprice import (
    fetch_hashprice_async,
    fetch_hashprice_observation,
)


def _sample_telemetry(*, blocks_24h: int | None = 148, fee_share_pct: float | None = 2.5) -> NetworkTelemetry:
    return NetworkTelemetry(
        source="xbt.live",
        chain_id="xbt_blake2b",
        height=100_000,
        block_reward=3.125,
        net_hash_hs=40_000e12,
        net_hash_ths=40_000.0,
        difficulty=6.0e9,
        blocks_per_day=144.0,
        blocks_24h_observed=blocks_24h,
        fee_share_pct=fee_share_pct,
    )


def test_primary_external_feed_returns_distinct_hashprice() -> None:
    now = datetime(2026, 12, 30, 0, 0, tzinfo=timezone.utc)
    observed = now - timedelta(minutes=2)

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("Authorization") == "Bearer test-key"
        return httpx.Response(
            200,
            json={
                "sats_per_th_day": 3890.5,
                "usd_per_th_day": 1.87,
                "source": "luxor_xbt_index",
                "methodology_tag": "external_index_feed",
                "observed_at": observed.isoformat(),
            },
        )

    async def _run():
        transport = httpx.MockTransport(handler)
        async with httpx.AsyncClient(transport=transport) as client:
            return await fetch_hashprice_async(
                feed_url="https://feed.example.com/xbt/hashprice",
                api_key="test-key",
                btc_usd=48_000.0,
                network_yield_native=4104.0,
                telemetry=_sample_telemetry(),
                max_stale_seconds=3600,
                client=client,
                now_utc=now,
            )

    obs = asyncio.run(_run())
    assert obs.source == "luxor_xbt_index"
    assert obs.source_type == "external_feed"
    assert obs.status == "live"
    assert obs.is_stale is False
    assert obs.sats_per_th_day == 3890.5
    assert obs.sats_per_th_day != 4104.0
    assert obs.age_seconds == 120


def test_stale_external_feed_falls_back_explicitly_when_no_realized_feed() -> None:
    now = datetime(2026, 12, 30, 0, 0, tzinfo=timezone.utc)
    stale_observed = now - timedelta(hours=3)

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "sats_per_th_day": 3950.0,
                "source": "stale_external",
                "observed_at": stale_observed.isoformat(),
            },
        )

    async def _run():
        transport = httpx.MockTransport(handler)
        async with httpx.AsyncClient(transport=transport) as client:
            return await fetch_hashprice_async(
                feed_url="https://feed.example.com/xbt/hashprice",
                btc_usd=48_000.0,
                network_yield_native=4104.0,
                telemetry=None,
                rent_p50_rented=None,
                max_stale_seconds=3600,
                client=client,
                now_utc=now,
            )

    obs = asyncio.run(_run())
    assert obs.source_type == "fallback_derived"
    assert obs.is_stale is True
    assert obs.status == "fallback"
    assert "stale_external" in obs.source


def test_secondary_realized_cross_check_differs_from_network_yield() -> None:
    obs = fetch_hashprice_observation(
        feed_url=None,
        btc_usd=48_000.0,
        network_yield_native=4104.0,
        telemetry=_sample_telemetry(blocks_24h=150, fee_share_pct=1.8),
        max_stale_seconds=3600,
    )
    assert obs.source_type == "realized_market"
    assert obs.status == "live"
    assert obs.is_stale is False
    assert obs.sats_per_th_day is not None
    assert obs.sats_per_th_day != 4104.0


def test_all_feeds_missing_returns_explicit_fallback() -> None:
    obs = fetch_hashprice_observation(
        feed_url=None,
        btc_usd=48_000.0,
        network_yield_native=4104.0,
        telemetry=None,
        rent_p50_rented=None,
    )
    assert obs.source == "fallback_derived"
    assert obs.source_type == "fallback_derived"
    assert obs.status == "fallback"
    assert obs.is_stale is True
    assert obs.sats_per_th_day == 4104.0


def test_sqlite_wal_revenue_store_persistence(tmp_path) -> None:
    db_file = tmp_path / "revenue.db"
    store = RevenueObservationStore(str(db_file))

    with store._connect() as conn:
        mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        assert str(mode).lower() == "wal"

    obs = fetch_hashprice_observation(
        feed_url=None,
        btc_usd=48_000.0,
        network_yield_native=4104.0,
        telemetry=_sample_telemetry(blocks_24h=140, fee_share_pct=2.0),
    )
    store.record_hashprice(obs)
    store.record_observation(
        source="xbt.live",
        metric_type="network_yield_gross",
        value_sats_per_th_day=4104.0,
        value_usd_per_th_day=1.97,
        fetched_at=obs.fetched_at,
        observed_at=obs.observed_at,
        status="live",
        source_type="theoretical_baseline",
        methodology_tag="100pct_uptime_0pct_fee",
        is_stale=False,
    )

    latest_hp = store.get_latest_observation("hashprice_market")
    latest_ny = store.get_latest_observation("network_yield_gross")
    assert latest_hp is not None
    assert latest_ny is not None
    assert latest_hp["metric_type"] == "hashprice_market"
    assert latest_ny["metric_type"] == "network_yield_gross"
    assert latest_hp["value_sats_per_th_day"] != latest_ny["value_sats_per_th_day"]
