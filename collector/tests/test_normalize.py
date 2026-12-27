"""Tests for unit conversion, BTC/TH/day + sats/TH/day normalization, and TRS §4E outlier filtering."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from collector.config import CHAIN_SILOS, DEFAULT_TENANT_ID, PRIMARY_CHAIN_ID, XBT_BLAKE2B_SILO
from collector.models import RawListingRecord
from collector.normalize import (
    apply_outlier_filters,
    btc_th_day_to_sats_th_day,
    convert_hashrate,
    normalize_checkout_total_btc_th_day,
    normalize_checkout_total_sats_th_day,
    normalize_hashrate_to_th,
    normalize_quote_btc_th_day,
)

NOW = datetime(2026, 12, 27, 16, 45, 0, tzinfo=timezone.utc)


def _make_listing(
    *,
    source: str = "mrr",
    rig_id: str,
    posted_hash_th: float = 1.0,
    delivered_hash_th: float | None = 0.85,
    ask_sats_th_day: float = 3000.0,
    status: str = "available",
    is_online: bool = True,
    rpi_score: float | None = 95.0,
) -> RawListingRecord:
    return RawListingRecord(
        chain_id=PRIMARY_CHAIN_ID,
        snapshot_ts=NOW,
        source=source,
        rig_id=rig_id,
        posted_hash_th=posted_hash_th,
        delivered_hash_th=delivered_hash_th,
        ask_btc_th_day=ask_sats_th_day / 100_000_000.0,
        ask_native_day=ask_sats_th_day,
        native_unit=XBT_BLAKE2B_SILO.native_unit,
        status=status,
        is_online=is_online,
        rpi_score=rpi_score,
        tenant_id=DEFAULT_TENANT_ID,
    )


def test_chain_silos_strictly_exclusive_to_xbt_blake2b() -> None:
    assert list(CHAIN_SILOS.keys()) == ["xbt_blake2b"]
    silo = CHAIN_SILOS["xbt_blake2b"]
    assert silo.mrr_algo == "blake2b"
    assert silo.nicehash_algos == ("BLAKE2B_SIA",)
    assert silo.native_unit == "sats/TH/day"
    assert silo.btc_unit == "BTC/TH/day"
    assert silo.min_hash_th == pytest.approx(0.1)


def test_hashrate_conversions() -> None:
    assert convert_hashrate(500.0, "gh", "th") == pytest.approx(0.5)
    assert convert_hashrate(250_000.0, "MH/s", "th") == pytest.approx(0.25)
    assert convert_hashrate(1.5, "ph", "th") == pytest.approx(1500.0)
    assert normalize_hashrate_to_th(100.0, "gh") == pytest.approx(0.1)


def test_normalize_quote_btc_and_sats_th_day() -> None:
    # 0.00002873 BTC/TH/day -> 2873 sats/TH/day
    btc_rate = normalize_quote_btc_th_day(0.00002873, "th")
    assert btc_rate == pytest.approx(0.00002873)
    assert btc_th_day_to_sats_th_day(btc_rate) == pytest.approx(2873.0)

    # 0.02873 BTC/PH/day -> 0.00002873 BTC/TH/day -> 2873 sats/TH/day
    btc_from_ph = normalize_quote_btc_th_day(0.02873, "PH")
    assert btc_from_ph == pytest.approx(0.00002873)
    assert btc_th_day_to_sats_th_day(btc_from_ph) == pytest.approx(2873.0)

    with pytest.raises(ValueError):
        btc_th_day_to_sats_th_day(-0.001)


def test_normalize_checkout_total_btc_and_sats_th_day() -> None:
    # 0.00012 BTC total for a 4 TH/s rig over 12 hours -> 0.00006 BTC/TH/day -> 6000 sats/TH/day
    rate_btc = normalize_checkout_total_btc_th_day(
        total_btc=0.00012,
        rig_hash=4.0,
        hash_unit="th",
        hours=12.0,
    )
    assert rate_btc == pytest.approx(0.00006)
    rate_sats = normalize_checkout_total_sats_th_day(
        total_btc=0.00012,
        rig_hash=4.0,
        hash_unit="th",
        hours=12.0,
    )
    assert rate_sats == pytest.approx(6000.0)

    # 200 GH/s rig (= 0.2 TH/s), 0.00001 BTC for 6 hours -> (0.00001 / 0.2) * (24 / 6) = 0.0002 BTC/TH/day
    rate_from_gh = normalize_checkout_total_btc_th_day(
        total_btc=0.00001,
        rig_hash=200.0,
        hash_unit="gh",
        hours=6.0,
    )
    assert rate_from_gh == pytest.approx(0.0002)

    with pytest.raises(ValueError):
        normalize_checkout_total_btc_th_day(0.001, 0.0, "th", 24.0)
    with pytest.raises(ValueError):
        normalize_checkout_total_btc_th_day(0.001, 1.0, "th", 0.0)


def test_outlier_filtering_xbt_blake2b() -> None:
    listings = [
        _make_listing(rig_id="r1", posted_hash_th=1.0, ask_sats_th_day=2800.0),
        _make_listing(rig_id="r2", posted_hash_th=2.0, ask_sats_th_day=3000.0),
        _make_listing(rig_id="r3", posted_hash_th=5.0, ask_sats_th_day=3200.0),
        # Micro-rig (< 100 GH/s = 0.1 TH/s) -> filtered
        _make_listing(rig_id="micro", posted_hash_th=0.05, ask_sats_th_day=2900.0),
        # Offline rig -> filtered
        _make_listing(rig_id="offline", posted_hash_th=2.0, ask_sats_th_day=2900.0, is_online=False),
        # Disabled status -> filtered
        _make_listing(rig_id="disabled", posted_hash_th=2.0, ask_sats_th_day=2900.0, status="disabled"),
        # Standby ghost ask (> 300% of preliminary median 3200 = > 9600) -> filtered
        _make_listing(rig_id="standby", posted_hash_th=1.0, ask_sats_th_day=15000.0),
        # Within 300% boundary (9000 <= 9600) -> retained
        _make_listing(rig_id="edge", posted_hash_th=1.0, ask_sats_th_day=9000.0),
        # Duplicate rig_id keeps latest value
        _make_listing(rig_id="r1", posted_hash_th=1.5, ask_sats_th_day=2850.0),
    ]

    filtered = apply_outlier_filters(listings, XBT_BLAKE2B_SILO)
    by_id = {r.rig_id: r for r in filtered}

    assert len(filtered) == 8  # r1 deduplicated
    assert by_id["r1"].ask_native_day == pytest.approx(2850.0)
    assert by_id["r1"].is_outlier_filtered is False
    assert by_id["micro"].is_outlier_filtered is True
    assert by_id["micro"].outlier_reason == "micro_rig_lt_100gh"
    assert by_id["offline"].is_outlier_filtered is True
    assert by_id["offline"].outlier_reason == "offline_or_dead"
    assert by_id["disabled"].is_outlier_filtered is True
    assert by_id["disabled"].outlier_reason == "offline_or_dead"
    assert by_id["standby"].is_outlier_filtered is True
    assert by_id["standby"].outlier_reason == "standby_ask_gt_300pct"
    assert by_id["edge"].is_outlier_filtered is False
