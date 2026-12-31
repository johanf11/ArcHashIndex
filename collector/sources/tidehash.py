"""TideHash Blake2b (XBT) order-book collector and defensive normalizer.

TideHash publishes read-only JSON endpoints (requiring a standard User-Agent header):
- GET /api/pricing    -> base USD/TH/day ask, btc_usd, xbt_usd_rate, payment_method_fee_pct
- GET /api/orderbook  -> base_price_usd_th_day, available_ths, capacity_ths, bids[]
- GET /api/stats      -> capacity_ths, allocated_ths, available_ths, accepted/rejected shares
- GET /api/network    -> block_height, difficulty, network_hashrate_ths (tertiary fallback)

Guardrails:
- Tiingo spot convention: `btc_usd` is strictly USD per BTC (~48000), `xbt_usd` is USD per XBT (~148-178).
- Only `state == "running"` bids are ingested as `status="rented"`, reconciled against `capacity_ths`.
- At most one synthetic `status="available"` row (`rig_id="tidehash-base-avail"`) is emitted when
  `available_ths > 0`. When `available_ths == 0.0`, no synthetic available row is emitted.
- Book-level `/api/stats` (accepted/rejected shares, fleet utilization) are kept in
  `TideHashBookTelemetry`, never copied onto individual bid rows as per-rig `stale_reject_pct`.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import logging
from typing import Any

import httpx

from collector.config import (
    DEFAULT_BLOCKS_PER_DAY,
    SATS_PER_BTC,
    TIDEHASH_API_BASE,
    TIDEHASH_ORDER_URL,
    TIDEHASH_PARTNER_API_BASE,
    USER_AGENT,
    ChainSiloConfig,
)
from collector.http_client import get_json_with_retry
from collector.models import ExchangeSpotData, NetworkTelemetry, RawListingRecord
from collector.sources.xbt_live import derive_block_reward_from_height

logger = logging.getLogger(__name__)


def _safe_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if num == num else None


def _safe_int(value: Any) -> int | None:
    f = _safe_float(value)
    if f is None or f < 0:
        return None
    return int(f)


def _is_valid_btc_usd(val: float | None) -> bool:
    """Tiingo sanity check: BTC/USD must be > $1,000 so XBT/USD (~$150) cannot leak in."""
    return val is not None and val > 1000.0


def _is_valid_xbt_usd(val: float | None, btc_usd: float | None) -> bool:
    """Tiingo sanity check: XBT/USD must be > 0 and strictly < BTC/USD."""
    if val is None or val <= 0:
        return False
    if btc_usd is not None and val >= btc_usd:
        return False
    return True


@dataclass(frozen=True)
class TideHashBookTelemetry:
    """Book-level stats from TideHash /api/stats + /api/orderbook (kept separate from per-bid rows)."""

    source: str
    capacity_ths: float
    allocated_ths: float
    available_ths: float
    base_price_usd_th_day: float | None
    connected_miners: int | None
    accepted_shares: int | None
    rejected_shares: int | None
    stale_reject_pct: float | None
    fleet_utilization_pct: float | None
    running_bids_count: int
    queued_bids_excluded: int
    btc_usd_ref: float | None
    xbt_usd_ref: float | None
    last_cleared_usd_th_day: float | None = None
    last_cleared_sats_th_day: float | None = None
    last_cleared_ts: str | None = None
    last_cleared_state: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "source": self.source,
            "capacity_ths": round(self.capacity_ths, 4),
            "allocated_ths": round(self.allocated_ths, 4),
            "available_ths": round(self.available_ths, 4),
            "base_price_usd_th_day": self.base_price_usd_th_day,
            "connected_miners": self.connected_miners,
            "accepted_shares": self.accepted_shares,
            "rejected_shares": self.rejected_shares,
            "stale_reject_pct": self.stale_reject_pct,
            "fleet_utilization_pct": self.fleet_utilization_pct,
            "running_bids_count": self.running_bids_count,
            "queued_bids_excluded": self.queued_bids_excluded,
            "btc_usd_ref": self.btc_usd_ref,
            "xbt_usd_ref": self.xbt_usd_ref,
            "last_cleared_usd_th_day": self.last_cleared_usd_th_day,
            "last_cleared_sats_th_day": self.last_cleared_sats_th_day,
            "last_cleared_ts": self.last_cleared_ts,
            "last_cleared_state": self.last_cleared_state,
        }


def parse_tidehash_tertiary_spot(pricing_payload: dict[str, Any] | None) -> ExchangeSpotData | None:
    """Build a labeled tertiary fallback ExchangeSpotData from TideHash /api/pricing."""
    if not isinstance(pricing_payload, dict):
        return None
    btc_usd = _safe_float(pricing_payload.get("btc_usd"))
    xbt_usd = _safe_float(pricing_payload.get("xbt_usd_rate") or pricing_payload.get("xbt_usd"))

    if not _is_valid_btc_usd(btc_usd) or not _is_valid_xbt_usd(xbt_usd, btc_usd):
        return None

    xbt_per_btc = xbt_usd / btc_usd  # type: ignore[operator]
    return ExchangeSpotData(
        source="tidehash_tertiary_fallback",
        ts=None,
        xbt_usd=round(xbt_usd, 4),  # type: ignore[arg-type]
        btc_usd=round(btc_usd, 2),  # type: ignore[arg-type]
        xbt_per_btc=round(xbt_per_btc, 8),
        stale=False,
    )


def parse_tidehash_tertiary_network(
    network_payload: dict[str, Any] | None,
    *,
    chain_id: str,
) -> NetworkTelemetry | None:
    """Build a labeled tertiary fallback NetworkTelemetry from TideHash /api/network."""
    if not isinstance(network_payload, dict):
        return None
    height = _safe_int(network_payload.get("block_height") or network_payload.get("height"))
    difficulty = _safe_float(network_payload.get("difficulty"))
    net_hash_ths = _safe_float(
        network_payload.get("network_hashrate_ths") or network_payload.get("net_hash_ths")
    )
    if height is None or height <= 0 or difficulty is None or difficulty <= 0:
        return None
    net_ths = net_hash_ths if net_hash_ths is not None and net_hash_ths > 0 else 0.0
    return NetworkTelemetry(
        source="tidehash_tertiary_fallback",
        chain_id=chain_id,
        height=height,
        block_reward=derive_block_reward_from_height(height),
        net_hash_hs=net_ths * 1e12,
        net_hash_ths=net_ths,
        difficulty=difficulty,
        blocks_per_day=DEFAULT_BLOCKS_PER_DAY,
    )


def normalize_tidehash_orderbook(
    *,
    pricing_payload: dict[str, Any] | None,
    orderbook_payload: dict[str, Any] | None,
    stats_payload: dict[str, Any] | None,
    silo: ChainSiloConfig,
    snapshot_ts: datetime,
    tenant_id: str,
    verified_btc_usd: float | None = None,
    verified_xbt_usd: float | None = None,
) -> tuple[list[RawListingRecord], TideHashBookTelemetry | None]:
    """Normalize TideHash order book into RawListingRecord rows + separate book-level telemetry."""
    if not isinstance(orderbook_payload, dict):
        return [], None

    pricing = pricing_payload if isinstance(pricing_payload, dict) else {}
    stats = stats_payload if isinstance(stats_payload, dict) else {}

    # Tiingo convention: btc_usd is strictly USD/BTC (~48000); xbt_usd is USD/XBT (~148-178).
    th_btc_usd = _safe_float(pricing.get("btc_usd"))
    th_xbt_usd = _safe_float(pricing.get("xbt_usd_rate") or pricing.get("xbt_usd"))

    btc_usd_ref: float | None = None
    if _is_valid_btc_usd(verified_btc_usd):
        btc_usd_ref = float(verified_btc_usd)  # type: ignore[arg-type]
    elif _is_valid_btc_usd(th_btc_usd):
        btc_usd_ref = float(th_btc_usd)  # type: ignore[arg-type]

    if btc_usd_ref is None:
        logger.warning("TideHash: missing valid btc_usd reference (~48000); skipping normalization")
        return [], None

    xbt_usd_ref: float | None = None
    if _is_valid_xbt_usd(verified_xbt_usd, btc_usd_ref):
        xbt_usd_ref = float(verified_xbt_usd)  # type: ignore[arg-type]
    elif _is_valid_xbt_usd(th_xbt_usd, btc_usd_ref):
        xbt_usd_ref = float(th_xbt_usd)  # type: ignore[arg-type]

    capacity_ths = max(
        0.0,
        _safe_float(orderbook_payload.get("capacity_ths"))
        or _safe_float(stats.get("capacity_ths"))
        or 0.0,
    )
    available_ths = max(
        0.0,
        _safe_float(orderbook_payload.get("available_ths"))
        if _safe_float(orderbook_payload.get("available_ths")) is not None
        else (_safe_float(stats.get("available_ths")) or 0.0),
    )
    allocated_ths = max(
        0.0,
        _safe_float(stats.get("allocated_ths"))
        if _safe_float(stats.get("allocated_ths")) is not None
        else max(0.0, capacity_ths - available_ths),
    )
    base_price_usd = _safe_float(
        orderbook_payload.get("base_price_usd_th_day") or pricing.get("min_bid_usd_th_day")
    )

    accepted_shares = _safe_int(stats.get("accepted"))
    rejected_shares = _safe_int(stats.get("rejected"))
    stale_reject_pct: float | None = None
    if accepted_shares is not None and rejected_shares is not None:
        total_shares = accepted_shares + rejected_shares
        if total_shares > 0:
            stale_reject_pct = round((rejected_shares / total_shares) * 100.0, 4)

    fleet_utilization_pct: float | None = None
    if capacity_ths > 0:
        fleet_utilization_pct = round(min(max((allocated_ths / capacity_ths) * 100.0, 0.0), 100.0), 2)

    raw_bids = orderbook_payload.get("bids")
    if not isinstance(raw_bids, list):
        raw_bids = []

    running_bids: list[dict[str, Any]] = []
    queued_excluded = 0
    for bid in raw_bids:
        if not isinstance(bid, dict):
            continue
        state = str(bid.get("state") or "").strip().lower()
        if state == "running":
            running_bids.append(bid)
        else:
            queued_excluded += 1

    # Reconcile running bid speeds against capacity_ths so rented_th never exceeds capacity_ths
    raw_running_sum = sum(
        max(0.0, _safe_float(b.get("speed_ths") or b.get("speed")) or 0.0)
        for b in running_bids
    )
    max_rentable_ths = max(0.0, capacity_ths - available_ths) if capacity_ths > 0 else raw_running_sum
    scale_factor = (
        max_rentable_ths / raw_running_sum
        if raw_running_sum > max_rentable_ths and max_rentable_ths > 0
        else 1.0
    )

    records: list[RawListingRecord] = []
    for idx, bid in enumerate(running_bids):
        price_usd = _safe_float(bid.get("price_usd_th_day") or bid.get("price_usd"))
        speed_ths = _safe_float(bid.get("speed_ths") or bid.get("speed"))
        if price_usd is None or price_usd <= 0 or speed_ths is None or speed_ths <= 0:
            continue

        reconciled_speed_th = speed_ths * scale_factor
        measured_ths = _safe_float(bid.get("measured_ths") or bid.get("current_ths"))
        delivered_th = (
            measured_ths * scale_factor
            if measured_ths is not None and measured_ths > 0
            else None
        )

        ask_btc_th_day = price_usd / btc_usd_ref
        ask_native_day = ask_btc_th_day * silo.btc_to_native_multiplier
        price_xbt_th_day = (price_usd / xbt_usd_ref) if xbt_usd_ref else None

        alloc_row = bid.get("alloc_row")
        rig_id = f"order-{alloc_row}" if alloc_row is not None else f"order-idx-{idx}"

        records.append(
            RawListingRecord(
                chain_id=silo.chain_id,
                snapshot_ts=snapshot_ts,
                source="tidehash",
                rig_id=rig_id,
                posted_hash_th=round(reconciled_speed_th, 6),
                delivered_hash_th=round(delivered_th, 6) if delivered_th is not None else None,
                ask_native_day=round(ask_native_day, 4),
                ask_btc_th_day=ask_btc_th_day,
                native_unit=silo.native_unit,
                status="rented",
                is_online=True,
                rpi_score=None,
                stale_reject_pct=None,  # Keep book-wide reject rate out of per-bid telemetry
                tenant_id=tenant_id,
                raw_payload={
                    "price_usd_th_day": price_usd,
                    "price_xbt_th_day": round(price_xbt_th_day, 8) if price_xbt_th_day is not None else None,
                    "btc_usd_ref": btc_usd_ref,
                    "fee_pct": 0.0,
                    "state": "running",
                    "is_synthetic": False,
                    "raw_speed_ths": speed_ths,
                    "eta_hours": _safe_float(bid.get("eta_hours")),
                    "remaining_th_days": _safe_float(bid.get("remaining_th_days")),
                    "order_url": TIDEHASH_ORDER_URL,
                },
            )
        )

    # Emit at most one synthetic available row when available_ths > 0
    if available_ths > 0 and base_price_usd is not None and base_price_usd > 0:
        ask_btc_th_day = base_price_usd / btc_usd_ref
        ask_native_day = ask_btc_th_day * silo.btc_to_native_multiplier
        price_xbt_th_day = (base_price_usd / xbt_usd_ref) if xbt_usd_ref else None
        records.append(
            RawListingRecord(
                chain_id=silo.chain_id,
                snapshot_ts=snapshot_ts,
                source="tidehash",
                rig_id="tidehash-base-avail",
                posted_hash_th=round(available_ths, 6),
                delivered_hash_th=None,
                ask_native_day=round(ask_native_day, 4),
                ask_btc_th_day=ask_btc_th_day,
                native_unit=silo.native_unit,
                status="available",
                is_online=True,
                rpi_score=None,
                stale_reject_pct=None,
                tenant_id=tenant_id,
                raw_payload={
                    "price_usd_th_day": base_price_usd,
                    "price_xbt_th_day": round(price_xbt_th_day, 8) if price_xbt_th_day is not None else None,
                    "btc_usd_ref": btc_usd_ref,
                    "fee_pct": 0.0,
                    "state": "available",
                    "is_synthetic": True,
                    "order_url": TIDEHASH_ORDER_URL,
                },
            )
        )

    top_running_bid = running_bids[0] if running_bids else None
    top_running_price_usd = (
        _safe_float(top_running_bid.get("price_usd_th_day") or top_running_bid.get("price_usd"))
        if top_running_bid is not None
        else None
    )
    last_cleared_usd_th_day: float | None = (
        top_running_price_usd
        if top_running_price_usd is not None and top_running_price_usd > 0
        else (base_price_usd if base_price_usd is not None and base_price_usd > 0 else None)
    )
    last_cleared_sats_th_day: float | None = (
        round((last_cleared_usd_th_day / btc_usd_ref) * silo.btc_to_native_multiplier, 4)
        if last_cleared_usd_th_day is not None and btc_usd_ref > 0
        else None
    )
    raw_cleared_ts = (
        (
            top_running_bid.get("updated_at")
            or top_running_bid.get("started_at")
            or top_running_bid.get("created_at")
            if top_running_bid is not None
            else None
        )
        or orderbook_payload.get("updated_at")
        or stats.get("updated_at")
    )
    last_cleared_ts: str | None = (
        str(raw_cleared_ts).strip() if isinstance(raw_cleared_ts, str) and raw_cleared_ts.strip() else None
    )
    if running_bids:
        last_cleared_state: str | None = "pinned" if available_ths == 0.0 else "running"
    else:
        last_cleared_state = "empty"

    book_meta = {
        "last_cleared_usd_th_day": last_cleared_usd_th_day,
        "last_cleared_sats_th_day": last_cleared_sats_th_day,
        "last_cleared_ts": last_cleared_ts,
        "last_cleared_state": last_cleared_state,
        "available_ths": round(available_ths, 4),
        "capacity_ths": round(capacity_ths, 4),
        "base_price_usd_th_day": base_price_usd,
        "queued_bids_count": queued_excluded,
    }
    for rec in records:
        rec.raw_payload["book_telemetry"] = book_meta

    book_telemetry = TideHashBookTelemetry(
        source="tidehash",
        capacity_ths=capacity_ths,
        allocated_ths=allocated_ths,
        available_ths=available_ths,
        base_price_usd_th_day=base_price_usd,
        connected_miners=_safe_int(stats.get("connected_miners")),
        accepted_shares=accepted_shares,
        rejected_shares=rejected_shares,
        stale_reject_pct=stale_reject_pct,
        fleet_utilization_pct=fleet_utilization_pct,
        running_bids_count=len(running_bids),
        queued_bids_excluded=queued_excluded,
        btc_usd_ref=btc_usd_ref,
        xbt_usd_ref=xbt_usd_ref,
        last_cleared_usd_th_day=last_cleared_usd_th_day,
        last_cleared_sats_th_day=last_cleared_sats_th_day,
        last_cleared_ts=last_cleared_ts,
        last_cleared_state=last_cleared_state,
    )

    return records, book_telemetry


def fetch_tidehash_listings(
    client: httpx.Client,
    silo: ChainSiloConfig,
    snapshot_ts: datetime,
    *,
    tenant_id: str,
    verified_btc_usd: float | None = None,
    verified_xbt_usd: float | None = None,
    max_retries: int = 3,
    api_base: str = TIDEHASH_API_BASE,
    partner_api_key: str | None = None,
    partner_api_base: str = TIDEHASH_PARTNER_API_BASE,
) -> tuple[list[RawListingRecord], TideHashBookTelemetry | None, dict[str, Any]]:
    """Fetch TideHash orderbook, pricing, and stats.

    When `partner_api_key` is provided, tries the authenticated `/api/v1/*` endpoints first
    with `X-API-Key` (never retrying 401/403). On any failure, logs a sanitized warning and
    falls back cleanly to the unauthenticated public `/api/*` endpoints.
    """
    public_headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    public_base = api_base.rstrip("/")
    clean_partner_key = (partner_api_key or "").strip() or None
    active_tier = "public"
    active_base = public_base
    active_headers = public_headers

    orderbook_payload: dict[str, Any] | None = None
    pricing_payload: dict[str, Any] | None = None
    stats_payload: dict[str, Any] | None = None

    if clean_partner_key:
        p_base = partner_api_base.rstrip("/")
        p_headers = {**public_headers, "X-API-Key": clean_partner_key}
        try:
            orderbook_payload = get_json_with_retry(
                client, f"{p_base}/orderbook", headers=p_headers, max_retries=max_retries
            )
            active_tier = "partner_v1"
            active_base = p_base
            active_headers = p_headers
        except Exception as exc:
            # Never log clean_partner_key; immediately fall back to public read-only API.
            logger.warning(
                "TideHash partner /api/v1/orderbook unavailable (%s); falling back to public /api",
                type(exc).__name__,
            )

    if orderbook_payload is None:
        try:
            orderbook_payload = get_json_with_retry(
                client, f"{public_base}/orderbook", headers=public_headers, max_retries=max_retries
            )
            active_tier = "public"
            active_base = public_base
            active_headers = public_headers
        except Exception as exc:
            logger.warning(
                "TideHash /api/orderbook failed (%s): %s; skipping source",
                type(exc).__name__,
                exc,
            )
            return [], None, {"ok": False, "api_tier": "public", "error": f"orderbook: {exc}"}

    try:
        pricing_payload = get_json_with_retry(
            client, f"{active_base}/pricing", headers=active_headers, max_retries=max_retries
        )
    except Exception as exc:
        if active_tier == "partner_v1":
            logger.warning(
                "TideHash partner /api/v1/pricing failed (%s); falling back to public /api/pricing",
                type(exc).__name__,
            )
            try:
                pricing_payload = get_json_with_retry(
                    client, f"{public_base}/pricing", headers=public_headers, max_retries=max_retries
                )
            except Exception as pub_exc:
                logger.warning(
                    "TideHash /api/pricing failed (%s): %s; continuing with verified spot ref",
                    type(pub_exc).__name__,
                    pub_exc,
                )
        else:
            logger.warning(
                "TideHash /api/pricing failed (%s): %s; continuing with verified spot ref",
                type(exc).__name__,
                exc,
            )

    try:
        stats_payload = get_json_with_retry(
            client, f"{active_base}/stats", headers=active_headers, max_retries=max_retries
        )
    except Exception as exc:
        if active_tier == "partner_v1":
            logger.warning(
                "TideHash partner /api/v1/stats failed (%s); falling back to public /api/stats",
                type(exc).__name__,
            )
            try:
                stats_payload = get_json_with_retry(
                    client, f"{public_base}/stats", headers=public_headers, max_retries=max_retries
                )
            except Exception as pub_exc:
                logger.warning(
                    "TideHash /api/stats failed (%s): %s; continuing without book stats",
                    type(pub_exc).__name__,
                    pub_exc,
                )
        else:
            logger.warning(
                "TideHash /api/stats failed (%s): %s; continuing without book stats",
                type(exc).__name__,
                exc,
            )

    records, telemetry = normalize_tidehash_orderbook(
        pricing_payload=pricing_payload,
        orderbook_payload=orderbook_payload,
        stats_payload=stats_payload,
        silo=silo,
        snapshot_ts=snapshot_ts,
        tenant_id=tenant_id,
        verified_btc_usd=verified_btc_usd,
        verified_xbt_usd=verified_xbt_usd,
    )

    logger.info(
        "TideHash [xbt_blake2b] (%s): normalized %d rows (running_bids=%s, queued_excluded=%s, avail_th=%.2f)",
        active_tier,
        len(records),
        telemetry.running_bids_count if telemetry else 0,
        telemetry.queued_bids_excluded if telemetry else 0,
        telemetry.available_ths if telemetry else 0.0,
    )
    return records, telemetry, {
        "ok": telemetry is not None,
        "api_tier": active_tier,
        "count": len(records),
        "telemetry": telemetry.to_dict() if telemetry else None,
        "pricing_payload": pricing_payload,
    }
