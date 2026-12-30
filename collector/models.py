"""Typed domain models matching supabase/migrations/001_arc_hash_index.sql."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Any


def clean_scalar(value: Any) -> Any:
    """Convert NumPy scalars to native Python types and NaN/Inf floats to None."""
    if value is None:
        return None
    # Support numpy scalars without requiring numpy import in models
    if hasattr(value, "item") and callable(value.item):
        value = value.item()
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            return None
        return float(value)
    if isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: clean_scalar(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean_scalar(v) for v in value]
    return value


def _sanitize_dict(payload: dict[str, Any]) -> dict[str, Any]:
    return {k: clean_scalar(v) for k, v in payload.items()}


@dataclass
class RawListingRecord:
    """Single marketplace rig or order book entry normalized into a chain silo."""

    chain_id: str
    snapshot_ts: datetime
    source: str
    rig_id: str
    posted_hash_th: float
    delivered_hash_th: float | None
    ask_native_day: float  # sats/TH/day
    native_unit: str
    status: str
    is_online: bool
    rpi_score: float | None
    tenant_id: str
    ask_btc_th_day: float = 0.0  # BTC/TH/day
    is_outlier_filtered: bool = False
    outlier_reason: str | None = None
    stale_reject_pct: float | None = None
    owner: str | None = None
    raw_payload: dict[str, Any] = field(default_factory=dict)

    def to_db_dict(self) -> dict[str, Any]:
        """Serialize strictly to public.raw_listings columns."""
        payload = dict(self.raw_payload)
        payload["ask_btc_th_day"] = max(0.0, float(self.ask_btc_th_day))
        if self.owner and "owner" not in payload:
            payload["owner"] = self.owner
        return _sanitize_dict(
            {
                "tenant_id": self.tenant_id,
                "chain_id": self.chain_id,
                "snapshot_ts": self.snapshot_ts,
                "source": self.source,
                "rig_id": str(self.rig_id),
                "posted_hash_th": max(0.0, float(self.posted_hash_th)),
                "delivered_hash_th": self.delivered_hash_th,
                "ask_native_day": max(0.0, float(self.ask_native_day)),
                "native_unit": self.native_unit,
                "status": self.status,
                "rpi_score": self.rpi_score,
                "is_outlier_filtered": bool(self.is_outlier_filtered),
                "outlier_reason": self.outlier_reason,
                "raw_payload": payload,
            }
        )


@dataclass(frozen=True)
class ExchangeSpotData:
    """PyBLØCK Exchange spot pricing snapshot."""

    source: str
    ts: int | None
    xbt_usd: float | None  # btc_usd field from PyBLØCK = XBT / BLAKE2b
    btc_usd: float | None  # spm_usd field from PyBLØCK = BTC / SHA-256
    xbt_per_btc: float | None  # last price ratio XBT/BTC
    bid: float | None = None
    ask: float | None = None
    stale: bool = False
    spot_vol_btc_24h: float | None = None
    spot_vol_usd_24h: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return _sanitize_dict(
            {
                "source": self.source,
                "ts": self.ts,
                "xbt_usd": self.xbt_usd,
                "btc_usd": self.btc_usd,
                "xbt_per_btc": self.xbt_per_btc,
                "bid": self.bid,
                "ask": self.ask,
                "stale": self.stale,
                "spot_vol_btc_24h": self.spot_vol_btc_24h,
                "spot_vol_usd_24h": self.spot_vol_usd_24h,
            }
        )


@dataclass(frozen=True)
class NetworkTelemetry:
    """Network difficulty, subsidy, and hashrate telemetry (e.g., xbt.live)."""

    source: str
    chain_id: str
    height: int
    block_reward: float
    net_hash_hs: float
    net_hash_ths: float
    difficulty: float
    blocks_per_day: float = 144.0
    blocks_24h_observed: int | None = None
    xbt_per_btc_fallback: float | None = None
    xbt_usd_fallback: float | None = None
    btc_usd_fallback: float | None = None
    est_retarget_pct: float | None = None
    est_retarget_ts: datetime | None = None
    fee_share_pct: float | None = None
    mempool_tx_count: int | None = None

    def to_dict(self) -> dict[str, Any]:
        return _sanitize_dict(
            {
                "source": self.source,
                "chain_id": self.chain_id,
                "height": self.height,
                "block_reward": self.block_reward,
                "net_hash_hs": self.net_hash_hs,
                "net_hash_ths": self.net_hash_ths,
                "difficulty": self.difficulty,
                "blocks_per_day": self.blocks_per_day,
                "blocks_24h_observed": self.blocks_24h_observed,
                "xbt_per_btc_fallback": self.xbt_per_btc_fallback,
                "xbt_usd_fallback": self.xbt_usd_fallback,
                "btc_usd_fallback": self.btc_usd_fallback,
                "est_retarget_pct": self.est_retarget_pct,
                "est_retarget_ts": self.est_retarget_ts,
                "fee_share_pct": self.fee_share_pct,
                "mempool_tx_count": self.mempool_tx_count,
            }
        )


@dataclass(frozen=True)
class HashpriceObservation:
    """Dedicated external/realized Hashprice observation with source provenance."""

    sats_per_th_day: float | None
    usd_per_th_day: float | None
    source: str
    source_type: str  # "external_feed" | "realized_market" | "fallback_derived"
    methodology_tag: str
    status: str  # "live" | "delayed" | "fallback"
    is_stale: bool
    observed_at: datetime
    fetched_at: datetime
    age_seconds: int

    def to_dict(self) -> dict[str, Any]:
        return _sanitize_dict(
            {
                "sats_per_th_day": self.sats_per_th_day,
                "usd_per_th_day": self.usd_per_th_day,
                "source": self.source,
                "source_type": self.source_type,
                "methodology_tag": self.methodology_tag,
                "status": self.status,
                "is_stale": self.is_stale,
                "observed_at": self.observed_at,
                "fetched_at": self.fetched_at,
                "age_seconds": self.age_seconds,
            }
        )


@dataclass
class SurveySnapshotRecord:
    """Aggregated 15-minute survey row matching public.survey_snapshots."""

    tenant_id: str
    chain_id: str
    snapshot_ts: datetime
    interval_granularity: str
    native_unit: str

    # Section 4A: Price & Distribution Benchmarks
    rent_p10: float | None
    rent_p25: float | None
    rent_p50_median: float
    rent_p75: float | None
    rent_p90: float | None
    rent_mean_unweighted: float | None
    rent_mean_cap_weighted: float | None
    rent_all_in_eff_p50: float | None

    # Section 4B: Market Capacity, Supply & Utilization
    total_listed_th: float
    available_th: float
    rented_th: float
    active_rigs_count: int
    utilization_pct: float | None

    # Section 4C: Posted vs. Delivered Hashrate (Quality Metrics)
    posted_hash_th: float | None
    delivered_hash_th: float | None
    avg_delivery_eff_pct: float | None
    avg_rpi_score: float | None
    stale_reject_pct: float | None

    # Section 4D: Network Yield, Spread & Regime Signals
    network_yield_native: float | None
    raw_premium_pct_p50: float | None
    arb_spread_pct_p50: float | None
    max_bid_ceiling: float | None
    regime_signal: str | None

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
    # Active distinct rental marketplace count (migration 003) & rig owners (migration 004)
    provider_count: int = 0
    unique_owners_count: int | None = None
    # Effective Spread % at P50 with 3% fee & 75% delivered efficiency (migration 005)
    arb_spread_pct_eff_p50: float | None = None
    # Schema v2.0 baseline metrics (migration 006)
    newly_rented_th: float | None = None
    newly_rented_rigs_count: int | None = None
    released_th: float | None = None
    implied_vol_btc_24h: float | None = None
    implied_vol_usd_24h: float | None = None
    turnover_rate_pct: float | None = None
    rent_p50_available: float | None = None
    rent_p50_rented: float | None = None
    owner_concentration_top5_pct: float | None = None
    spot_vol_btc_24h: float | None = None
    spot_vol_usd_24h: float | None = None
    schema_version: str = "v2.0"
    # Hashprice external/realized revenue provenance (migration 009)
    hashprice_sats_th_day: float | None = None
    hashprice_usd_th_day: float | None = None
    hashprice_source: str | None = None
    hashprice_source_type: str | None = None
    hashprice_methodology_tag: str | None = None
    hashprice_status: str | None = None
    hashprice_is_stale: bool = False
    hashprice_observed_at: datetime | None = None

    def to_db_dict(self) -> dict[str, Any]:
        """Serialize strictly to public.survey_snapshots columns."""
        return _sanitize_dict(
            {
                "tenant_id": self.tenant_id,
                "chain_id": self.chain_id,
                "snapshot_ts": self.snapshot_ts,
                "interval_granularity": self.interval_granularity,
                "native_unit": self.native_unit,
                "rent_p10": self.rent_p10,
                "rent_p25": self.rent_p25,
                "rent_p50_median": self.rent_p50_median,
                "rent_p75": self.rent_p75,
                "rent_p90": self.rent_p90,
                "rent_mean_unweighted": self.rent_mean_unweighted,
                "rent_mean_cap_weighted": self.rent_mean_cap_weighted,
                "rent_all_in_eff_p50": self.rent_all_in_eff_p50,
                "total_listed_th": self.total_listed_th,
                "available_th": self.available_th,
                "rented_th": self.rented_th,
                "active_rigs_count": self.active_rigs_count,
                "utilization_pct": self.utilization_pct,
                "posted_hash_th": self.posted_hash_th,
                "delivered_hash_th": self.delivered_hash_th,
                "avg_delivery_eff_pct": self.avg_delivery_eff_pct,
                "avg_rpi_score": self.avg_rpi_score,
                "stale_reject_pct": self.stale_reject_pct,
                "network_yield_native": self.network_yield_native,
                "raw_premium_pct_p50": self.raw_premium_pct_p50,
                "arb_spread_pct_p50": self.arb_spread_pct_p50,
                "arb_spread_pct_eff_p50": self.arb_spread_pct_eff_p50,
                "max_bid_ceiling": self.max_bid_ceiling,
                "regime_signal": self.regime_signal,
                "btc_usd": self.btc_usd,
                "xbt_usd": self.xbt_usd,
                "xbt_btc_spot": self.xbt_btc_spot,
                "xbt_difficulty": self.xbt_difficulty,
                "xbt_block_reward": self.xbt_block_reward,
                "xbt_net_hash_ths": self.xbt_net_hash_ths,
                "th_per_xbt_day": self.th_per_xbt_day,
                "rent_usd_th_day_p50": self.rent_usd_th_day_p50,
                "breakeven_xbt_btc_p50": self.breakeven_xbt_btc_p50,
                "breakeven_xbt_usd_p50": self.breakeven_xbt_usd_p50,
                "provider_count": int(self.provider_count),
                "unique_owners_count": (
                    int(self.unique_owners_count)
                    if self.unique_owners_count is not None
                    else None
                ),
                "newly_rented_th": self.newly_rented_th,
                "newly_rented_rigs_count": (
                    int(self.newly_rented_rigs_count)
                    if self.newly_rented_rigs_count is not None
                    else None
                ),
                "released_th": self.released_th,
                "implied_vol_btc_24h": self.implied_vol_btc_24h,
                "implied_vol_usd_24h": self.implied_vol_usd_24h,
                "turnover_rate_pct": self.turnover_rate_pct,
                "rent_p50_available": self.rent_p50_available,
                "rent_p50_rented": self.rent_p50_rented,
                "owner_concentration_top5_pct": self.owner_concentration_top5_pct,
                "spot_vol_btc_24h": self.spot_vol_btc_24h,
                "spot_vol_usd_24h": self.spot_vol_usd_24h,
                "schema_version": self.schema_version,
                "hashprice_sats_th_day": self.hashprice_sats_th_day,
                "hashprice_usd_th_day": self.hashprice_usd_th_day,
                "hashprice_source": self.hashprice_source,
                "hashprice_source_type": self.hashprice_source_type,
                "hashprice_methodology_tag": self.hashprice_methodology_tag,
                "hashprice_status": self.hashprice_status,
                "hashprice_is_stale": bool(self.hashprice_is_stale),
                "hashprice_observed_at": self.hashprice_observed_at,
            }
        )

    def to_btc_th_day_dict(self) -> dict[str, Any]:
        """Return companion BTC/TH/day view of price, yield, and bid ceiling fields."""

        def _sats_to_btc(val: float | None) -> float | None:
            if val is None:
                return None
            return float(val) / 100_000_000.0

        return _sanitize_dict(
            {
                "unit": "BTC/TH/day",
                "rent_p10": _sats_to_btc(self.rent_p10),
                "rent_p25": _sats_to_btc(self.rent_p25),
                "rent_p50_median": _sats_to_btc(self.rent_p50_median),
                "rent_p75": _sats_to_btc(self.rent_p75),
                "rent_p90": _sats_to_btc(self.rent_p90),
                "rent_mean_unweighted": _sats_to_btc(self.rent_mean_unweighted),
                "rent_mean_cap_weighted": _sats_to_btc(self.rent_mean_cap_weighted),
                "rent_all_in_eff_p50": _sats_to_btc(self.rent_all_in_eff_p50),
                "network_yield_btc_th_day": _sats_to_btc(self.network_yield_native),
                "max_bid_ceiling_btc_th_day": _sats_to_btc(self.max_bid_ceiling),
            }
        )

    def to_csv_row_dict(self) -> dict[str, Any]:
        """Return the exact 22-column (A–V) CSV contract dictionary for inspection/dry-run."""
        rent_btc_p25 = self.rent_p25 / 100_000_000.0 if self.rent_p25 is not None else None
        rent_btc_p50 = float(self.rent_p50_median) / 100_000_000.0
        raw_be_btc = (
            self.th_per_xbt_day * rent_btc_p50 if self.th_per_xbt_day is not None else None
        )
        raw_be_usd = (
            raw_be_btc * self.btc_usd
            if raw_be_btc is not None and self.btc_usd is not None
            else None
        )
        return _sanitize_dict(
            {
                "timestamp_utc": self.snapshot_ts,
                "btc_usd": self.btc_usd,
                "xbt_usd": self.xbt_usd,
                "xbt_btc_spot": self.xbt_btc_spot,
                "xbt_difficulty": self.xbt_difficulty,
                "xbt_block_reward": self.xbt_block_reward,
                "xbt_net_hash_ths": self.xbt_net_hash_ths,
                "th_per_xbt_day": self.th_per_xbt_day,
                "rent_btc_th_day_p25": rent_btc_p25,
                "rent_btc_th_day_p50": rent_btc_p50,
                "rent_usd_th_day_p50": self.rent_usd_th_day_p50,
                "raw_breakeven_xbt_btc_p50": raw_be_btc,
                "raw_breakeven_xbt_usd_p50": raw_be_usd,
                "raw_arb_spread_pct_p50": self.arb_spread_pct_p50,
                "eff_breakeven_xbt_btc_p50": self.breakeven_xbt_btc_p50,
                "eff_breakeven_xbt_usd_p50": self.breakeven_xbt_usd_p50,
                "eff_arb_spread_pct_p50": self.arb_spread_pct_eff_p50,
                "regime_signal": self.regime_signal,
                "active_rigs_count": self.active_rigs_count,
                "provider_count": int(self.provider_count),
                "total_listed_th": self.total_listed_th,
                "available_th": self.available_th,
            }
        )


@dataclass
class DailyTickerRecord:
    """Daily UTC closing ticker row matching public.daily_tickers."""

    tenant_id: str
    chain_id: str
    ticker_date: date
    native_unit: str
    p50_close: float
    p25_close: float | None
    p75_close: float | None
    avg_utilization_pct: float | None
    avg_delivery_eff_pct: float | None
    dod_delta_pct: float | None
    wow_delta_pct: float | None
    rolling_30d_p25: float | None
    rolling_30d_p50: float | None
    rolling_30d_p75: float | None
    network_yield_native: float | None
    ref_band_label: str

    def to_db_dict(self) -> dict[str, Any]:
        """Serialize strictly to public.daily_tickers columns."""
        return _sanitize_dict(
            {
                "tenant_id": self.tenant_id,
                "chain_id": self.chain_id,
                "ticker_date": self.ticker_date,
                "native_unit": self.native_unit,
                "p50_close": self.p50_close,
                "p25_close": self.p25_close,
                "p75_close": self.p75_close,
                "avg_utilization_pct": self.avg_utilization_pct,
                "avg_delivery_eff_pct": self.avg_delivery_eff_pct,
                "dod_delta_pct": self.dod_delta_pct,
                "wow_delta_pct": self.wow_delta_pct,
                "rolling_30d_p25": self.rolling_30d_p25,
                "rolling_30d_p50": self.rolling_30d_p50,
                "rolling_30d_p75": self.rolling_30d_p75,
                "network_yield_native": self.network_yield_native,
                "ref_band_label": self.ref_band_label,
            }
        )
