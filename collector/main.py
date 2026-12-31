"""CLI entrypoint for the standalone 15-minute Arc Hash Index Survey Collector (xbt_blake2b only)."""

from __future__ import annotations

import argparse
import json
import logging
import sys
from datetime import datetime, timezone
from typing import Any, Sequence

import httpx

from collector import v2_lake
from collector.analytics import compute_survey_snapshot
from collector.config import PRIMARY_CHAIN_ID, XBT_BLAKE2B_SILO, Settings, load_settings
from collector.db import SupabaseRepository
from collector.http_client import create_http_client
from collector.models import RawListingRecord, clean_scalar
from collector.normalize import apply_outlier_filters
from collector.payments import sync_treasury_payments
from collector.revenue_store import RevenueObservationStore
from collector.sources.hashprice import fetch_hashprice_observation
from collector.sources.mrr import fetch_mrr_listings
from collector.sources.nicehash import fetch_nicehash_buy_info, fetch_nicehash_listings
from collector.sources.pyblock import fetch_pyblock_spot
from collector.sources.tidehash import fetch_tidehash_listings
from collector.sources.xbt_live import fetch_xbt_live_telemetry

logger = logging.getLogger("collector")


def floor_to_15m_utc(dt: datetime) -> datetime:
    """Floor a datetime to the nearest 15-minute UTC boundary for idempotency."""
    utc_dt = dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    floored_minute = (utc_dt.minute // 15) * 15
    return utc_dt.replace(minute=floored_minute, second=0, microsecond=0)


def parse_snapshot_ts(raw: str | None) -> datetime:
    """Parse optional ISO-8601 override or return current UTC floored to 15m."""
    if not raw:
        return floor_to_15m_utc(datetime.now(timezone.utc))
    normalized = raw.strip().replace("Z", "+00:00")
    dt = datetime.fromisoformat(normalized)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return floor_to_15m_utc(dt)


def run_collection(
    *,
    settings: Settings,
    snapshot_ts: datetime,
    dry_run: bool = False,
    rollup_daily: bool = True,
    enable_kilombino_fallback: bool | None = None,
    http_client: httpx.Client | None = None,
    repository: SupabaseRepository | None = None,
) -> dict[str, Any]:
    """Execute one 15-minute collection cycle strictly for chain_id='xbt_blake2b'."""
    owns_client = http_client is None
    client = http_client or create_http_client(timeout_seconds=settings.http_timeout_seconds)
    use_fallback = (
        settings.enable_kilombino_fallback
        if enable_kilombino_fallback is None
        else enable_kilombino_fallback
    )

    repo = repository
    if not dry_run and repo is None:
        repo = SupabaseRepository.from_env(
            url=settings.supabase_url,
            service_role_key=settings.supabase_service_role_key,
        )

    silo = XBT_BLAKE2B_SILO
    sources_status: dict[str, Any] = {
        "mrr": {"ok": False},
        "nicehash": {"ok": False},
        "nicehash_buy_info": {"ok": False},
        "tidehash": {"ok": False},
        "pyblock": {"ok": False},
        "xbt_live": {"ok": False, "active_source": None},
    }

    try:
        # 1. Fetch PyBLØCK spot data (btc_usd = XBT/BLAKE2b, spm_usd = BTC ref)
        spot_data = None
        try:
            spot_data = fetch_pyblock_spot(client, max_retries=settings.http_max_retries)
            sources_status["pyblock"] = {
                "ok": spot_data is not None,
                "data": spot_data.to_dict() if spot_data else None,
            }
        except Exception as exc:
            logger.warning("PyBLØCK unexpected error (%s): %s", type(exc).__name__, exc)
            sources_status["pyblock"] = {"ok": False, "error": str(exc)}

        # 2. Fetch xbt.live BLAKE2b telemetry (with optional mempool.kilombino.com fallback)
        xbt_telemetry = None
        try:
            xbt_telemetry = fetch_xbt_live_telemetry(
                client,
                max_retries=settings.http_max_retries,
                enable_fallback=use_fallback,
            )
            sources_status["xbt_live"] = {
                "ok": xbt_telemetry is not None,
                "active_source": xbt_telemetry.source if xbt_telemetry else None,
                "data": xbt_telemetry.to_dict() if xbt_telemetry else None,
            }
        except Exception as exc:
            logger.warning("Telemetry unexpected error (%s): %s", type(exc).__name__, exc)
            sources_status["xbt_live"] = {"ok": False, "active_source": None, "error": str(exc)}

        # 3. Fetch NiceHash buy/info unit metadata
        nh_buy_info: dict[str, str] = {}
        try:
            nh_buy_info = fetch_nicehash_buy_info(client, max_retries=settings.http_max_retries)
            sources_status["nicehash_buy_info"] = {"ok": True, "algos": len(nh_buy_info)}
        except Exception as exc:
            logger.warning(
                "NiceHash buy/info failed (%s): %s; using fallback unit map",
                type(exc).__name__,
                exc,
            )
            sources_status["nicehash_buy_info"] = {"ok": False, "error": str(exc)}

        # 4. Collect strictly blake2b listings from MRR and BLAKE2B_SIA orders from NiceHash
        raw_listings: list[RawListingRecord] = []

        try:
            mrr_rows = fetch_mrr_listings(
                client,
                silo,
                snapshot_ts,
                tenant_id=settings.tenant_id,
                api_key=settings.mrr_api_key,
                api_secret=settings.mrr_api_secret,
                max_retries=settings.http_max_retries,
                max_pages=settings.mrr_max_pages,
            )
            raw_listings.extend(mrr_rows)
            sources_status["mrr"] = {"ok": True, "count": len(mrr_rows)}
        except Exception as exc:
            logger.warning("MRR [xbt_blake2b] failed (%s): %s; skipping source", type(exc).__name__, exc)
            sources_status["mrr"] = {"ok": False, "error": str(exc)}

        try:
            nh_rows = fetch_nicehash_listings(
                client,
                silo,
                snapshot_ts,
                buy_info=nh_buy_info,
                tenant_id=settings.tenant_id,
                max_retries=settings.http_max_retries,
            )
            raw_listings.extend(nh_rows)
            sources_status["nicehash"] = {"ok": True, "count": len(nh_rows)}
        except Exception as exc:
            logger.warning(
                "NiceHash [xbt_blake2b] failed (%s): %s; skipping source",
                type(exc).__name__,
                exc,
            )
            sources_status["nicehash"] = {"ok": False, "error": str(exc)}

        if settings.enable_tidehash:
            try:
                th_rows, th_telemetry, th_status = fetch_tidehash_listings(
                    client,
                    silo,
                    snapshot_ts,
                    tenant_id=settings.tenant_id,
                    verified_btc_usd=spot_data.btc_usd if spot_data else None,
                    verified_xbt_usd=spot_data.xbt_usd if spot_data else None,
                    max_retries=settings.http_max_retries,
                    partner_api_key=settings.tidehash_partner_api_key,
                )
                raw_listings.extend(th_rows)
                sources_status["tidehash"] = {
                    "ok": bool(th_status.get("ok")),
                    "count": len(th_rows),
                    "telemetry": th_telemetry.to_dict() if th_telemetry else None,
                }
            except Exception as exc:
                logger.warning(
                    "TideHash [xbt_blake2b] failed (%s): %s; skipping source",
                    type(exc).__name__,
                    exc,
                )
                sources_status["tidehash"] = {"ok": False, "error": str(exc)}

        # 5. Outlier filtering & Section 4 + v2.0 metric aggregation
        filtered_listings = apply_outlier_filters(raw_listings, silo)
        valid_count = sum(1 for r in filtered_listings if not r.is_outlier_filtered)
        outlier_count = len(filtered_listings) - valid_count

        previous_listings = None
        if not dry_run and repo is not None and hasattr(repo, "fetch_previous_raw_listings"):
            try:
                previous_listings = repo.fetch_previous_raw_listings(PRIMARY_CHAIN_ID, snapshot_ts)
            except Exception as exc:
                logger.warning(
                    "Failed to fetch previous raw_listings for t vs t-1 diff (%s): %s; leaving flow metrics null",
                    type(exc).__name__,
                    exc,
                )

        snapshot = compute_survey_snapshot(
            chain_id=PRIMARY_CHAIN_ID,
            snapshot_ts=snapshot_ts,
            listings=filtered_listings,
            silo=silo,
            tenant_id=settings.tenant_id,
            telemetry=xbt_telemetry,
            spot_data=spot_data,
            previous_listings=previous_listings,
            include_tidehash_in_cap_weighted=settings.include_tidehash_in_cap_weighted,
        )

        if snapshot is None:
            logger.warning(
                "xbt_blake2b: zero valid listings after filtering; skipping DB write to preserve last valid snapshot"
            )
            result: dict[str, Any] = {
                "chain_id": PRIMARY_CHAIN_ID,
                "snapshot_ts": clean_scalar(snapshot_ts),
                "dry_run": dry_run,
                "sources_status": sources_status,
                "raw_listings_count": len(filtered_listings),
                "valid_listings_count": 0,
                "filtered_listings_count": outlier_count,
                "snapshot": None,
                "snapshot_btc_th_day": None,
                "raw_listings_sample": [r.to_db_dict() for r in filtered_listings[:3]],
                "skipped_write": True,
            }
            return clean_scalar(result)

        # 6. Dedicated Hashprice pooling layer (prioritized provider chain + explicit fallback)
        hashprice_obs = fetch_hashprice_observation(
            feed_url=settings.hashprice_feed_url,
            api_key=settings.hashprice_api_key,
            btc_usd=snapshot.btc_usd,
            network_yield_native=snapshot.network_yield_native,
            telemetry=xbt_telemetry,
            rent_p50_rented=snapshot.rent_p50_rented,
            max_stale_seconds=settings.hashprice_max_stale_seconds,
            timeout_seconds=settings.http_timeout_seconds,
            max_retries=settings.http_max_retries,
        )
        snapshot.hashprice_sats_th_day = hashprice_obs.sats_per_th_day
        snapshot.hashprice_usd_th_day = hashprice_obs.usd_per_th_day
        snapshot.hashprice_source = hashprice_obs.source
        snapshot.hashprice_source_type = hashprice_obs.source_type
        snapshot.hashprice_methodology_tag = hashprice_obs.methodology_tag
        snapshot.hashprice_status = hashprice_obs.status
        snapshot.hashprice_is_stale = hashprice_obs.is_stale
        snapshot.hashprice_observed_at = hashprice_obs.observed_at
        sources_status["hashprice"] = {
            "ok": not hashprice_obs.is_stale,
            "source": hashprice_obs.source,
            "source_type": hashprice_obs.source_type,
            "status": hashprice_obs.status,
            "is_stale": hashprice_obs.is_stale,
            "data": hashprice_obs.to_dict(),
        }

        daily_rollups: list[dict[str, Any]] = []
        if not dry_run:
            try:
                rev_store = RevenueObservationStore(settings.revenue_sqlite_path)
                rev_store.record_hashprice(hashprice_obs, chain_id=PRIMARY_CHAIN_ID)
                if snapshot.network_yield_native is not None:
                    yield_usd = (
                        (snapshot.network_yield_native / silo.btc_to_native_multiplier) * snapshot.btc_usd
                        if snapshot.btc_usd is not None and snapshot.btc_usd > 0
                        else None
                    )
                    rev_store.record_observation(
                        chain_id=PRIMARY_CHAIN_ID,
                        source=xbt_telemetry.source if xbt_telemetry else "network_telemetry",
                        metric_type="network_yield_gross",
                        value_sats_per_th_day=snapshot.network_yield_native,
                        value_usd_per_th_day=yield_usd,
                        fetched_at=hashprice_obs.fetched_at,
                        observed_at=snapshot_ts,
                        status="live" if xbt_telemetry is not None else "fallback",
                        source_type="theoretical_baseline",
                        methodology_tag="100pct_uptime_0pct_fee",
                        is_stale=xbt_telemetry is None,
                    )
            except Exception as exc:
                logger.warning("SQLite WAL revenue store write failed (%s): %s", type(exc).__name__, exc)

        if not dry_run and repo is not None:
            repo.upsert_raw_listings(filtered_listings)
            repo.upsert_survey_snapshot(snapshot)
            if rollup_daily:
                tickers = repo.rollup_daily_tickers(
                    chain_ids=(PRIMARY_CHAIN_ID,),
                    ticker_date=snapshot_ts.date(),
                    tenant_id=settings.tenant_id,
                )
                daily_rollups = [t.to_db_dict() for t in tickers]

        ahi_v2_payload: dict[str, Any] | None = None
        try:
            ahi_v2_payload = v2_lake.write_snapshot(
                repository=repo,
                snapshot=snapshot,
                listings=filtered_listings,
                telemetry=xbt_telemetry,
                dry_run=dry_run,
            )
        except Exception as exc:
            logger.warning(
                "ahi_v2 data lake write failed (%s): %s; continuing without blocking v1 harvest",
                type(exc).__name__,
                exc,
            )
            ahi_v2_payload = {"ok": False, "error": str(exc)}

        payment_watcher: dict[str, Any] = {"enabled": False}
        try:
            payment_watcher = sync_treasury_payments(
                client,
                treasury_address=settings.pro_payment_xbt_address,
                explorer_api_base=settings.xbt_explorer_api_base,
                repository=repo,
                tenant_id=settings.tenant_id,
                dry_run=dry_run,
                max_retries=settings.http_max_retries,
            )
        except Exception as exc:
            logger.warning("Payment watcher failed (%s): %s; continuing", type(exc).__name__, exc)
            payment_watcher = {"enabled": True, "ok": False, "error": str(exc)}

        result = {
            "chain_id": PRIMARY_CHAIN_ID,
            "snapshot_ts": clean_scalar(snapshot_ts),
            "dry_run": dry_run,
            "sources_status": sources_status,
            "raw_listings_count": len(filtered_listings),
            "valid_listings_count": valid_count,
            "filtered_listings_count": outlier_count,
            "snapshot": snapshot.to_db_dict(),
            "snapshot_btc_th_day": snapshot.to_btc_th_day_dict(),
            "csv_row": snapshot.to_csv_row_dict(),
            "ahi_v2": ahi_v2_payload,
            "raw_listings_sample": [r.to_db_dict() for r in filtered_listings[:3]],
            "payment_watcher": payment_watcher,
            "skipped_write": False,
        }
        if not dry_run:
            result["daily_rollups"] = daily_rollups
        return clean_scalar(result)
    finally:
        if owns_client:
            client.close()


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Arc Hash Index 15-minute market survey collector (strictly xbt_blake2b)"
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Fetch, normalize, and print JSON output without pushing to Supabase",
    )
    parser.add_argument(
        "--snapshot-ts",
        type=str,
        default=None,
        help="Optional ISO-8601 UTC timestamp override (floored to 15m boundary)",
    )
    parser.add_argument(
        "--no-daily-rollup",
        action="store_true",
        help="Skip rolling up public.daily_tickers after snapshot upserts",
    )
    parser.add_argument(
        "--no-kilombino-fallback",
        action="store_true",
        help="Disable fallback to mempool.kilombino.com when xbt.live fails",
    )
    parser.add_argument(
        "--log-level",
        type=str,
        default=None,
        help="Logging level override (DEBUG, INFO, WARNING, ERROR)",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)
    settings = load_settings()

    level_name = (args.log_level or settings.log_level or "INFO").upper()
    logging.basicConfig(
        level=getattr(logging, level_name, logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        stream=sys.stderr,  # Keep stdout strictly clean for --dry-run JSON
    )

    snapshot_ts = parse_snapshot_ts(args.snapshot_ts)
    enable_fallback = False if args.no_kilombino_fallback else settings.enable_kilombino_fallback

    summary = run_collection(
        settings=settings,
        snapshot_ts=snapshot_ts,
        dry_run=args.dry_run,
        rollup_daily=not args.no_daily_rollup,
        enable_kilombino_fallback=enable_fallback,
    )

    if args.dry_run:
        print(json.dumps(summary, indent=2, allow_nan=False))
    else:
        logger.info(
            "Collection complete for %s (%s): valid_rigs=%d skipped_write=%s",
            summary["chain_id"],
            summary["snapshot_ts"],
            summary["valid_listings_count"],
            summary["skipped_write"],
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
