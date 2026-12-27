"""MiningRigRentals (MRR) API v2 public rig listings collector (strictly algo=blake2b)."""

from __future__ import annotations

import hashlib
import hmac
import logging
import time
from datetime import datetime
from typing import Any, Callable

import httpx

from collector.config import (
    DEFAULT_TENANT_ID,
    MRR_API_BASE,
    PRIMARY_CHAIN_ID,
    XBT_BLAKE2B_SILO,
    ChainSiloConfig,
)
from collector.http_client import get_json_with_retry
from collector.models import RawListingRecord
from collector.normalize import (
    btc_th_day_to_sats_th_day,
    normalize_checkout_total_btc_th_day,
    normalize_hashrate_to_th,
    normalize_quote_btc_th_day,
)

logger = logging.getLogger(__name__)


def _validate_blake2b_silo(silo: ChainSiloConfig) -> None:
    if silo.chain_id != PRIMARY_CHAIN_ID or silo.mrr_algo != "blake2b":
        raise ValueError(
            f"MRR collector is strictly scoped to chain_id={PRIMARY_CHAIN_ID!r} / "
            f"algo='blake2b', got chain_id={silo.chain_id!r} / algo={silo.mrr_algo!r}"
        )


def _safe_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _build_mrr_auth_headers(
    endpoint: str,
    api_key: str | None,
    api_secret: str | None,
) -> dict[str, str]:
    """Build optional MRR v2 HMAC-SHA1 authentication headers."""
    if not api_key or not api_secret:
        return {}
    nonce = str(int(time.time() * 1000))
    sign_string = f"{api_key}{nonce}{endpoint}"
    signature = hmac.new(
        api_secret.encode("utf-8"),
        sign_string.encode("utf-8"),
        hashlib.sha1,
    ).hexdigest()
    return {
        "x-api-key": api_key,
        "x-api-nonce": nonce,
        "x-api-sign": signature,
    }


def _extract_delivered_hash_th(hashrate_obj: dict[str, Any]) -> float | None:
    """Extract real delivered hashrate using each window's own unit.

    MRR often reports `advertised.type = "th"` while `last_15min.type = "mh"`.
    Idle rigs report `0.000`, which is treated as no telemetry (`None`).
    """
    for window_key in ("last_15min", "last_30min", "last_5min"):
        window = hashrate_obj.get(window_key)
        if not isinstance(window, dict):
            continue
        raw_val = _safe_float(window.get("hash"))
        unit = window.get("type")
        if raw_val is None or raw_val <= 0 or not unit:
            continue
        try:
            converted_th = normalize_hashrate_to_th(raw_val, str(unit))
        except ValueError:
            continue
        if converted_th > 0:
            return converted_th
    return None


def _extract_ask_btc_th_day(
    record: dict[str, Any],
    posted_hash_raw: float,
    posted_unit: str,
) -> float:
    """Extract strictly per-TH-per-day BTC-quoted ask (never total checkout cost)."""
    price_obj = record.get("price") or {}
    btc_obj = price_obj.get("BTC") if isinstance(price_obj, dict) else None
    if not isinstance(btc_obj, dict) or not btc_obj.get("enabled", False):
        return 0.0

    price_unit = price_obj.get("type") or posted_unit
    day_price = _safe_float(btc_obj.get("price"))
    if day_price is not None and day_price > 0:
        return normalize_quote_btc_th_day(day_price, source_hash_unit=str(price_unit))

    hour_total = _safe_float(btc_obj.get("hour"))
    if hour_total is not None and hour_total > 0 and posted_hash_raw > 0:
        return normalize_checkout_total_btc_th_day(
            total_btc=hour_total,
            rig_hash=posted_hash_raw,
            hash_unit=posted_unit,
            hours=1.0,
        )

    minhrs_total = _safe_float(btc_obj.get("minhrs"))
    min_hours = _safe_float(record.get("minhours"))
    if minhrs_total is not None and minhrs_total > 0 and min_hours and min_hours > 0 and posted_hash_raw > 0:
        return normalize_checkout_total_btc_th_day(
            total_btc=minhrs_total,
            rig_hash=posted_hash_raw,
            hash_unit=posted_unit,
            hours=min_hours,
        )

    return 0.0


def _parse_rpi(raw_rpi: Any) -> float | None:
    """Parse MRR RPI score defensively ('new' -> None; clamp valid values to [0, 100])."""
    val = _safe_float(raw_rpi)
    if val is None:
        return None
    return min(max(val, 0.0), 100.0)


def parse_mrr_record(
    record: dict[str, Any],
    silo: ChainSiloConfig = XBT_BLAKE2B_SILO,
    snapshot_ts: datetime | None = None,
    tenant_id: str = DEFAULT_TENANT_ID,
) -> RawListingRecord | None:
    """Parse a single MRR `/rig` blake2b record into a normalized RawListingRecord."""
    _validate_blake2b_silo(silo)
    if snapshot_ts is None:
        raise ValueError("snapshot_ts is required")

    rig_id = record.get("id")
    if rig_id is None:
        return None

    hashrate_obj = record.get("hashrate") or {}
    adv_obj = hashrate_obj.get("advertised") if isinstance(hashrate_obj, dict) else {}
    if not isinstance(adv_obj, dict):
        adv_obj = {}

    posted_hash_raw = _safe_float(adv_obj.get("hash")) or 0.0
    posted_unit = str(adv_obj.get("type") or silo.price_hash_unit)

    try:
        posted_hash_th = (
            normalize_hashrate_to_th(posted_hash_raw, posted_unit)
            if posted_hash_raw > 0
            else 0.0
        )
    except ValueError:
        posted_hash_th = 0.0

    delivered_hash_th = (
        _extract_delivered_hash_th(hashrate_obj) if isinstance(hashrate_obj, dict) else None
    )

    try:
        ask_btc_th_day = _extract_ask_btc_th_day(record, posted_hash_raw, posted_unit)
        ask_native_day = btc_th_day_to_sats_th_day(ask_btc_th_day)
    except ValueError:
        ask_btc_th_day = 0.0
        ask_native_day = 0.0

    status_obj = record.get("status") if isinstance(record.get("status"), dict) else {}
    top_online = record.get("online")
    nested_online = status_obj.get("online")
    is_online = bool(top_online is not False and nested_online is not False)

    is_rented = bool(status_obj.get("rented") or str(status_obj.get("status", "")).lower() == "rented")
    raw_status = str(status_obj.get("status") or ("rented" if is_rented else "available")).lower()
    if is_rented:
        status = "rented"
    elif not is_online:
        status = "offline"
    else:
        status = raw_status

    rpi_score = _parse_rpi(record.get("rpi"))
    owner = str(record.get("owner") or "").strip() or None

    # Keep a compact audit payload (drop bulky HTML `description`).
    price_obj = record.get("price") if isinstance(record.get("price"), dict) else {}
    compact_payload = {
        "id": str(rig_id),
        "owner": owner,
        "type": record.get("type"),
        "region": record.get("region"),
        "online": is_online,
        "poolstatus": record.get("poolstatus"),
        "status": status_obj,
        "rpi": record.get("rpi"),
        "minhours": record.get("minhours"),
        "maxhours": record.get("maxhours"),
        "price_type": price_obj.get("type"),
        "price_btc": price_obj.get("BTC"),
        "ask_btc_th_day": ask_btc_th_day,
        "hashrate": hashrate_obj,
    }

    return RawListingRecord(
        chain_id=silo.chain_id,
        snapshot_ts=snapshot_ts,
        source="mrr",
        rig_id=str(rig_id),
        posted_hash_th=posted_hash_th,
        delivered_hash_th=delivered_hash_th,
        ask_btc_th_day=ask_btc_th_day,
        ask_native_day=ask_native_day,
        native_unit=silo.native_unit,
        status=status,
        is_online=is_online,
        rpi_score=rpi_score,
        tenant_id=tenant_id,
        owner=owner,
        raw_payload=compact_payload,
    )


def fetch_mrr_listings(
    client: httpx.Client,
    silo: ChainSiloConfig = XBT_BLAKE2B_SILO,
    snapshot_ts: datetime | None = None,
    *,
    tenant_id: str = DEFAULT_TENANT_ID,
    api_key: str | None = None,
    api_secret: str | None = None,
    max_retries: int = 3,
    max_pages: int = 25,
    page_size: int = 100,
    page_pause_seconds: float = 0.15,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> list[RawListingRecord]:
    """Fetch paginated MRR v2 rig listings filtered strictly to algo=blake2b."""
    _validate_blake2b_silo(silo)
    if snapshot_ts is None:
        raise ValueError("snapshot_ts is required")

    endpoint = "/rig"
    url = f"{MRR_API_BASE}{endpoint}"
    listings: list[RawListingRecord] = []
    offset = 0

    for page in range(max_pages):
        if page > 0 and page_pause_seconds > 0:
            sleep_fn(page_pause_seconds)

        params = {
            "type": "blake2b",
            "count": page_size,
            "offset": offset,
            "rented": "true",
        }
        headers = _build_mrr_auth_headers(endpoint, api_key, api_secret)
        payload = get_json_with_retry(
            client,
            url,
            params=params,
            headers=headers,
            max_retries=max_retries,
        )

        if not isinstance(payload, dict) or not payload.get("success", False):
            raise RuntimeError(f"MRR returned unsuccessful payload for blake2b: {payload!r}")

        data = payload.get("data") or {}
        records = data.get("records") or []
        if not records:
            break

        for rec in records:
            if not isinstance(rec, dict):
                continue
            parsed = parse_mrr_record(rec, silo, snapshot_ts, tenant_id=tenant_id)
            if parsed is not None:
                listings.append(parsed)

        offset += len(records)
        total = _safe_float(data.get("total"))
        if total is not None and offset >= int(total):
            break
        if len(records) < page_size:
            break

    logger.info("MRR [xbt_blake2b/blake2b]: fetched %d raw listings", len(listings))
    return listings
