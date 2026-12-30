"""NumPy/Pandas survey analytics and daily ticker rollup computations (TRS §4 & §5)."""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any, Mapping, Sequence

import numpy as np
import pandas as pd

from collector.config import (
    ChainSiloConfig,
    DEFAULT_DELIVERY_EFFICIENCY,
    DEFAULT_TENANT_ID,
    DIFFICULTY_1_HASHES,
    EFFECTIVE_DELIVERY_EFFICIENCY,
    HASHES_PER_TH,
    MARKETPLACE_FEE_RATE,
    MAX_DELIVERY_EFFICIENCY,
    MIN_DELIVERY_EFFICIENCY,
    SCHEMA_VERSION,
    SECONDS_PER_DAY,
)
from collector.models import (
    DailyTickerRecord,
    ExchangeSpotData,
    HashpriceObservation,
    NetworkTelemetry,
    RawListingRecord,
    SurveySnapshotRecord,
)
from collector.normalize import unit_scale_h


def _finite_or_none(val: Any) -> float | None:
    if val is None:
        return None
    f = float(val)
    if np.isnan(f) or np.isinf(f):
        return None
    return f


def compute_all_in_eff_p50(
    rent_p50: float,
    avg_delivery_eff_pct: float | None = None,
    fee_rate: float = MARKETPLACE_FEE_RATE,
    default_efficiency: float = DEFAULT_DELIVERY_EFFICIENCY,
) -> float:
    """Compute effective all-in rental cost including fee and delivery efficiency.

    Formula (TRS §4A): (rent_p50 * (1 + f)) / eta
    When measured delivery efficiency is available, clamp eta to [0.75, 0.90];
    otherwise use default_efficiency (0.85).
    """
    if avg_delivery_eff_pct is not None and avg_delivery_eff_pct > 0:
        eta = min(max(float(avg_delivery_eff_pct) / 100.0, MIN_DELIVERY_EFFICIENCY), MAX_DELIVERY_EFFICIENCY)
    else:
        eta = default_efficiency
    return (float(rent_p50) * (1.0 + float(fee_rate))) / eta


CANONICAL_REGIME_BASIS = "EFFECTIVE_85_EFF"
CANONICAL_REGIME_BASIS_LABEL = "Effective @ 85% Eff"
CANONICAL_INDIFFERENCE_BUFFER_PCT = 15.0
_VALID_REGIMES = frozenset({"BUY_SPOT", "NEUTRAL", "RENT_HASH"})


def classify_canonical_regime(
    arb_spread_pct_eff_p50: float | None,
    *,
    indifference_buffer_pct: float = CANONICAL_INDIFFERENCE_BUFFER_PCT,
    chain_id: str = "xbt_blake2b",
) -> str | None:
    """Canonical regime classifier for Bitcoin XBT (`chain_id = 'xbt_blake2b'`).

    Strictly evaluates the **effective / all-in arbitrage spread** (after the 3.00%
    marketplace fee and delivered efficiency haircut) against the configured
    indifference buffer (±15.0% by default). Raw paper baseline metrics
    (`raw_premium_pct_p50`, `arb_spread_pct_p50`) are NEVER used as a trigger.
    """
    if chain_id != "xbt_blake2b":
        raise ValueError(f"Canonical regime classification is strictly scoped to xbt_blake2b; got {chain_id!r}")

    if arb_spread_pct_eff_p50 is None:
        return None

    spread = float(arb_spread_pct_eff_p50)
    if np.isnan(spread) or np.isinf(spread):
        return None

    buffer = max(0.0, float(indifference_buffer_pct))
    if spread < -buffer:
        return "BUY_SPOT"
    if spread > buffer:
        return "RENT_HASH"
    return "NEUTRAL"


def classify_regime(
    arb_spread_pct_eff_p50: float | None,
    raw_premium_pct_p50: float | None = None,
    *,
    indifference_buffer_pct: float = CANONICAL_INDIFFERENCE_BUFFER_PCT,
) -> str | None:
    """Backwards-compatible alias for `classify_canonical_regime`.

    `raw_premium_pct_p50` is accepted only as a secondary informational parameter
    and is never used to trigger a regime signal.
    """
    _ = raw_premium_pct_p50
    return classify_canonical_regime(
        arb_spread_pct_eff_p50,
        indifference_buffer_pct=indifference_buffer_pct,
    )


def compute_survey_snapshot(
    chain_id: str,
    snapshot_ts: datetime,
    listings: Sequence[RawListingRecord],
    silo: ChainSiloConfig,
    tenant_id: str = DEFAULT_TENANT_ID,
    telemetry: NetworkTelemetry | None = None,
    spot_data: ExchangeSpotData | None = None,
    interval_granularity: str = "15m",
    previous_listings: Sequence[Mapping[str, Any]] | None = None,
    hashprice_obs: HashpriceObservation | None = None,
    include_tidehash_in_cap_weighted: bool = False,
) -> SurveySnapshotRecord | None:
    """Aggregate valid (non-outlier) listings into a SurveySnapshotRecord.

    Returns None when zero valid listings exist so upstream failures never
    overwrite valid historical data with zeros or nulls (TRS §8).
    """
    valid = [rec for rec in listings if not rec.is_outlier_filtered]
    if not valid:
        return None

    df = pd.DataFrame(
        [
            {
                "source": str(rec.source).strip().lower(),
                "is_synthetic": bool(rec.raw_payload.get("is_synthetic")),
                "ask_native_day": float(rec.ask_native_day),
                "posted_hash_th": float(rec.posted_hash_th),
                "delivered_hash_th": (
                    float(rec.delivered_hash_th)
                    if rec.delivered_hash_th is not None
                    else np.nan
                ),
                "status": str(rec.status).strip().lower(),
                "rpi_score": float(rec.rpi_score) if rec.rpi_score is not None else np.nan,
                "stale_reject_pct": (
                    float(rec.stale_reject_pct)
                    if rec.stale_reject_pct is not None
                    else np.nan
                ),
            }
            for rec in valid
        ]
    )

    # Keep TideHash order-book bids & synthetic available rows out of rig percentiles (P10-P90, P50).
    rig_df = df[df["source"] != "tidehash"]
    if rig_df.empty:
        rig_df = df

    asks = rig_df["ask_native_day"].to_numpy(dtype=float)

    # Section 4A: Price & Distribution Benchmarks (strictly rig-marketplace listings)
    p10, p25, p50, p75, p90 = np.percentile(asks, [10, 25, 50, 75, 90])
    rent_p10 = float(p10)
    rent_p25 = float(p25)
    rent_p50_median = float(p50)
    rent_p75 = float(p75)
    rent_p90 = float(p90)
    rent_mean_unweighted = float(rig_df["ask_native_day"].mean())

    cap_df = df if include_tidehash_in_cap_weighted else rig_df
    cap_asks = cap_df["ask_native_day"].to_numpy(dtype=float)
    cap_weights = cap_df["posted_hash_th"].to_numpy(dtype=float)
    total_weight = float(cap_weights.sum())
    rent_mean_cap_weighted = (
        float(np.dot(cap_asks, cap_weights) / total_weight)
        if total_weight > 0
        else rent_mean_unweighted
    )

    # v2.0 True bid-ask / clearing split (available asks vs. actually rented rigs)
    avail_asks = rig_df.loc[rig_df["status"] == "available", "ask_native_day"].to_numpy(dtype=float)
    rented_asks = rig_df.loc[rig_df["status"] == "rented", "ask_native_day"].to_numpy(dtype=float)
    rent_p50_available = float(np.percentile(avail_asks, 50)) if len(avail_asks) > 0 else None
    rent_p50_rented = float(np.percentile(rented_asks, 50)) if len(rented_asks) > 0 else None

    # Section 4B: Market Capacity, Supply & Utilization (includes all active sources)
    available_th = float(df.loc[df["status"] == "available", "posted_hash_th"].sum())
    rented_th = float(df.loc[df["status"] == "rented", "posted_hash_th"].sum())
    sum_posted_th = float(df["posted_hash_th"].sum())
    total_listed_th = available_th + rented_th if (available_th + rented_th) >= sum_posted_th else sum_posted_th
    active_rigs_count = int(len(df))
    provider_count = len({str(rec.source).strip().lower() for rec in valid if str(rec.source).strip()})

    # v2.0 Market structure & oligopoly tracking (top-5 owner concentration %)
    owner_th_map: dict[str, float] = {}
    for rec in valid:
        owner_val = str(rec.owner or rec.raw_payload.get("owner") or "").strip()
        if owner_val:
            owner_key = f"{str(rec.source).strip().lower()}:{owner_val.lower()}"
            owner_th_map[owner_key] = owner_th_map.get(owner_key, 0.0) + max(0.0, float(rec.posted_hash_th))
    unique_owners_count = len(owner_th_map) if owner_th_map else None
    total_owner_th = sum(owner_th_map.values())
    if owner_th_map and total_owner_th > 0:
        top5_th = sum(sorted(owner_th_map.values(), reverse=True)[:5])
        owner_concentration_top5_pct: float | None = min(max((top5_th / total_owner_th) * 100.0, 0.0), 100.0)
    else:
        owner_concentration_top5_pct = None

    utilization_pct = (
        min(max((rented_th / total_listed_th) * 100.0, 0.0), 100.0)
        if total_listed_th > 0
        else None
    )

    # v2.0 Volume & marketplace velocity (diffing raw_listings t vs t-1; exclude synthetic TideHash rows)
    newly_rented_th: float | None = None
    newly_rented_rigs_count: int | None = None
    released_th: float | None = None
    turnover_rate_pct: float | None = None
    if previous_listings:
        prev_map: dict[tuple[str, str], tuple[str, float]] = {}
        for prev in previous_listings:
            p_src = str(prev.get("source") or "").strip().lower()
            p_rig = str(prev.get("rig_id") or "").strip()
            if not p_src or not p_rig or p_rig == "tidehash-base-avail":
                continue
            p_status = str(prev.get("status") or "").strip().lower()
            try:
                p_th = max(0.0, float(prev.get("posted_hash_th") or 0.0))
            except (TypeError, ValueError):
                p_th = 0.0
            prev_map[(p_src, p_rig)] = (p_status, p_th)

        if prev_map:
            new_th = 0.0
            new_cnt = 0
            rel_th = 0.0
            for rec in valid:
                if bool(rec.raw_payload.get("is_synthetic")) or str(rec.rig_id).strip() == "tidehash-base-avail":
                    continue
                key = (str(rec.source).strip().lower(), str(rec.rig_id).strip())
                prev_entry = prev_map.get(key)
                if prev_entry is None:
                    continue
                prev_status, prev_th = prev_entry
                curr_status = str(rec.status).strip().lower()
                curr_th = max(0.0, float(rec.posted_hash_th))
                if curr_status == "rented" and prev_status != "rented":
                    new_th += curr_th
                    new_cnt += 1
                elif curr_status == "available" and prev_status == "rented":
                    rel_th += curr_th if curr_th > 0 else prev_th

            newly_rented_th = new_th
            newly_rented_rigs_count = new_cnt
            released_th = rel_th
            if total_listed_th > 0:
                turnover_rate_pct = ((new_th + rel_th) / total_listed_th) * 100.0

    # Section 4C: Posted vs. Delivered Hashrate (nullable when telemetry omitted)
    posted_hash_th = sum_posted_th
    telem_df = df[df["delivered_hash_th"].notna() & (df["delivered_hash_th"] > 0)]
    if not telem_df.empty:
        delivered_hash_th = float(telem_df["delivered_hash_th"].sum())
        telem_posted_th = float(telem_df["posted_hash_th"].sum())
        avg_delivery_eff_pct = (
            (delivered_hash_th / telem_posted_th) * 100.0
            if telem_posted_th > 0
            else None
        )
    else:
        delivered_hash_th = None
        avg_delivery_eff_pct = None

    rpi_series = df["rpi_score"].dropna()
    avg_rpi_score = (
        min(max(float(rpi_series.mean()), 0.0), 100.0)
        if not rpi_series.empty
        else None
    )

    stale_series = df["stale_reject_pct"].dropna()
    stale_reject_pct = (
        min(max(float(stale_series.mean()), 0.0), 100.0)
        if not stale_series.empty
        else None
    )

    rent_all_in_eff_p50 = compute_all_in_eff_p50(rent_p50_median, avg_delivery_eff_pct)

    # Section 4D: Network Yield, Spread & Regime Signals
    network_yield_native: float | None = None
    raw_premium_pct_p50: float | None = None
    arb_spread_pct_p50: float | None = None
    arb_spread_pct_eff_p50: float | None = None
    max_bid_ceiling: float | None = None
    regime_signal: str | None = None

    # Public telemetry & derived CSV fields (migration 002)
    btc_usd: float | None = None
    xbt_usd: float | None = None
    xbt_btc_spot: float | None = None
    xbt_difficulty: float | None = None
    xbt_block_reward: float | None = None
    xbt_net_hash_ths: float | None = None
    th_per_xbt_day: float | None = None
    rent_usd_th_day_p50: float | None = None
    breakeven_xbt_btc_p50: float | None = None
    breakeven_xbt_usd_p50: float | None = None

    if spot_data is not None and spot_data.btc_usd and spot_data.btc_usd > 0:
        btc_usd = float(spot_data.btc_usd)
    elif telemetry is not None and telemetry.btc_usd_fallback and telemetry.btc_usd_fallback > 0:
        btc_usd = float(telemetry.btc_usd_fallback)

    if spot_data is not None and spot_data.xbt_usd and spot_data.xbt_usd > 0:
        xbt_usd = float(spot_data.xbt_usd)
    elif telemetry is not None and telemetry.xbt_usd_fallback and telemetry.xbt_usd_fallback > 0:
        xbt_usd = float(telemetry.xbt_usd_fallback)

    if spot_data is not None and spot_data.xbt_per_btc and spot_data.xbt_per_btc > 0:
        xbt_btc_spot = float(spot_data.xbt_per_btc)
    elif telemetry is not None and telemetry.xbt_per_btc_fallback and telemetry.xbt_per_btc_fallback > 0:
        xbt_btc_spot = float(telemetry.xbt_per_btc_fallback)

    if btc_usd is not None and btc_usd > 0:
        rent_usd_th_day_p50 = (rent_p50_median / silo.btc_to_native_multiplier) * btc_usd

    if telemetry is not None and telemetry.block_reward > 0 and (
        telemetry.difficulty > 0 or telemetry.net_hash_ths > 0
    ):
        xbt_difficulty = float(telemetry.difficulty) if telemetry.difficulty > 0 else None
        xbt_block_reward = float(telemetry.block_reward)
        xbt_net_hash_ths = float(telemetry.net_hash_ths) if telemetry.net_hash_ths > 0 else None

        unit_to_th = unit_scale_h(silo.price_hash_unit) / 1e12

        # Difficulty-derived TH/s required to mine 1.00 XBT/day:
        #   th_per_xbt_day = (difficulty * 2^32) / (86,400 * block_reward * 10^12)
        # Reconciles 100% with both Simple and Advanced Google Sheets calculators (~95.99 TH/s).
        if xbt_difficulty is not None and xbt_difficulty > 0:
            th_per_xbt_day = (xbt_difficulty * DIFFICULTY_1_HASHES) / (
                SECONDS_PER_DAY * xbt_block_reward * HASHES_PER_TH
            )
            coins_per_unit_day = unit_to_th / th_per_xbt_day if th_per_xbt_day > 0 else 0.0
        elif xbt_net_hash_ths is not None and xbt_net_hash_ths > 0:
            coins_per_unit_day = (
                xbt_block_reward * telemetry.blocks_per_day * unit_to_th
            ) / xbt_net_hash_ths
            th_per_xbt_day = 1.0 / coins_per_unit_day if coins_per_unit_day > 0 else None
        else:
            coins_per_unit_day = 0.0

        # Raw vs. Effective Spread Assumptions:
        # - `arb_spread_pct_p50` (Col N) is the **Raw Spread** (0% fee, 100% efficiency),
        #   matching the Simple Calculator paper baseline.
        # - `arb_spread_pct_eff_p50` (Col T) is the **Effective Spread** (all-in w/ 3.00%
        #   checkout fee & 75.00% delivered efficiency, multiplier 1.03 / 0.75), matching
        #   the Advanced Calculator.
        raw_be_xbt_btc: float | None = None
        if th_per_xbt_day is not None and th_per_xbt_day > 0:
            rent_btc_th_day_p50 = rent_p50_median / silo.btc_to_native_multiplier
            raw_be_xbt_btc = th_per_xbt_day * rent_btc_th_day_p50
            effective_rent_btc_th_day_p50 = rent_btc_th_day_p50 * (
                (1.0 + MARKETPLACE_FEE_RATE) / EFFECTIVE_DELIVERY_EFFICIENCY
            )
            breakeven_xbt_btc_p50 = th_per_xbt_day * effective_rent_btc_th_day_p50
            if btc_usd is not None and btc_usd > 0:
                breakeven_xbt_usd_p50 = breakeven_xbt_btc_p50 * btc_usd

        if xbt_btc_spot is not None and xbt_btc_spot > 0 and coins_per_unit_day > 0:
            network_yield_native = (
                coins_per_unit_day * xbt_btc_spot * silo.btc_to_native_multiplier
            )
            if network_yield_native > 0:
                raw_premium_pct_p50 = (
                    (rent_p50_median - network_yield_native) / network_yield_native
                ) * 100.0
                max_bid_ceiling = network_yield_native * 1.20

            if raw_be_xbt_btc is not None and raw_be_xbt_btc > 0:
                arb_spread_pct_p50 = (
                    (xbt_btc_spot - raw_be_xbt_btc) / raw_be_xbt_btc
                ) * 100.0

            if breakeven_xbt_btc_p50 is not None and breakeven_xbt_btc_p50 > 0:
                arb_spread_pct_eff_p50 = (
                    (xbt_btc_spot - breakeven_xbt_btc_p50) / breakeven_xbt_btc_p50
                ) * 100.0

            regime_signal = classify_canonical_regime(arb_spread_pct_eff_p50, chain_id=chain_id)

    # v2.0 Implied 24h rental run-rate volume & spot 24h volume comparison
    clearing_rate_sats = (
        rent_p50_rented
        if rent_p50_rented is not None and rent_p50_rented > 0
        else rent_p50_median
    )
    implied_vol_btc_24h: float | None = (
        rented_th * (clearing_rate_sats / silo.btc_to_native_multiplier)
        if rented_th >= 0 and clearing_rate_sats > 0
        else None
    )
    implied_vol_usd_24h: float | None = (
        implied_vol_btc_24h * btc_usd
        if implied_vol_btc_24h is not None and btc_usd is not None and btc_usd > 0
        else None
    )
    spot_vol_btc_24h: float | None = (
        float(spot_data.spot_vol_btc_24h)
        if spot_data is not None and spot_data.spot_vol_btc_24h and spot_data.spot_vol_btc_24h > 0
        else None
    )
    spot_vol_usd_24h: float | None = (
        float(spot_data.spot_vol_usd_24h)
        if spot_data is not None and spot_data.spot_vol_usd_24h and spot_data.spot_vol_usd_24h > 0
        else None
    )

    return SurveySnapshotRecord(
        tenant_id=tenant_id,
        chain_id=chain_id,
        snapshot_ts=snapshot_ts,
        interval_granularity=interval_granularity,
        native_unit=silo.native_unit,
        rent_p10=_finite_or_none(rent_p10),
        rent_p25=_finite_or_none(rent_p25),
        rent_p50_median=float(rent_p50_median),
        rent_p75=_finite_or_none(rent_p75),
        rent_p90=_finite_or_none(rent_p90),
        rent_mean_unweighted=_finite_or_none(rent_mean_unweighted),
        rent_mean_cap_weighted=_finite_or_none(rent_mean_cap_weighted),
        rent_all_in_eff_p50=_finite_or_none(rent_all_in_eff_p50),
        total_listed_th=total_listed_th,
        available_th=available_th,
        rented_th=rented_th,
        active_rigs_count=active_rigs_count,
        utilization_pct=_finite_or_none(utilization_pct),
        posted_hash_th=_finite_or_none(posted_hash_th),
        delivered_hash_th=_finite_or_none(delivered_hash_th),
        avg_delivery_eff_pct=_finite_or_none(avg_delivery_eff_pct),
        avg_rpi_score=_finite_or_none(avg_rpi_score),
        stale_reject_pct=_finite_or_none(stale_reject_pct),
        network_yield_native=_finite_or_none(network_yield_native),
        raw_premium_pct_p50=_finite_or_none(raw_premium_pct_p50),
        arb_spread_pct_p50=_finite_or_none(arb_spread_pct_p50),
        arb_spread_pct_eff_p50=_finite_or_none(arb_spread_pct_eff_p50),
        max_bid_ceiling=_finite_or_none(max_bid_ceiling),
        regime_signal=regime_signal,
        btc_usd=_finite_or_none(btc_usd),
        xbt_usd=_finite_or_none(xbt_usd),
        xbt_btc_spot=_finite_or_none(xbt_btc_spot),
        xbt_difficulty=_finite_or_none(xbt_difficulty),
        xbt_block_reward=_finite_or_none(xbt_block_reward),
        xbt_net_hash_ths=_finite_or_none(xbt_net_hash_ths),
        th_per_xbt_day=_finite_or_none(th_per_xbt_day),
        rent_usd_th_day_p50=_finite_or_none(rent_usd_th_day_p50),
        breakeven_xbt_btc_p50=_finite_or_none(breakeven_xbt_btc_p50),
        breakeven_xbt_usd_p50=_finite_or_none(breakeven_xbt_usd_p50),
        provider_count=provider_count,
        unique_owners_count=unique_owners_count,
        newly_rented_th=_finite_or_none(newly_rented_th),
        newly_rented_rigs_count=newly_rented_rigs_count,
        released_th=_finite_or_none(released_th),
        implied_vol_btc_24h=_finite_or_none(implied_vol_btc_24h),
        implied_vol_usd_24h=_finite_or_none(implied_vol_usd_24h),
        turnover_rate_pct=_finite_or_none(turnover_rate_pct),
        rent_p50_available=_finite_or_none(rent_p50_available),
        rent_p50_rented=_finite_or_none(rent_p50_rented),
        owner_concentration_top5_pct=_finite_or_none(owner_concentration_top5_pct),
        spot_vol_btc_24h=_finite_or_none(spot_vol_btc_24h),
        spot_vol_usd_24h=_finite_or_none(spot_vol_usd_24h),
        schema_version=SCHEMA_VERSION,
        hashprice_sats_th_day=(
            _finite_or_none(hashprice_obs.sats_per_th_day)
            if hashprice_obs is not None
            else _finite_or_none(network_yield_native)
        ),
        hashprice_usd_th_day=(
            _finite_or_none(hashprice_obs.usd_per_th_day)
            if hashprice_obs is not None
            else (
                _finite_or_none((network_yield_native / silo.btc_to_native_multiplier) * btc_usd)
                if network_yield_native is not None and btc_usd is not None and btc_usd > 0
                else None
            )
        ),
        hashprice_source=hashprice_obs.source if hashprice_obs is not None else "fallback_derived",
        hashprice_source_type=(
            hashprice_obs.source_type if hashprice_obs is not None else "fallback_derived"
        ),
        hashprice_methodology_tag=(
            hashprice_obs.methodology_tag
            if hashprice_obs is not None
            else "theoretical_network_yield_fallback"
        ),
        hashprice_status=hashprice_obs.status if hashprice_obs is not None else "fallback",
        hashprice_is_stale=bool(hashprice_obs.is_stale) if hashprice_obs is not None else True,
        hashprice_observed_at=(
            hashprice_obs.observed_at if hashprice_obs is not None else snapshot_ts
        ),
    )


def _parse_iso_date(value: Any) -> date | None:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, str):
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


def compute_daily_ticker_record(
    chain_id: str,
    ticker_date: date,
    day_snapshots: Sequence[Mapping[str, Any]],
    prior_tickers_30d: Sequence[Mapping[str, Any]],
    tenant_id: str = DEFAULT_TENANT_ID,
    native_unit: str = "",
) -> DailyTickerRecord | None:
    """Compute a 1-row-per-chain daily UTC rollup and LOW/FAIR/HIGH band (TRS §5)."""
    if not day_snapshots:
        return None

    ordered = sorted(day_snapshots, key=lambda r: str(r.get("snapshot_ts") or ""))
    latest = ordered[-1]

    p50_close = _finite_or_none(latest.get("rent_p50_median"))
    if p50_close is None:
        return None

    p25_close = _finite_or_none(latest.get("rent_p25"))
    p75_close = _finite_or_none(latest.get("rent_p75"))
    unit = native_unit or str(latest.get("native_unit") or "")

    df = pd.DataFrame(ordered)

    def _mean_col(col: str) -> float | None:
        if col not in df.columns:
            return None
        s = pd.to_numeric(df[col], errors="coerce").dropna()
        return float(s.mean()) if not s.empty else None

    avg_utilization_pct = _mean_col("utilization_pct")
    if avg_utilization_pct is not None:
        avg_utilization_pct = min(max(avg_utilization_pct, 0.0), 100.0)
    avg_delivery_eff_pct = _mean_col("avg_delivery_eff_pct")
    network_yield_native = _mean_col("network_yield_native")

    # Rolling 30-day reference band from prior daily_tickers (fallback to [p50_close] on day 1)
    prior_by_date: dict[date, float] = {}
    prior_p50s: list[float] = []
    for row in prior_tickers_30d:
        close_val = _finite_or_none(row.get("p50_close"))
        row_date = _parse_iso_date(row.get("ticker_date"))
        if close_val is not None:
            prior_p50s.append(close_val)
            if row_date is not None:
                prior_by_date[row_date] = close_val

    band_sample = np.asarray(prior_p50s if prior_p50s else [p50_close], dtype=float)
    r25, r50, r75 = np.percentile(band_sample, [25, 50, 75])
    rolling_30d_p25 = float(r25)
    rolling_30d_p50 = float(r50)
    rolling_30d_p75 = float(r75)

    if p50_close < rolling_30d_p25:
        ref_band_label = "LOW"
    elif p50_close > rolling_30d_p75:
        ref_band_label = "HIGH"
    else:
        ref_band_label = "FAIR"

    def _pct_delta(prev_val: float | None) -> float | None:
        if prev_val is None or prev_val <= 0:
            return None
        return ((p50_close - prev_val) / prev_val) * 100.0

    dod_delta_pct = _pct_delta(prior_by_date.get(ticker_date - timedelta(days=1)))
    wow_delta_pct = _pct_delta(prior_by_date.get(ticker_date - timedelta(days=7)))

    return DailyTickerRecord(
        tenant_id=tenant_id,
        chain_id=chain_id,
        ticker_date=ticker_date,
        native_unit=unit,
        p50_close=p50_close,
        p25_close=p25_close,
        p75_close=p75_close,
        avg_utilization_pct=_finite_or_none(avg_utilization_pct),
        avg_delivery_eff_pct=_finite_or_none(avg_delivery_eff_pct),
        dod_delta_pct=_finite_or_none(dod_delta_pct),
        wow_delta_pct=_finite_or_none(wow_delta_pct),
        rolling_30d_p25=_finite_or_none(rolling_30d_p25),
        rolling_30d_p50=_finite_or_none(rolling_30d_p50),
        rolling_30d_p75=_finite_or_none(rolling_30d_p75),
        network_yield_native=_finite_or_none(network_yield_native),
        ref_band_label=ref_band_label,
    )
