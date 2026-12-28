"""Weekly Survey aggregation engine for Bitcoin XBT (chain_id = 'xbt_blake2b').

Computes 7-day percentile medians, week-over-week (WoW) deltas, bid-ask clearing
splits, v2.0 flow/turnover & oligopoly metrics, Raw vs. Effective spreads, and
actionable Arc procurement targets from public.survey_snapshots.
"""

from __future__ import annotations

import logging
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping, Sequence

import numpy as np

from collector.config import PRIMARY_CHAIN_ID

logger = logging.getLogger(__name__)

SNAPSHOT_REPORT_COLUMNS = ",".join(
    [
        "snapshot_ts",
        "chain_id",
        "schema_version",
        "rent_p10",
        "rent_p25",
        "rent_p50_median",
        "rent_p75",
        "rent_p90",
        "rent_mean_cap_weighted",
        "rent_p50_available",
        "rent_p50_rented",
        "total_listed_th",
        "available_th",
        "rented_th",
        "active_rigs_count",
        "utilization_pct",
        "avg_delivery_eff_pct",
        "avg_rpi_score",
        "network_yield_native",
        "arb_spread_pct_p50",
        "arb_spread_pct_eff_p50",
        "max_bid_ceiling",
        "regime_signal",
        "btc_usd",
        "xbt_usd",
        "xbt_btc_spot",
        "xbt_difficulty",
        "xbt_block_reward",
        "th_per_xbt_day",
        "breakeven_xbt_btc_p50",
        "breakeven_xbt_usd_p50",
        "provider_count",
        "unique_owners_count",
        "owner_concentration_top5_pct",
        "newly_rented_th",
        "newly_rented_rigs_count",
        "released_th",
        "turnover_rate_pct",
        "implied_vol_btc_24h",
        "implied_vol_usd_24h",
        "spot_vol_btc_24h",
        "spot_vol_usd_24h",
    ]
)


def _to_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool) or val == "":
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if np.isfinite(f) else None


def _median_col(rows: Sequence[Mapping[str, Any]], key: str) -> float | None:
    vals = [v for r in rows if (v := _to_float(r.get(key))) is not None]
    if not vals:
        return None
    return float(np.median(vals))


def _mean_col(rows: Sequence[Mapping[str, Any]], key: str) -> float | None:
    vals = [v for r in rows if (v := _to_float(r.get(key))) is not None]
    if not vals:
        return None
    return float(np.mean(vals))


def _sum_col(rows: Sequence[Mapping[str, Any]], key: str) -> float | None:
    vals = [v for r in rows if (v := _to_float(r.get(key))) is not None]
    if not vals:
        return None
    return float(np.sum(vals))


def _pct_delta(curr: float | None, prev: float | None) -> float | None:
    if curr is None or prev is None or prev == 0:
        return None
    return ((curr - prev) / prev) * 100.0


@dataclass(frozen=True)
class WeeklySurveyReport:
    """Structured weekly market survey digest for chain_id = 'xbt_blake2b'."""

    chain_id: str
    period_start: datetime
    period_end: datetime
    days: int
    snapshot_count: int
    prior_snapshot_count: int
    latest_snapshot_ts: str

    # Distribution medians across the reporting window (sats/TH/day)
    p10: float | None
    p25: float | None
    p50: float
    p75: float | None
    p90: float | None
    cap_weighted_mean: float | None
    rent_p50_available: float | None
    rent_p50_rented: float | None

    # Week-over-week deltas (None on Week 1 cold start)
    prev_p50: float | None
    delta_p50_sats: float | None
    delta_p50_pct: float | None
    prev_utilization_pct: float | None
    delta_utilization_pct: float | None
    prev_available_th: float | None
    delta_available_th_pct: float | None

    # Capacity, utilization, quality & oligopoly structure
    avg_utilization_pct: float | None
    avg_total_listed_th: float | None
    avg_available_th: float | None
    avg_active_rigs: float | None
    avg_unique_owners: float | None
    avg_owner_concentration_top5_pct: float | None
    avg_delivery_eff_pct: float | None
    avg_rpi_score: float | None

    # Flow & volume comparison (v2.0 baseline)
    total_newly_rented_th: float | None
    total_newly_rented_rigs: int | None
    total_released_th: float | None
    avg_turnover_rate_pct: float | None
    avg_implied_vol_btc_24h: float | None
    avg_implied_vol_usd_24h: float | None
    avg_spot_vol_btc_24h: float | None
    avg_spot_vol_usd_24h: float | None

    # Network yield, spreads & latest reference prices
    avg_network_yield_native: float | None
    avg_raw_spread_pct: float | None
    avg_eff_spread_pct: float | None
    latest_btc_usd: float | None
    latest_xbt_usd: float | None
    latest_xbt_btc_spot: float | None
    latest_th_per_xbt_day: float | None
    latest_breakeven_xbt_btc: float | None
    latest_breakeven_xbt_usd: float | None

    # Actionable Arc procurement targets & regime
    dominant_regime: str
    max_bid_ceiling_sats: float | None
    target_p25_bid_sats: float | None
    recommendations: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "chain_id": self.chain_id,
            "period_start": self.period_start.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
            "period_end": self.period_end.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
            "days": self.days,
            "snapshot_count": self.snapshot_count,
            "prior_snapshot_count": self.prior_snapshot_count,
            "latest_snapshot_ts": self.latest_snapshot_ts,
            "p10": self.p10,
            "p25": self.p25,
            "p50": self.p50,
            "p75": self.p75,
            "p90": self.p90,
            "cap_weighted_mean": self.cap_weighted_mean,
            "rent_p50_available": self.rent_p50_available,
            "rent_p50_rented": self.rent_p50_rented,
            "delta_p50_sats": self.delta_p50_sats,
            "delta_p50_pct": self.delta_p50_pct,
            "delta_utilization_pct": self.delta_utilization_pct,
            "avg_utilization_pct": self.avg_utilization_pct,
            "avg_total_listed_th": self.avg_total_listed_th,
            "avg_available_th": self.avg_available_th,
            "avg_active_rigs": self.avg_active_rigs,
            "avg_unique_owners": self.avg_unique_owners,
            "avg_owner_concentration_top5_pct": self.avg_owner_concentration_top5_pct,
            "avg_network_yield_native": self.avg_network_yield_native,
            "avg_raw_spread_pct": self.avg_raw_spread_pct,
            "avg_eff_spread_pct": self.avg_eff_spread_pct,
            "dominant_regime": self.dominant_regime,
            "max_bid_ceiling_sats": self.max_bid_ceiling_sats,
            "target_p25_bid_sats": self.target_p25_bid_sats,
            "recommendations": self.recommendations,
        }


def _build_recommendations(
    *,
    dominant_regime: str,
    p50: float,
    p25: float | None,
    rent_p50_available: float | None,
    rent_p50_rented: float | None,
    avg_utilization_pct: float | None,
    avg_eff_spread_pct: float | None,
    max_bid_ceiling_sats: float | None,
    avg_owner_concentration_top5_pct: float | None,
) -> list[str]:
    recs: list[str] = []

    if dominant_regime == "RENT_HASH":
        recs.append(
            f"Favorable hash-rental window (Effective Spread {avg_eff_spread_pct:+.2f}%): "
            f"accumulate Blake2b rigs near P25 ({p25:,.0f} sats/TH/d) up to P50 ({p50:,.0f} sats/TH/d)."
            if p25 is not None and avg_eff_spread_pct is not None
            else "Favorable hash-rental window: deploy capital into high-RPI rigs near P25–P50."
        )
    elif dominant_regime == "BUY_SPOT":
        recs.append(
            f"Effective rental cost exceeds spot replacement (Effective Spread {avg_eff_spread_pct:+.2f}%): "
            f"prefer direct spot XBT accumulation on PyBLØCK over chasing elevated rig asks."
            if avg_eff_spread_pct is not None
            else "Effective rental cost exceeds spot replacement: prefer buying spot XBT over renting."
        )
    else:
        spread_str = f" ({avg_eff_spread_pct:+.2f}% Effective Spread)" if avg_eff_spread_pct is not None else ""
        recs.append(
            f"Neutral arbitrage band{spread_str}: stay selective—only fill P25 bargain rigs "
            f"({p25:,.0f} sats/TH/d) with RPI ≥ 95 and avoid chasing above P50 ({p50:,.0f} sats/TH/d)."
            if p25 is not None
            else f"Neutral arbitrage band{spread_str}: stay selective and cap bids near P50 ({p50:,.0f} sats/TH/d)."
        )

    if max_bid_ceiling_sats is not None:
        recs.append(
            f"Hard Arc bid discipline: do not exceed {max_bid_ceiling_sats:,.0f} sats/TH/day "
            f"(Intrinsic Network Yield × 1.20) to avoid unhedged capital drag."
        )

    if rent_p50_available is not None and rent_p50_rented is not None and rent_p50_rented > 0:
        ask_gap_pct = ((rent_p50_available - rent_p50_rented) / rent_p50_rented) * 100.0
        if ask_gap_pct >= 10.0:
            recs.append(
                f"Wide bid-ask gap (+{ask_gap_pct:.1f}%): open asks sit at {rent_p50_available:,.0f} sats/TH/d "
                f"while rented deals clear at {rent_p50_rented:,.0f} sats/TH/d—wait for contract rollovers instead of lifting top-of-book."
            )

    if avg_utilization_pct is not None:
        if avg_utilization_pct >= 75.0:
            recs.append(
                f"Tight inventory ({avg_utilization_pct:.1f}% utilization): expect rapid upward repricing on available rigs."
            )
        elif avg_utilization_pct <= 45.0:
            recs.append(
                f"Ample idle capacity ({avg_utilization_pct:.1f}% utilization): buyers hold pricing leverage—negotiate or filter for sub-P50 rigs."
            )

    if avg_owner_concentration_top5_pct is not None and avg_owner_concentration_top5_pct >= 50.0:
        recs.append(
            f"High supply concentration: top 5 rig owners control {avg_owner_concentration_top5_pct:.1f}% of listed TH/s—"
            "diversify rentals across multiple owners to limit single-farm downtime risk."
        )

    return recs


def compute_weekly_survey(
    current_rows: Sequence[Mapping[str, Any]],
    prior_rows: Sequence[Mapping[str, Any]] | None = None,
    *,
    period_start: datetime | None = None,
    period_end: datetime | None = None,
    days: int = 7,
    chain_id: str = PRIMARY_CHAIN_ID,
) -> WeeklySurveyReport | None:
    """Aggregate current-window vs. prior-window survey_snapshots into a WeeklySurveyReport."""
    if not current_rows:
        return None

    sorted_curr = sorted(current_rows, key=lambda r: str(r.get("snapshot_ts") or ""))
    latest = sorted_curr[-1]
    prior = list(prior_rows or [])

    now_utc = period_end or datetime.now(timezone.utc)
    start_utc = period_start or (now_utc - timedelta(days=days))

    p50 = _median_col(sorted_curr, "rent_p50_median")
    if p50 is None:
        return None

    p10 = _median_col(sorted_curr, "rent_p10")
    p25 = _median_col(sorted_curr, "rent_p25")
    p75 = _median_col(sorted_curr, "rent_p75")
    p90 = _median_col(sorted_curr, "rent_p90")
    cap_weighted_mean = _median_col(sorted_curr, "rent_mean_cap_weighted")
    rent_p50_available = _median_col(sorted_curr, "rent_p50_available")
    rent_p50_rented = _median_col(sorted_curr, "rent_p50_rented")

    avg_utilization_pct = _mean_col(sorted_curr, "utilization_pct")
    avg_total_listed_th = _mean_col(sorted_curr, "total_listed_th")
    avg_available_th = _mean_col(sorted_curr, "available_th")
    avg_active_rigs = _mean_col(sorted_curr, "active_rigs_count")
    avg_unique_owners = _mean_col(sorted_curr, "unique_owners_count")
    avg_owner_concentration_top5_pct = _mean_col(sorted_curr, "owner_concentration_top5_pct")
    avg_delivery_eff_pct = _mean_col(sorted_curr, "avg_delivery_eff_pct")
    avg_rpi_score = _mean_col(sorted_curr, "avg_rpi_score")

    prev_p50 = _median_col(prior, "rent_p50_median") if prior else None
    delta_p50_sats = (p50 - prev_p50) if prev_p50 is not None else None
    delta_p50_pct = _pct_delta(p50, prev_p50)

    prev_utilization_pct = _mean_col(prior, "utilization_pct") if prior else None
    delta_utilization_pct = (
        (avg_utilization_pct - prev_utilization_pct)
        if avg_utilization_pct is not None and prev_utilization_pct is not None
        else None
    )

    prev_available_th = _mean_col(prior, "available_th") if prior else None
    delta_available_th_pct = _pct_delta(avg_available_th, prev_available_th)

    total_newly_rented_th = _sum_col(sorted_curr, "newly_rented_th")
    raw_new_rigs_sum = _sum_col(sorted_curr, "newly_rented_rigs_count")
    total_newly_rented_rigs = int(round(raw_new_rigs_sum)) if raw_new_rigs_sum is not None else None
    total_released_th = _sum_col(sorted_curr, "released_th")
    avg_turnover_rate_pct = _mean_col(sorted_curr, "turnover_rate_pct")
    avg_implied_vol_btc_24h = _mean_col(sorted_curr, "implied_vol_btc_24h")
    avg_implied_vol_usd_24h = _mean_col(sorted_curr, "implied_vol_usd_24h")
    avg_spot_vol_btc_24h = _mean_col(sorted_curr, "spot_vol_btc_24h")
    avg_spot_vol_usd_24h = _mean_col(sorted_curr, "spot_vol_usd_24h")

    avg_network_yield_native = _mean_col(sorted_curr, "network_yield_native")
    avg_raw_spread_pct = _mean_col(sorted_curr, "arb_spread_pct_p50")
    avg_eff_spread_pct = _mean_col(sorted_curr, "arb_spread_pct_eff_p50")

    regimes = [str(r.get("regime_signal")).strip() for r in sorted_curr if r.get("regime_signal")]
    if regimes:
        dominant_regime = Counter(regimes).most_common(1)[0][0]
    elif avg_eff_spread_pct is not None:
        dominant_regime = (
            "BUY_SPOT" if avg_eff_spread_pct < -15.0 else "RENT_HASH" if avg_eff_spread_pct > 15.0 else "NEUTRAL"
        )
    else:
        dominant_regime = "NEUTRAL"

    max_bid_ceiling_sats = (
        _to_float(latest.get("max_bid_ceiling"))
        or (avg_network_yield_native * 1.20 if avg_network_yield_native is not None else None)
    )

    recommendations = _build_recommendations(
        dominant_regime=dominant_regime,
        p50=p50,
        p25=p25,
        rent_p50_available=rent_p50_available,
        rent_p50_rented=rent_p50_rented,
        avg_utilization_pct=avg_utilization_pct,
        avg_eff_spread_pct=avg_eff_spread_pct,
        max_bid_ceiling_sats=max_bid_ceiling_sats,
        avg_owner_concentration_top5_pct=avg_owner_concentration_top5_pct,
    )

    return WeeklySurveyReport(
        chain_id=chain_id,
        period_start=start_utc,
        period_end=now_utc,
        days=days,
        snapshot_count=len(sorted_curr),
        prior_snapshot_count=len(prior),
        latest_snapshot_ts=str(latest.get("snapshot_ts") or ""),
        p10=p10,
        p25=p25,
        p50=p50,
        p75=p75,
        p90=p90,
        cap_weighted_mean=cap_weighted_mean,
        rent_p50_available=rent_p50_available,
        rent_p50_rented=rent_p50_rented,
        prev_p50=prev_p50,
        delta_p50_sats=delta_p50_sats,
        delta_p50_pct=delta_p50_pct,
        prev_utilization_pct=prev_utilization_pct,
        delta_utilization_pct=delta_utilization_pct,
        prev_available_th=prev_available_th,
        delta_available_th_pct=delta_available_th_pct,
        avg_utilization_pct=avg_utilization_pct,
        avg_total_listed_th=avg_total_listed_th,
        avg_available_th=avg_available_th,
        avg_active_rigs=avg_active_rigs,
        avg_unique_owners=avg_unique_owners,
        avg_owner_concentration_top5_pct=avg_owner_concentration_top5_pct,
        avg_delivery_eff_pct=avg_delivery_eff_pct,
        avg_rpi_score=avg_rpi_score,
        total_newly_rented_th=total_newly_rented_th,
        total_newly_rented_rigs=total_newly_rented_rigs,
        total_released_th=total_released_th,
        avg_turnover_rate_pct=avg_turnover_rate_pct,
        avg_implied_vol_btc_24h=avg_implied_vol_btc_24h,
        avg_implied_vol_usd_24h=avg_implied_vol_usd_24h,
        avg_spot_vol_btc_24h=avg_spot_vol_btc_24h,
        avg_spot_vol_usd_24h=avg_spot_vol_usd_24h,
        avg_network_yield_native=avg_network_yield_native,
        avg_raw_spread_pct=avg_raw_spread_pct,
        avg_eff_spread_pct=avg_eff_spread_pct,
        latest_btc_usd=_to_float(latest.get("btc_usd")),
        latest_xbt_usd=_to_float(latest.get("xbt_usd")),
        latest_xbt_btc_spot=_to_float(latest.get("xbt_btc_spot")),
        latest_th_per_xbt_day=_to_float(latest.get("th_per_xbt_day")),
        latest_breakeven_xbt_btc=_to_float(latest.get("breakeven_xbt_btc_p50")),
        latest_breakeven_xbt_usd=_to_float(latest.get("breakeven_xbt_usd_p50")),
        dominant_regime=dominant_regime,
        max_bid_ceiling_sats=max_bid_ceiling_sats,
        target_p25_bid_sats=p25,
        recommendations=recommendations,
    )


def fetch_window_snapshots(
    client: Any,
    *,
    start_ts: datetime,
    end_ts: datetime,
    chain_id: str = PRIMARY_CHAIN_ID,
    page_size: int = 1000,
) -> list[dict[str, Any]]:
    """Fetch paginated survey_snapshots rows in [start_ts, end_ts) for chain_id."""
    start_iso = start_ts.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    end_iso = end_ts.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        resp = (
            client.table("survey_snapshots")
            .select(SNAPSHOT_REPORT_COLUMNS)
            .eq("chain_id", chain_id)
            .gte("snapshot_ts", start_iso)
            .lt("snapshot_ts", end_iso)
            .order("snapshot_ts", desc=False)
            .range(offset, offset + page_size - 1)
            .execute()
        )
        chunk = getattr(resp, "data", None) or []
        if not chunk:
            break
        rows.extend(chunk)
        if len(chunk) < page_size:
            break
        offset += page_size
    return rows
