"""Supabase Postgres persistence layer using supabase-py (service_role)."""

from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any, Sequence

from supabase import Client, create_client

from collector.analytics import compute_daily_ticker_record
from collector.config import CHAIN_SILOS, DEFAULT_TENANT_ID, PRIMARY_CHAIN_ID
from collector.models import DailyTickerRecord, RawListingRecord, SurveySnapshotRecord

logger = logging.getLogger(__name__)


class SupabaseRepository:
    """Idempotent upsert repository matching supabase/migrations/001_arc_hash_index.sql."""

    def __init__(self, url: str, service_role_key: str, client: Client | None = None) -> None:
        if not url or not service_role_key:
            raise ValueError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for DB writes")
        self.client: Client = client if client is not None else create_client(url, service_role_key)

    @classmethod
    def from_env(cls, url: str | None, service_role_key: str | None) -> "SupabaseRepository":
        if not url or not service_role_key:
            raise ValueError(
                "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment/.env "
                "(pass --dry-run to inspect output without pushing to Supabase)."
            )
        return cls(url=url, service_role_key=service_role_key)

    def upsert_raw_listings(
        self,
        records: Sequence[RawListingRecord],
        batch_size: int = 500,
    ) -> int:
        """Chunked idempotent upsert into public.raw_listings."""
        if not records:
            return 0

        # Defensive deduplication against (chain_id, snapshot_ts, source, rig_id)
        deduped: dict[tuple[str, str, str, str], dict[str, Any]] = {}
        for rec in records:
            row = rec.to_db_dict()
            key = (row["chain_id"], row["snapshot_ts"], row["source"], row["rig_id"])
            deduped[key] = row

        rows = list(deduped.values())
        for start in range(0, len(rows), batch_size):
            chunk = rows[start : start + batch_size]
            self.client.table("raw_listings").upsert(
                chunk,
                on_conflict="chain_id,snapshot_ts,source,rig_id",
            ).execute()

        logger.info("Upserted %d rows into public.raw_listings", len(rows))
        return len(rows)

    def fetch_previous_raw_listings(
        self,
        chain_id: str,
        before_snapshot_ts: datetime,
        page_size: int = 1000,
    ) -> list[dict[str, Any]] | None:
        """Fetch valid raw_listings from the most recent prior snapshot (< before_snapshot_ts)."""
        cutoff_iso = before_snapshot_ts.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
        snap_resp = (
            self.client.table("survey_snapshots")
            .select("snapshot_ts")
            .eq("chain_id", chain_id)
            .lt("snapshot_ts", cutoff_iso)
            .order("snapshot_ts", desc=True)
            .limit(1)
            .execute()
        )
        snap_rows = getattr(snap_resp, "data", None) or []
        if not snap_rows:
            return None

        prev_ts = snap_rows[0].get("snapshot_ts")
        if not prev_ts:
            return None

        rows: list[dict[str, Any]] = []
        offset = 0
        while True:
            resp = (
                self.client.table("raw_listings")
                .select("source,rig_id,status,posted_hash_th")
                .eq("chain_id", chain_id)
                .eq("snapshot_ts", prev_ts)
                .eq("is_outlier_filtered", False)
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

        logger.info(
            "Loaded %d previous raw_listings for %s from %s for t vs t-1 diff",
            len(rows),
            chain_id,
            prev_ts,
        )
        return rows if rows else None

    def upsert_survey_snapshot(self, record: SurveySnapshotRecord) -> dict[str, Any]:
        """Idempotent upsert into public.survey_snapshots (ON CONFLICT chain_id, snapshot_ts)."""
        payload = record.to_db_dict()
        response = (
            self.client.table("survey_snapshots")
            .upsert(payload, on_conflict="chain_id,snapshot_ts")
            .execute()
        )
        logger.info(
            "Upserted survey_snapshot for %s at %s (p50=%s, active_rigs=%d)",
            record.chain_id,
            payload["snapshot_ts"],
            payload["rent_p50_median"],
            record.active_rigs_count,
        )
        return response.data[0] if getattr(response, "data", None) else payload

    def rollup_daily_tickers(
        self,
        chain_ids: Sequence[str] = (PRIMARY_CHAIN_ID,),
        ticker_date: date | None = None,
        tenant_id: str = DEFAULT_TENANT_ID,
    ) -> list[DailyTickerRecord]:
        """Aggregate UTC day survey_snapshots into public.daily_tickers."""
        target_date = ticker_date or datetime.now(timezone.utc).date()
        day_start = datetime(
            target_date.year, target_date.month, target_date.day, tzinfo=timezone.utc
        )
        day_end = day_start + timedelta(days=1)
        lookback_start = target_date - timedelta(days=30)
        lookback_end = target_date - timedelta(days=1)

        results: list[DailyTickerRecord] = []

        for chain_id in chain_ids:
            snap_resp = (
                self.client.table("survey_snapshots")
                .select(
                    "snapshot_ts,native_unit,rent_p25,rent_p50_median,rent_p75,"
                    "utilization_pct,avg_delivery_eff_pct,network_yield_native"
                )
                .eq("chain_id", chain_id)
                .gte("snapshot_ts", day_start.isoformat().replace("+00:00", "Z"))
                .lt("snapshot_ts", day_end.isoformat().replace("+00:00", "Z"))
                .order("snapshot_ts", desc=False)
                .execute()
            )
            day_snapshots = getattr(snap_resp, "data", None) or []
            if not day_snapshots:
                logger.info("Daily rollup [%s/%s]: no snapshots found; skipping", chain_id, target_date)
                continue

            prior_resp = (
                self.client.table("daily_tickers")
                .select("ticker_date,p50_close")
                .eq("chain_id", chain_id)
                .gte("ticker_date", lookback_start.isoformat())
                .lte("ticker_date", lookback_end.isoformat())
                .order("ticker_date", desc=False)
                .execute()
            )
            prior_rows = getattr(prior_resp, "data", None) or []

            silo = CHAIN_SILOS.get(chain_id)
            native_unit = silo.native_unit if silo else ""
            ticker = compute_daily_ticker_record(
                chain_id=chain_id,
                ticker_date=target_date,
                day_snapshots=day_snapshots,
                prior_tickers_30d=prior_rows,
                tenant_id=tenant_id,
                native_unit=native_unit,
            )
            if ticker is None:
                continue

            self.client.table("daily_tickers").upsert(
                ticker.to_db_dict(),
                on_conflict="chain_id,ticker_date",
            ).execute()
            logger.info(
                "Upserted daily_ticker [%s/%s]: p50_close=%s band=%s",
                chain_id,
                target_date,
                ticker.p50_close,
                ticker.ref_band_label,
            )
            results.append(ticker)

        return results

    def grant_pro_subscription_if_new(
        self,
        *,
        xbt_address: str,
        payment_txid: str,
        duration_days: int,
        tenant_id: str = DEFAULT_TENANT_ID,
    ) -> bool:
        """Idempotently whitelist an XBT wallet address for `duration_days` keyed by unique `payment_txid`."""
        existing_tx = (
            self.client.table("pro_subscriptions")
            .select("id")
            .eq("payment_txid", payment_txid)
            .limit(1)
            .execute()
        )
        if getattr(existing_tx, "data", None):
            return False

        # Stack onto any currently active pass for the same wallet
        now_utc = datetime.now(timezone.utc)
        base_dt = now_utc
        existing_wallet = (
            self.client.table("pro_subscriptions")
            .select("expires_at,is_active")
            .eq("xbt_address", xbt_address)
            .in_("chain_id", [PRIMARY_CHAIN_ID, "all"])
            .order("expires_at", desc=True)
            .limit(3)
            .execute()
        )
        for row in getattr(existing_wallet, "data", None) or []:
            if not row.get("is_active"):
                continue
            raw_exp = row.get("expires_at")
            if isinstance(raw_exp, str):
                try:
                    exp_dt = datetime.fromisoformat(raw_exp.replace("Z", "+00:00"))
                    if exp_dt.tzinfo is None:
                        exp_dt = exp_dt.replace(tzinfo=timezone.utc)
                    if exp_dt > base_dt:
                        base_dt = exp_dt
                except ValueError:
                    pass

        expires_at = (base_dt + timedelta(days=duration_days)).isoformat().replace("+00:00", "Z")
        self.client.table("pro_subscriptions").insert(
            {
                "tenant_id": tenant_id,
                "chain_id": PRIMARY_CHAIN_ID,
                "xbt_address": xbt_address,
                "tier": "pro",
                "expires_at": expires_at,
                "payment_txid": payment_txid,
                "is_active": True,
            }
        ).execute()
        logger.info(
            "Whitelisted Pro pass for %s (%dd, expires_at=%s, txid=%s)",
            xbt_address,
            duration_days,
            expires_at,
            payment_txid,
        )
        return True
