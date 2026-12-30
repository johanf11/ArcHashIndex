"""SQLite (WAL mode) revenue observation store for Hashprice & Network Yield provenance."""

from __future__ import annotations

import os
import sqlite3
from datetime import datetime, timezone
from typing import Any

from collector.config import PRIMARY_CHAIN_ID
from collector.models import HashpriceObservation

VALID_METRIC_TYPES = ("hashprice_market", "network_yield_gross")
VALID_STATUSES = ("live", "delayed", "fallback")


def _iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


class RevenueObservationStore:
    """Local SQLite WAL-mode persistence for revenue observations with provenance."""

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        parent = os.path.dirname(os.path.abspath(db_path))
        if parent:
            os.makedirs(parent, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS revenue_observations (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    chain_id TEXT NOT NULL,
                    source TEXT NOT NULL,
                    metric_type TEXT NOT NULL CHECK (metric_type IN ('hashprice_market', 'network_yield_gross')),
                    value_sats_per_th_day REAL,
                    value_usd_per_th_day REAL,
                    fetched_at TEXT NOT NULL,
                    observed_at TEXT NOT NULL,
                    status TEXT NOT NULL CHECK (status IN ('live', 'delayed', 'fallback')),
                    source_type TEXT,
                    methodology_tag TEXT,
                    is_stale INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(chain_id, metric_type, source, observed_at)
                );
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_revenue_obs_chain_metric_time
                ON revenue_observations (chain_id, metric_type, observed_at DESC);
                """
            )

    def record_observation(
        self,
        *,
        chain_id: str = PRIMARY_CHAIN_ID,
        source: str,
        metric_type: str,
        value_sats_per_th_day: float | None,
        value_usd_per_th_day: float | None,
        fetched_at: datetime,
        observed_at: datetime,
        status: str,
        source_type: str | None = None,
        methodology_tag: str | None = None,
        is_stale: bool = False,
    ) -> None:
        if metric_type not in VALID_METRIC_TYPES:
            raise ValueError(f"Invalid metric_type: {metric_type}")
        if status not in VALID_STATUSES:
            raise ValueError(f"Invalid status: {status}")

        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO revenue_observations (
                    chain_id, source, metric_type,
                    value_sats_per_th_day, value_usd_per_th_day,
                    fetched_at, observed_at, status,
                    source_type, methodology_tag, is_stale
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(chain_id, metric_type, source, observed_at) DO UPDATE SET
                    value_sats_per_th_day = excluded.value_sats_per_th_day,
                    value_usd_per_th_day = excluded.value_usd_per_th_day,
                    fetched_at = excluded.fetched_at,
                    status = excluded.status,
                    source_type = excluded.source_type,
                    methodology_tag = excluded.methodology_tag,
                    is_stale = excluded.is_stale;
                """,
                (
                    chain_id,
                    source,
                    metric_type,
                    value_sats_per_th_day,
                    value_usd_per_th_day,
                    _iso_utc(fetched_at),
                    _iso_utc(observed_at),
                    status,
                    source_type,
                    methodology_tag,
                    1 if is_stale else 0,
                ),
            )

    def record_hashprice(
        self,
        observation: HashpriceObservation,
        *,
        chain_id: str = PRIMARY_CHAIN_ID,
    ) -> None:
        self.record_observation(
            chain_id=chain_id,
            source=observation.source,
            metric_type="hashprice_market",
            value_sats_per_th_day=observation.sats_per_th_day,
            value_usd_per_th_day=observation.usd_per_th_day,
            fetched_at=observation.fetched_at,
            observed_at=observation.observed_at,
            status=observation.status,
            source_type=observation.source_type,
            methodology_tag=observation.methodology_tag,
            is_stale=observation.is_stale,
        )

    def get_latest_observation(
        self,
        metric_type: str,
        *,
        chain_id: str = PRIMARY_CHAIN_ID,
    ) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT chain_id, source, metric_type, value_sats_per_th_day,
                       value_usd_per_th_day, fetched_at, observed_at, status,
                       source_type, methodology_tag, is_stale
                FROM revenue_observations
                WHERE chain_id = ? AND metric_type = ?
                ORDER BY observed_at DESC, id DESC
                LIMIT 1;
                """,
                (chain_id, metric_type),
            ).fetchone()
            return dict(row) if row is not None else None
