"""Arc Hash Index 2.0 Data Lake (`ahi_v2` schema) non-blocking collector module.

Strictly scoped to `chain_id = 'xbt_blake2b'`. Reuses data already fetched by
`collector/main.py` (MRR, NiceHash, PyBLØCK, and xbt.live / Kilombino fallback)
with zero additional upstream API calls.
"""

from __future__ import annotations

import logging
import math
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping, Sequence

import numpy as np

from collector.config import MARKETPLACE_FEE_RATE, PRIMARY_CHAIN_ID, SATS_PER_BTC
from collector.models import NetworkTelemetry, RawListingRecord, SurveySnapshotRecord, clean_scalar

logger = logging.getLogger("collector.v2_lake")

AHI_V2_SCHEMA = "ahi_v2"
EFFICIENCY_TIERS: tuple[tuple[str, float], ...] = (
    ("eff_75_sats", 0.75),
    ("eff_80_sats", 0.80),
    ("eff_85_sats", 0.85),
    ("eff_90_sats", 0.90),
)

# 15-minute cadence: 4 intervals/hr * 24 hr/day * 365 days/yr = 35,040 periods/yr
PERIODS_PER_YEAR_15M = 4 * 24 * 365
# Trailing window sizes (15m intervals) and minimum required prior rows
VOL_WINDOWS: dict[str, tuple[int, int]] = {
    "vol_24h_pct": (24, 96),     # min 24 prior rows, up to 24h (96 x 15m)
    "vol_7d_pct": (168, 672),    # min 168 prior rows, up to 7d (672 x 15m)
    "vol_30d_pct": (720, 2880),  # min 720 prior rows, up to 30d (2880 x 15m)
}
RETARGET_EPOCH_BLOCKS = 2016
TARGET_BLOCK_TIME_SEC = 600.0


def _assert_xbt_blake2b(chain_id: str) -> None:
    if chain_id != PRIMARY_CHAIN_ID:
        raise ValueError(
            f"ahi_v2 data lake is strictly scoped to chain_id={PRIMARY_CHAIN_ID!r}; got {chain_id!r}"
        )


def calculate_efficiency_tier(
    base_rate_sats: float,
    eff: float,
    *,
    fee_rate: float = MARKETPLACE_FEE_RATE,
) -> float:
    """Compute effective all-in sats/TH/day cost for a delivered efficiency tier.

    Formula: base_rate * (1 + 0.03) / eff
    """
    if eff <= 0:
        raise ValueError("Efficiency ratio must be strictly positive.")
    return round((float(base_rate_sats) * (1.0 + float(fee_rate))) / float(eff), 4)


def compute_bid_ask_spread(
    rent_p50_available: float | None,
    rent_p50_rented: float | None,
) -> float | None:
    """Compute bid-ask spread in sats/TH/day: rent_p50_available - rent_p50_rented."""
    if rent_p50_available is None or rent_p50_rented is None:
        return None
    return round(float(rent_p50_available) - float(rent_p50_rented), 4)


def calculate_herfindahl_index(shares_pct: Sequence[float]) -> float | None:
    """Compute Herfindahl-Hirschman Index (HHI, 0..10000) from percentage shares (0..100)."""
    if not shares_pct:
        return None
    return round(float(sum(float(s) ** 2 for s in shares_pct)), 2)


def compute_owner_hhi(listings: Sequence[RawListingRecord]) -> float | None:
    """Compute capacity-weighted owner concentration HHI across valid listings."""
    owner_th_map: dict[str, float] = {}
    for rec in listings:
        if rec.is_outlier_filtered:
            continue
        owner_val = str(rec.owner or rec.raw_payload.get("owner") or "").strip()
        if not owner_val:
            continue
        owner_key = f"{str(rec.source).strip().lower()}:{owner_val.lower()}"
        owner_th_map[owner_key] = owner_th_map.get(owner_key, 0.0) + max(0.0, float(rec.posted_hash_th))

    total_th = sum(owner_th_map.values())
    if not owner_th_map or total_th <= 0:
        return None

    shares_pct = [(th / total_th) * 100.0 for th in owner_th_map.values()]
    return calculate_herfindahl_index(shares_pct)


def compute_rolling_volatility_pct(
    trailing_prices: Sequence[float],
    current_price: float | None,
    *,
    min_points: int,
    max_points: int,
    periods_per_year: int = PERIODS_PER_YEAR_15M,
) -> float | None:
    """Compute annualized log-return volatility (%) from trailing prices + current price.

    `trailing_prices` must be ordered oldest -> newest.
    Returns None gracefully when fewer than `min_points` valid trailing prices exist
    or when `current_price` is missing/non-positive.
    """
    if current_price is None or current_price <= 0:
        return None

    valid_trailing = [float(p) for p in trailing_prices if p is not None and float(p) > 0]
    if len(valid_trailing) < min_points:
        return None

    window_prices = valid_trailing[-max_points:] + [float(current_price)]
    log_returns = [
        math.log(window_prices[i] / window_prices[i - 1])
        for i in range(1, len(window_prices))
        if window_prices[i] > 0 and window_prices[i - 1] > 0
    ]
    if len(log_returns) < 2:
        return None

    std_dev = float(np.std(log_returns, ddof=1))
    if math.isnan(std_dev) or math.isinf(std_dev):
        return None
    return round(std_dev * math.sqrt(periods_per_year) * 100.0, 4)


def _extract_supabase_client(repository: Any) -> Any | None:
    if repository is None:
        return None
    return getattr(repository, "client", repository)


def fetch_trailing_hashprice_rows(
    supabase_client: Any,
    *,
    chain_id: str = PRIMARY_CHAIN_ID,
    before_snapshot_ts: datetime,
    limit: int = 2880,
    page_size: int = 1000,
) -> list[dict[str, Any]]:
    """Fetch up to `limit` trailing `ahi_v2.hashprice_series` rows (< before_snapshot_ts).

    Returns rows ordered oldest -> newest. Gracefully returns [] on any query error.
    """
    _assert_xbt_blake2b(chain_id)
    if supabase_client is None:
        return []

    cutoff_iso = before_snapshot_ts.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    collected_desc: list[dict[str, Any]] = []
    offset = 0

    try:
        while len(collected_desc) < limit:
            batch_end = min(offset + page_size - 1, limit - 1)
            resp = (
                supabase_client.schema(AHI_V2_SCHEMA)
                .table("hashprice_series")
                .select("snapshot_ts,usd_th_day,sats_th_day")
                .eq("chain_id", chain_id)
                .lt("snapshot_ts", cutoff_iso)
                .order("snapshot_ts", desc=True)
                .range(offset, batch_end)
                .execute()
            )
            chunk = getattr(resp, "data", None) or []
            if not chunk:
                break
            collected_desc.extend(chunk)
            if len(chunk) < (batch_end - offset + 1):
                break
            offset += len(chunk)
    except Exception as exc:
        logger.warning(
            "ahi_v2: failed to fetch trailing hashprice_series rows (%s): %s; volatility will be NULL",
            type(exc).__name__,
            exc,
        )
        return []

    return list(reversed(collected_desc))


def build_v2_payloads(
    *,
    snapshot: SurveySnapshotRecord,
    listings: Sequence[RawListingRecord],
    telemetry: NetworkTelemetry | None = None,
    trailing_hashprice_rows: Sequence[Mapping[str, Any]] | None = None,
    pool_records: Sequence[Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Build sanitized, idempotent upsert payloads for all `ahi_v2` tables."""
    _assert_xbt_blake2b(snapshot.chain_id)

    snapshot_ts_iso = clean_scalar(snapshot.snapshot_ts)
    sats_th_day = float(snapshot.rent_p50_median)
    btc_th_day = sats_th_day / SATS_PER_BTC
    usd_th_day = (
        float(snapshot.rent_usd_th_day_p50)
        if snapshot.rent_usd_th_day_p50 is not None
        else (
            btc_th_day * float(snapshot.btc_usd)
            if snapshot.btc_usd is not None and snapshot.btc_usd > 0
            else None
        )
    )

    # Prefer usd_th_day series for realized volatility; fall back to sats_th_day if USD unavailable
    trailing_rows = list(trailing_hashprice_rows or [])
    if usd_th_day is not None and usd_th_day > 0:
        trailing_prices = [
            float(row["usd_th_day"])
            for row in trailing_rows
            if row.get("usd_th_day") is not None and float(row["usd_th_day"]) > 0
        ]
        current_vol_price: float | None = usd_th_day
    else:
        trailing_prices = [
            float(row["sats_th_day"])
            for row in trailing_rows
            if row.get("sats_th_day") is not None and float(row["sats_th_day"]) > 0
        ]
        current_vol_price = sats_th_day if sats_th_day > 0 else None

    vol_metrics = {
        col: compute_rolling_volatility_pct(
            trailing_prices,
            current_vol_price,
            min_points=min_pts,
            max_points=max_pts,
        )
        for col, (min_pts, max_pts) in VOL_WINDOWS.items()
    }

    eff_tiers = {
        col: calculate_efficiency_tier(sats_th_day, eff)
        for col, eff in EFFICIENCY_TIERS
    }

    hashprice_series = clean_scalar(
        {
            "chain_id": PRIMARY_CHAIN_ID,
            "snapshot_ts": snapshot_ts_iso,
            "usd_th_day": usd_th_day,
            "btc_th_day": btc_th_day,
            "sats_th_day": sats_th_day,
            "vol_24h_pct": vol_metrics["vol_24h_pct"],
            "vol_7d_pct": vol_metrics["vol_7d_pct"],
            "vol_30d_pct": vol_metrics["vol_30d_pct"],
            "eff_75_sats": eff_tiers["eff_75_sats"],
            "eff_80_sats": eff_tiers["eff_80_sats"],
            "eff_85_sats": eff_tiers["eff_85_sats"],
            "eff_90_sats": eff_tiers["eff_90_sats"],
        }
    )

    onchain_epochs: dict[str, Any] | None = None
    if telemetry is not None:
        block_height = int(telemetry.height)
        blocks_in_epoch = block_height % RETARGET_EPOCH_BLOCKS
        epoch_progress_pct = round((blocks_in_epoch / float(RETARGET_EPOCH_BLOCKS)) * 100.0, 2)
        avg_block_time_sec = (
            round(86_400.0 / float(telemetry.blocks_24h_observed), 2)
            if telemetry.blocks_24h_observed is not None and telemetry.blocks_24h_observed > 0
            else None
        )
        remaining_blocks = RETARGET_EPOCH_BLOCKS - blocks_in_epoch
        pace_sec = avg_block_time_sec if avg_block_time_sec is not None else TARGET_BLOCK_TIME_SEC
        est_retarget_ts = (
            telemetry.est_retarget_ts
            if telemetry.est_retarget_ts is not None
            else snapshot.snapshot_ts.astimezone(timezone.utc)
            + timedelta(seconds=remaining_blocks * pace_sec)
        )
        if telemetry.est_retarget_pct is not None:
            est_retarget_pct: float | None = round(float(telemetry.est_retarget_pct), 4)
        elif avg_block_time_sec is not None and avg_block_time_sec > 0:
            est_retarget_pct = round(((TARGET_BLOCK_TIME_SEC / avg_block_time_sec) - 1.0) * 100.0, 2)
        else:
            est_retarget_pct = None
        onchain_epochs = clean_scalar(
            {
                "chain_id": PRIMARY_CHAIN_ID,
                "snapshot_ts": snapshot_ts_iso,
                "block_height": block_height,
                "difficulty": float(telemetry.difficulty),
                "block_reward": float(telemetry.block_reward),
                "network_hashrate_ths": float(telemetry.net_hash_ths),
                "avg_block_time_sec": avg_block_time_sec,
                "epoch_progress_pct": epoch_progress_pct,
                "est_retarget_pct": est_retarget_pct,
                "est_retarget_ts": est_retarget_ts,
                "fee_share_pct": telemetry.fee_share_pct,
                "mempool_tx_count": telemetry.mempool_tx_count,
            }
        )

    market_microstructure = clean_scalar(
        {
            "chain_id": PRIMARY_CHAIN_ID,
            "snapshot_ts": snapshot_ts_iso,
            "rent_p10": snapshot.rent_p10,
            "rent_p25": snapshot.rent_p25,
            "rent_p50_available": snapshot.rent_p50_available,
            "rent_p50_rented": snapshot.rent_p50_rented,
            "rent_p75": snapshot.rent_p75,
            "rent_p90": snapshot.rent_p90,
            "bid_ask_spread_sats": compute_bid_ask_spread(
                snapshot.rent_p50_available,
                snapshot.rent_p50_rented,
            ),
            "newly_rented_th": snapshot.newly_rented_th,
            "released_th": snapshot.released_th,
            "turnover_rate_pct": snapshot.turnover_rate_pct,
            "implied_vol_usd_24h": snapshot.implied_vol_usd_24h,
            "spot_vol_usd_24h": snapshot.spot_vol_usd_24h,
            "unique_owners_count": snapshot.unique_owners_count,
            "owner_concentration_top5_pct": snapshot.owner_concentration_top5_pct,
            "hhi_score": compute_owner_hhi(listings),
        }
    )

    pool_telemetry: list[dict[str, Any]] = []
    for raw_pool in pool_records or []:
        pool_name = str(raw_pool.get("pool_name") or "").strip()
        if not pool_name:
            continue
        pool_telemetry.append(
            clean_scalar(
                {
                    "chain_id": PRIMARY_CHAIN_ID,
                    "snapshot_ts": snapshot_ts_iso,
                    "pool_name": pool_name,
                    "share_hashrate_pct": raw_pool.get("share_hashrate_pct"),
                    "blocks_found_24h": raw_pool.get("blocks_found_24h"),
                    "avg_fee_per_block": raw_pool.get("avg_fee_per_block"),
                    "pool_delivered_eff_pct": raw_pool.get("pool_delivered_eff_pct"),
                    "payout_method": raw_pool.get("payout_method"),
                }
            )
        )

    return {
        "hashprice_series": hashprice_series,
        "onchain_epochs": onchain_epochs,
        "market_microstructure": market_microstructure,
        "pool_telemetry": pool_telemetry,
    }


def write_snapshot(
    *,
    repository: Any | None,
    snapshot: SurveySnapshotRecord,
    listings: Sequence[RawListingRecord],
    telemetry: NetworkTelemetry | None = None,
    pool_records: Sequence[Mapping[str, Any]] | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Compute and idempotently upsert one `ahi_v2` data-lake snapshot.

    In `dry_run=True` mode (or when `repository` is None), returns the preview
    payloads without executing any Supabase reads or writes.
    """
    client = None if dry_run else _extract_supabase_client(repository)
    trailing_rows = (
        fetch_trailing_hashprice_rows(
            client,
            chain_id=snapshot.chain_id,
            before_snapshot_ts=snapshot.snapshot_ts,
        )
        if client is not None
        else []
    )

    payloads = build_v2_payloads(
        snapshot=snapshot,
        listings=listings,
        telemetry=telemetry,
        trailing_hashprice_rows=trailing_rows,
        pool_records=pool_records,
    )

    if dry_run or client is None:
        return payloads

    client.schema(AHI_V2_SCHEMA).table("hashprice_series").upsert(
        payloads["hashprice_series"],
        on_conflict="chain_id,snapshot_ts",
    ).execute()

    if payloads["onchain_epochs"] is not None:
        client.schema(AHI_V2_SCHEMA).table("onchain_epochs").upsert(
            payloads["onchain_epochs"],
            on_conflict="chain_id,snapshot_ts",
        ).execute()

    client.schema(AHI_V2_SCHEMA).table("market_microstructure").upsert(
        payloads["market_microstructure"],
        on_conflict="chain_id,snapshot_ts",
    ).execute()

    if payloads["pool_telemetry"]:
        client.schema(AHI_V2_SCHEMA).table("pool_telemetry").upsert(
            payloads["pool_telemetry"],
            on_conflict="chain_id,snapshot_ts,pool_name",
        ).execute()

    logger.info(
        "Upserted ahi_v2 snapshot for %s at %s (sats=%s, spread=%s, hhi=%s)",
        snapshot.chain_id,
        payloads["hashprice_series"]["snapshot_ts"],
        payloads["hashprice_series"]["sats_th_day"],
        payloads["market_microstructure"]["bid_ask_spread_sats"],
        payloads["market_microstructure"]["hhi_score"],
    )
    return payloads
