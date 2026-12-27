"""Hashrate unit conversions, rate normalization, and TRS §4E outlier filtering."""

from __future__ import annotations

from dataclasses import replace

import numpy as np

from collector.config import ChainSiloConfig, SATS_PER_BTC, STANDBY_ASK_MEDIAN_MULTIPLIER
from collector.models import RawListingRecord

HASH_UNIT_TO_H: dict[str, float] = {
    "h": 1.0,
    "hash": 1.0,
    "kh": 1e3,
    "mh": 1e6,
    "gh": 1e9,
    "th": 1e12,
    "ph": 1e15,
    "eh": 1e18,
}

OFFLINE_STATUSES = frozenset({"offline", "disabled", "dead", "inactive"})


def _canonical_unit(unit: str) -> str:
    raw = unit.strip().lower()
    if raw.endswith("/s"):
        raw = raw[:-2]
    if raw in ("h", "hash"):
        return raw
    if raw.endswith("h") and raw[:-1] in ("k", "m", "g", "t", "p", "e"):
        return raw
    if raw in ("k", "m", "g", "t", "p", "e"):
        return f"{raw}h"
    if raw in HASH_UNIT_TO_H:
        return raw
    raise ValueError(f"Unsupported hashrate unit: {unit!r}")


def unit_scale_h(unit: str) -> float:
    """Return hashes-per-second represented by 1 unit (e.g., 'th' -> 1e12)."""
    canon = _canonical_unit(unit)
    return HASH_UNIT_TO_H[canon]


def convert_hashrate(value: float, from_unit: str, to_unit: str) -> float:
    """Convert a hashrate measurement from one SI unit to another."""
    from_scale = unit_scale_h(from_unit)
    to_scale = unit_scale_h(to_unit)
    return float(value) * (from_scale / to_scale)


def normalize_hashrate_to_th(value: float, unit: str) -> float:
    """Convert a hashrate measurement into TH/s."""
    return convert_hashrate(value, unit, "th")


def normalize_unit_day_rate(
    rate_per_unit_day: float,
    source_hash_unit: str,
    target_hash_unit: str,
    currency_multiplier: float = 1.0,
) -> float:
    """Convert a per-unit-per-day quote into the target unit/day.

    Example:
      - 0.00002873 BTC/TH/day -> sats/TH/day = 0.00002873 * 1e8 = 2873.0
      - 0.02873 BTC/PH/day -> BTC/TH/day = 0.02873 * (1e12 / 1e15) = 0.00002873
    """
    if rate_per_unit_day < 0:
        raise ValueError("rate_per_unit_day must be non-negative")
    if currency_multiplier <= 0:
        raise ValueError("currency_multiplier must be positive")
    source_scale = unit_scale_h(source_hash_unit)
    target_scale = unit_scale_h(target_hash_unit)
    return float(rate_per_unit_day) * (target_scale / source_scale) * float(currency_multiplier)


def normalize_quote_btc_th_day(rate_per_unit_day: float, source_hash_unit: str) -> float:
    """Normalize a BTC per-unit-per-day quote strictly into BTC/TH/day."""
    return normalize_unit_day_rate(rate_per_unit_day, source_hash_unit, "th", 1.0)


def btc_th_day_to_sats_th_day(rate_btc_th_day: float) -> float:
    """Convert a BTC/TH/day quote strictly into sats/TH/day."""
    if rate_btc_th_day < 0:
        raise ValueError("rate_btc_th_day must be non-negative")
    return float(rate_btc_th_day) * SATS_PER_BTC


def normalize_checkout_total(
    total_cost: float,
    rig_hash: float,
    hash_unit: str,
    hours: float,
    target_hash_unit: str,
    currency_multiplier: float = 1.0,
) -> float:
    """Normalize a total rental checkout price to strictly per-unit-per-day.

    Enforces TRS §4E.4 & §8:
      (Total_Cost / Rig_Units) * (24 / Hours) * currency_multiplier
    """
    if total_cost < 0:
        raise ValueError("total_cost must be non-negative")
    if rig_hash <= 0:
        raise ValueError("rig_hash must be positive")
    if hours <= 0:
        raise ValueError("hours must be positive")
    if currency_multiplier <= 0:
        raise ValueError("currency_multiplier must be positive")

    rig_target_units = convert_hashrate(rig_hash, hash_unit, target_hash_unit)
    return (float(total_cost) / rig_target_units) * (24.0 / float(hours)) * float(currency_multiplier)


def normalize_checkout_total_btc_th_day(
    total_btc: float,
    rig_hash: float,
    hash_unit: str,
    hours: float,
) -> float:
    """Normalize a total BTC rental checkout price strictly into BTC/TH/day."""
    return normalize_checkout_total(total_btc, rig_hash, hash_unit, hours, "th", 1.0)


def normalize_checkout_total_sats_th_day(
    total_btc: float,
    rig_hash: float,
    hash_unit: str,
    hours: float,
) -> float:
    """Normalize a total BTC rental checkout price strictly into sats/TH/day."""
    return btc_th_day_to_sats_th_day(
        normalize_checkout_total_btc_th_day(total_btc, rig_hash, hash_unit, hours)
    )


def deduplicate_listings(listings: list[RawListingRecord]) -> list[RawListingRecord]:
    """Deduplicate listings by (source, rig_id), keeping the last occurrence."""
    deduped: dict[tuple[str, str], RawListingRecord] = {}
    for rec in listings:
        deduped[(rec.source, str(rec.rig_id))] = rec
    return list(deduped.values())


def apply_outlier_filters(
    listings: list[RawListingRecord],
    silo: ChainSiloConfig,
    standby_multiplier: float = STANDBY_ASK_MEDIAN_MULTIPLIER,
) -> list[RawListingRecord]:
    """Apply TRS §4E outlier filters while retaining all rows for auditability.

    Rules applied in order:
      1. Offline / dead / non-positive hashrate or ask price.
      2. Micro-rigs (< 100 GH/s for silos where min_hash_th = 0.1).
      3. Standby ghost asks priced > 300% of preliminary raw median.
    """
    unique_listings = deduplicate_listings(listings)
    stage1_2: list[RawListingRecord] = []
    stage2_valid_asks: list[float] = []

    for rec in unique_listings:
        reason: str | None = None
        if not rec.is_online or rec.status.strip().lower() in OFFLINE_STATUSES:
            reason = "offline_or_dead"
        elif rec.posted_hash_th <= 0:
            reason = "non_positive_hashrate"
        elif rec.ask_native_day <= 0:
            reason = "non_positive_ask"
        elif silo.min_hash_th is not None and rec.posted_hash_th < silo.min_hash_th:
            reason = "micro_rig_lt_100gh"

        if reason is not None:
            stage1_2.append(replace(rec, is_outlier_filtered=True, outlier_reason=reason))
        else:
            stage1_2.append(replace(rec, is_outlier_filtered=False, outlier_reason=None))
            stage2_valid_asks.append(float(rec.ask_native_day))

    if not stage2_valid_asks:
        return stage1_2

    prelim_median = float(np.median(np.asarray(stage2_valid_asks, dtype=float)))
    standby_ceiling = prelim_median * standby_multiplier

    results: list[RawListingRecord] = []
    for rec in stage1_2:
        if not rec.is_outlier_filtered and rec.ask_native_day > standby_ceiling:
            results.append(
                replace(
                    rec,
                    is_outlier_filtered=True,
                    outlier_reason="standby_ask_gt_300pct",
                )
            )
        else:
            results.append(rec)

    return results
