"""Tests for NumPy/Pandas survey metrics, regime classification, and daily ticker rollups."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest

from collector.analytics import (
    classify_regime,
    compute_all_in_eff_p50,
    compute_daily_ticker_record,
    compute_survey_snapshot,
)
from collector.config import CHAIN_SILOS, DEFAULT_TENANT_ID
from collector.models import ExchangeSpotData, NetworkTelemetry, RawListingRecord

NOW = datetime(2026, 12, 27, 16, 45, 0, tzinfo=timezone.utc)


def _listing(
    rig_id: str,
    ask: float,
    posted_th: float,
    delivered_th: float | None,
    status: str = "available",
    rpi: float | None = 90.0,
    filtered: bool = False,
    source: str = "mrr",
    owner: str | None = None,
) -> RawListingRecord:
    return RawListingRecord(
        chain_id="xbt_blake2b",
        snapshot_ts=NOW,
        source=source,
        rig_id=rig_id,
        posted_hash_th=posted_th,
        delivered_hash_th=delivered_th,
        ask_native_day=ask,
        native_unit="sats/TH/day",
        status=status,
        is_online=True,
        rpi_score=rpi,
        tenant_id=DEFAULT_TENANT_ID,
        is_outlier_filtered=filtered,
        owner=owner,
    )


def test_percentiles_capacity_weighted_mean_and_utilization() -> None:
    silo = CHAIN_SILOS["xbt_blake2b"]
    # Asks: [1000, 2000, 3000, 4000, 5000]
    # Weights: [1, 1, 1, 1, 16] -> total weight = 20
    # Unweighted mean = 3000
    # Cap-weighted mean = (1000+2000+3000+4000+80000) / 20 = 4500
    listings = [
        _listing("r1", 1000.0, 1.0, 0.80, status="available", rpi=80.0, source="mrr", owner="alice"),
        _listing("r2", 2000.0, 1.0, 0.90, status="available", rpi=90.0, source="mrr", owner="Alice"),
        _listing("r3", 3000.0, 1.0, None, status="rented", rpi=100.0, source="nicehash", owner=None),
        _listing("r4", 4000.0, 1.0, 0.85, status="rented", rpi=None, source="mrr", owner="bob"),
        _listing("r5", 5000.0, 16.0, 13.6, status="rented", rpi=90.0, source="mrr", owner="charlie"),
        # Outlier from a third source & distinct owner must be ignored
        _listing("outlier", 99999.0, 100.0, 100.0, status="available", filtered=True, source="other", owner="mallory"),
    ]

    snap = compute_survey_snapshot("xbt_blake2b", NOW, listings, silo, DEFAULT_TENANT_ID)
    assert snap is not None
    assert snap.rent_p10 == pytest.approx(1400.0)
    assert snap.rent_p25 == pytest.approx(2000.0)
    assert snap.rent_p50_median == pytest.approx(3000.0)
    assert snap.rent_p75 == pytest.approx(4000.0)
    assert snap.rent_p90 == pytest.approx(4600.0)
    assert snap.rent_mean_unweighted == pytest.approx(3000.0)
    assert snap.rent_mean_cap_weighted == pytest.approx(4500.0)

    assert snap.available_th == pytest.approx(2.0)
    assert snap.rented_th == pytest.approx(18.0)
    assert snap.total_listed_th == pytest.approx(20.0)
    assert snap.active_rigs_count == 5
    assert snap.provider_count == 2
    assert snap.to_db_dict()["provider_count"] == 2
    assert snap.unique_owners_count == 3
    assert snap.to_db_dict()["unique_owners_count"] == 3
    assert snap.utilization_pct == pytest.approx(90.0)

    # Delivery efficiency computed only across rigs with telemetry (r1, r2, r4, r5 = 19 TH posted, 16.15 delivered)
    assert snap.posted_hash_th == pytest.approx(20.0)
    assert snap.delivered_hash_th == pytest.approx(16.15)
    assert snap.avg_delivery_eff_pct == pytest.approx((16.15 / 19.0) * 100.0)
    assert snap.avg_rpi_score == pytest.approx(90.0)
    assert snap.rent_all_in_eff_p50 == pytest.approx((3000.0 * 1.03) / 0.85)


def test_compute_all_in_eff_p50_clamping_and_default() -> None:
    # Default 85% when telemetry is omitted
    assert compute_all_in_eff_p50(3000.0, None) == pytest.approx((3000.0 * 1.03) / 0.85)
    # Clamped low at 75%
    assert compute_all_in_eff_p50(3000.0, 50.0) == pytest.approx((3000.0 * 1.03) / 0.75)
    # Clamped high at 90%
    assert compute_all_in_eff_p50(3000.0, 98.0) == pytest.approx((3000.0 * 1.03) / 0.90)
    # In-band value used directly
    assert compute_all_in_eff_p50(3000.0, 82.0) == pytest.approx((3000.0 * 1.03) / 0.82)


def test_nullable_delivery_efficiency_when_no_telemetry() -> None:
    silo = CHAIN_SILOS["xbt_blake2b"]
    listings = [_listing("r1", 3000.0, 2.0, None, rpi=None)]
    snap = compute_survey_snapshot("xbt_blake2b", NOW, listings, silo, DEFAULT_TENANT_ID)
    assert snap is not None
    assert snap.delivered_hash_th is None
    assert snap.avg_delivery_eff_pct is None
    assert snap.avg_rpi_score is None
    assert snap.unique_owners_count is None
    assert snap.rent_all_in_eff_p50 == pytest.approx((3000.0 * 1.03) / 0.85)


def test_empty_valid_listings_returns_none() -> None:
    silo = CHAIN_SILOS["xbt_blake2b"]
    listings = [_listing("r1", 3000.0, 2.0, 1.8, filtered=True)]
    assert compute_survey_snapshot("xbt_blake2b", NOW, listings, silo, DEFAULT_TENANT_ID) is None


def test_network_yield_spread_and_regime_signals() -> None:
    silo = CHAIN_SILOS["xbt_blake2b"]
    # Standard difficulty = 6,034,278,967.342451 & block_reward = 3.125
    # -> th_per_xbt_day = (6034278967.342451 * 2^32) / (86400 * 3.125 * 1e12) = 95.989003... TH/s
    telemetry = NetworkTelemetry(
        source="xbt_live",
        chain_id="xbt_blake2b",
        height=987832,
        block_reward=3.125,
        net_hash_hs=39_163_913_857_141_420,
        net_hash_ths=39_163.91385714142,
        difficulty=6_034_278_967.342451,
        blocks_per_day=144.0,
    )
    spot = ExchangeSpotData(
        source="pyblock",
        ts=1798390140,
        xbt_usd=174.77,
        btc_usd=50_279.0,
        xbt_per_btc=0.003476,
    )

    # Exact reconciliation with Advanced Google Sheets Calculator (3% fee, 75% efficiency -> 1.03/0.75):
    # At P50 = 3007 sats/TH/day:
    #   th_per_xbt_day        ≈ 95.9890 TH/s
    #   breakeven_xbt_btc_p50 ≈ 0.00396397
    #   breakeven_xbt_usd_p50 ≈ $199.30
    #   arb_spread_pct_p50    ≈ -12.31%
    ref_snap = compute_survey_snapshot(
        "xbt_blake2b",
        NOW,
        [_listing("r1", 3007.0, 10.0, 8.5)],
        silo,
        telemetry=telemetry,
        spot_data=spot,
    )
    assert ref_snap is not None
    expected_th_per_xbt = (6_034_278_967.342451 * 4_294_967_296) / (86_400 * 3.125 * 1_000_000_000_000)
    assert ref_snap.th_per_xbt_day == pytest.approx(expected_th_per_xbt, rel=1e-9)
    assert ref_snap.th_per_xbt_day == pytest.approx(95.9890, abs=1e-4)

    expected_raw_be_btc = expected_th_per_xbt * (3007.0 / 1e8)
    expected_raw_spread_pct = ((0.003476 - expected_raw_be_btc) / expected_raw_be_btc) * 100.0
    expected_eff_rent_btc = (3007.0 / 1e8) * (1.03 / 0.75)
    expected_be_btc = expected_th_per_xbt * expected_eff_rent_btc
    expected_be_usd = expected_be_btc * 50_279.0
    expected_eff_spread_pct = ((0.003476 - expected_be_btc) / expected_be_btc) * 100.0
    expected_yield_native = (1.0 / expected_th_per_xbt) * 0.003476 * 1e8

    assert ref_snap.breakeven_xbt_btc_p50 == pytest.approx(expected_be_btc, rel=1e-9)
    assert ref_snap.breakeven_xbt_btc_p50 == pytest.approx(0.00396397, abs=1e-7)
    assert ref_snap.breakeven_xbt_usd_p50 == pytest.approx(expected_be_usd, rel=1e-9)
    assert ref_snap.breakeven_xbt_usd_p50 == pytest.approx(199.30, abs=0.02)
    # Col N: Raw Spread (0% fee, 100% eff -> Simple Calculator ~+20.43%)
    assert ref_snap.arb_spread_pct_p50 == pytest.approx(expected_raw_spread_pct, rel=1e-9)
    assert ref_snap.arb_spread_pct_p50 == pytest.approx(20.43, abs=0.02)
    # Col T: Effective Spread (3% fee, 75% eff -> Advanced Calculator ~-12.31%)
    assert ref_snap.arb_spread_pct_eff_p50 == pytest.approx(expected_eff_spread_pct, rel=1e-9)
    assert ref_snap.arb_spread_pct_eff_p50 == pytest.approx(-12.31, abs=0.02)
    assert ref_snap.to_db_dict()["arb_spread_pct_eff_p50"] == pytest.approx(expected_eff_spread_pct, rel=1e-9)
    assert ref_snap.network_yield_native == pytest.approx(expected_yield_native, rel=1e-9)
    assert ref_snap.max_bid_ceiling == pytest.approx(expected_yield_native * 1.20, rel=1e-9)
    assert ref_snap.regime_signal == "NEUTRAL"

    btc_view = ref_snap.to_btc_th_day_dict()
    assert btc_view["unit"] == "BTC/TH/day"
    assert btc_view["rent_p50_median"] == pytest.approx(0.00003007)
    assert btc_view["network_yield_btc_th_day"] == pytest.approx(expected_yield_native / 1e8)

    # Low rent -> RENT_HASH (effective spread > +15%)
    low_snap = compute_survey_snapshot(
        "xbt_blake2b",
        NOW,
        [_listing("r1", 2000.0, 10.0, 8.5)],
        silo,
        telemetry=telemetry,
        spot_data=spot,
    )
    assert low_snap is not None
    assert low_snap.arb_spread_pct_eff_p50 is not None and low_snap.arb_spread_pct_eff_p50 > 15.0
    assert low_snap.regime_signal == "RENT_HASH"

    # High rent -> BUY_SPOT (effective spread < -15%)
    high_snap = compute_survey_snapshot(
        "xbt_blake2b",
        NOW,
        [_listing("r1", 5000.0, 10.0, 8.5)],
        silo,
        telemetry=telemetry,
        spot_data=spot,
    )
    assert high_snap is not None
    assert high_snap.arb_spread_pct_eff_p50 is not None and high_snap.arb_spread_pct_eff_p50 < -15.0
    assert high_snap.regime_signal == "BUY_SPOT"

    # Canonical regime classifier strictly uses effective spread (never raw_premium_pct_p50)
    from collector.analytics import CANONICAL_REGIME_BASIS, classify_canonical_regime

    assert CANONICAL_REGIME_BASIS == "EFFECTIVE_85_EFF"
    assert classify_canonical_regime(None) is None
    assert classify_canonical_regime(18.0) == "RENT_HASH"
    assert classify_canonical_regime(-18.0) == "BUY_SPOT"
    assert classify_canonical_regime(5.0) == "NEUTRAL"
    assert classify_regime(None, 18.0) is None
    assert classify_regime(None, 25.0) is None
    assert classify_regime(None, None) is None
    with pytest.raises(ValueError, match="xbt_blake2b"):
        classify_canonical_regime(20.0, chain_id="btc_sha256")


def test_daily_ticker_rollup_bands_and_deltas() -> None:
    target = date(2026, 12, 27)
    prior_closes = [2500.0, 2800.0, 3000.0, 3200.0, 3500.0]
    prior = [
        {"ticker_date": (target - timedelta(days=idx + 1)).isoformat(), "p50_close": val}
        for idx, val in enumerate(prior_closes)
    ]
    # Add 7-day-ago row (4000.0)
    prior.append({"ticker_date": (target - timedelta(days=7)).isoformat(), "p50_close": 4000.0})

    day_snaps = [
        {
            "snapshot_ts": "2026-12-27T00:00:00Z",
            "native_unit": "sats/TH/day",
            "rent_p25": 2100.0,
            "rent_p50_median": 2300.0,
            "rent_p75": 2600.0,
            "utilization_pct": 60.0,
            "avg_delivery_eff_pct": 84.0,
            "network_yield_native": 2900.0,
        },
        {
            "snapshot_ts": "2026-12-27T23:45:00Z",
            "native_unit": "sats/TH/day",
            "rent_p25": 2000.0,
            "rent_p50_median": 2200.0,
            "rent_p75": 2500.0,
            "utilization_pct": 70.0,
            "avg_delivery_eff_pct": 86.0,
            "network_yield_native": 3000.0,
        },
    ]

    low_ticker = compute_daily_ticker_record("xbt_blake2b", target, day_snaps, prior)
    assert low_ticker is not None
    assert low_ticker.p50_close == pytest.approx(2200.0)
    assert low_ticker.avg_utilization_pct == pytest.approx(65.0)
    assert low_ticker.avg_delivery_eff_pct == pytest.approx(85.0)
    assert low_ticker.ref_band_label == "LOW"
    assert low_ticker.dod_delta_pct == pytest.approx(((2200.0 - 2500.0) / 2500.0) * 100.0)
    assert low_ticker.wow_delta_pct == pytest.approx(((2200.0 - 4000.0) / 4000.0) * 100.0)

    # Cold start (day 1) -> FAIR
    cold = compute_daily_ticker_record("xbt_blake2b", target, day_snaps, [])
    assert cold is not None
    assert cold.ref_band_label == "FAIR"
    assert cold.dod_delta_pct is None
    assert cold.wow_delta_pct is None

    # Above P75 -> HIGH
    high_snaps = [{**day_snaps[-1], "rent_p50_median": 5000.0}]
    high = compute_daily_ticker_record("xbt_blake2b", target, high_snaps, prior)
    assert high is not None
    assert high.ref_band_label == "HIGH"


def test_v2_baseline_flow_bid_ask_concentration_and_volumes() -> None:
    silo = CHAIN_SILOS["xbt_blake2b"]
    # 6 distinct owners totaling 100 TH/s: top 5 control 95 TH/s -> 95.0%
    listings = [
        _listing("r1", 3200.0, 30.0, None, status="available", owner="o1"),
        _listing("r2", 3400.0, 25.0, None, status="available", owner="o2"),
        _listing("r3", 2600.0, 20.0, None, status="rented", owner="o3"),
        _listing("r4", 2800.0, 12.0, None, status="rented", owner="o4"),
        _listing("r5", 3000.0, 8.0, None, status="rented", owner="o5"),
        _listing("r6", 3600.0, 5.0, None, status="available", owner="o6"),
    ]
    # Previous snapshot (t-1): r3 & r4 were available (newly rented = 32 TH, 2 rigs);
    # r1 was rented (released = 30 TH); r5 stayed rented; r2 stayed available.
    prev_listings = [
        {"source": "mrr", "rig_id": "r1", "status": "rented", "posted_hash_th": 30.0},
        {"source": "mrr", "rig_id": "r2", "status": "available", "posted_hash_th": 25.0},
        {"source": "mrr", "rig_id": "r3", "status": "available", "posted_hash_th": 20.0},
        {"source": "mrr", "rig_id": "r4", "status": "available", "posted_hash_th": 12.0},
        {"source": "mrr", "rig_id": "r5", "status": "rented", "posted_hash_th": 8.0},
    ]
    spot = ExchangeSpotData(
        source="pyblock",
        ts=1798408320,
        xbt_usd=170.0,
        btc_usd=50_000.0,
        xbt_per_btc=0.0034,
        spot_vol_btc_24h=7.25,
        spot_vol_usd_24h=362_500.0,
    )

    snap = compute_survey_snapshot(
        "xbt_blake2b",
        NOW,
        listings,
        silo,
        spot_data=spot,
        previous_listings=prev_listings,
    )
    assert snap is not None
    assert snap.schema_version == "v2.0"
    assert snap.rent_p50_available == pytest.approx(3400.0)
    assert snap.rent_p50_rented == pytest.approx(2800.0)
    assert snap.owner_concentration_top5_pct == pytest.approx(95.0)
    assert snap.newly_rented_th == pytest.approx(32.0)
    assert snap.newly_rented_rigs_count == 2
    assert snap.released_th == pytest.approx(30.0)
    # Turnover = (32 + 30) / 100 * 100 = 62.0%
    assert snap.turnover_rate_pct == pytest.approx(62.0)
    # Implied 24h vol = rented_th (40) * rent_p50_rented (2800 / 1e8) = 0.00112 BTC ($56)
    assert snap.implied_vol_btc_24h == pytest.approx(40.0 * (2800.0 / 1e8))
    assert snap.implied_vol_usd_24h == pytest.approx(40.0 * (2800.0 / 1e8) * 50_000.0)
    assert snap.spot_vol_btc_24h == pytest.approx(7.25)
    assert snap.spot_vol_usd_24h == pytest.approx(362_500.0)

    db_row = snap.to_db_dict()
    assert db_row["schema_version"] == "v2.0"
    assert db_row["newly_rented_rigs_count"] == 2
    assert db_row["owner_concentration_top5_pct"] == pytest.approx(95.0)

    # Without previous_listings, flow metrics must stay None (never fabricated zeros)
    no_prev = compute_survey_snapshot("xbt_blake2b", NOW, listings, silo, spot_data=spot)
    assert no_prev is not None
    assert no_prev.newly_rented_th is None
    assert no_prev.newly_rented_rigs_count is None
    assert no_prev.released_th is None
    assert no_prev.turnover_rate_pct is None

