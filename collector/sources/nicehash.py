"""NiceHash Public API v2 orderBook and buy/info collector (strictly BLAKE2B_SIA)."""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any

import httpx

from collector.config import (
    DEFAULT_TENANT_ID,
    NICEHASH_API_BASE,
    PRIMARY_CHAIN_ID,
    XBT_BLAKE2B_SILO,
    ChainSiloConfig,
)
from collector.http_client import get_json_with_retry
from collector.models import RawListingRecord
from collector.normalize import (
    btc_th_day_to_sats_th_day,
    normalize_hashrate_to_th,
    normalize_quote_btc_th_day,
)

logger = logging.getLogger(__name__)

# Fallback speed_text map strictly for BLAKE2B_SIA
FALLBACK_SPEED_TEXT: dict[str, str] = {
    "BLAKE2B_SIA": "th",
}


def _validate_blake2b_silo(silo: ChainSiloConfig) -> None:
    if silo.chain_id != PRIMARY_CHAIN_ID or silo.nicehash_algos != ("BLAKE2B_SIA",):
        raise ValueError(
            f"NiceHash collector is strictly scoped to chain_id={PRIMARY_CHAIN_ID!r} / "
            f"algos=('BLAKE2B_SIA',), got chain_id={silo.chain_id!r} / algos={silo.nicehash_algos!r}"
        )


def _safe_float(value: Any) -> float:
    if value is None or isinstance(value, bool):
        return 0.0
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def fetch_nicehash_buy_info(
    client: httpx.Client,
    *,
    max_retries: int = 3,
) -> dict[str, str]:
    """Fetch NiceHash `/public/buy/info` mapping UPPERCASE algorithm -> speed_text."""
    url = f"{NICEHASH_API_BASE}/public/buy/info"
    payload = get_json_with_retry(client, url, max_retries=max_retries)
    unit_map: dict[str, str] = {}

    if isinstance(payload, dict):
        for entry in payload.get("miningAlgorithms") or []:
            if not isinstance(entry, dict):
                continue
            name = str(entry.get("name") or "").strip().upper()
            speed_text = str(entry.get("speed_text") or "").strip().lower()
            if name and speed_text:
                unit_map[name] = speed_text

    logger.info("NiceHash buy/info: loaded %d algorithm unit specs", len(unit_map))
    return unit_map


def parse_nicehash_order(
    order: dict[str, Any],
    algo: str,
    market_key: str,
    speed_text: str,
    silo: ChainSiloConfig = XBT_BLAKE2B_SILO,
    snapshot_ts: datetime | None = None,
    tenant_id: str = DEFAULT_TENANT_ID,
) -> RawListingRecord | None:
    """Parse a single NiceHash BLAKE2B_SIA orderBook entry into a RawListingRecord."""
    _validate_blake2b_silo(silo)
    if snapshot_ts is None:
        raise ValueError("snapshot_ts is required")

    order_id = order.get("id")
    if not order_id:
        return None

    currency_market = str(order.get("currencyMarket") or "BTC").upper()
    if market_key.upper() == "USDT" or currency_market != "BTC":
        return None

    price_raw = _safe_float(order.get("price"))
    if price_raw <= 0:
        return None

    try:
        ask_btc_th_day = normalize_quote_btc_th_day(price_raw, source_hash_unit=speed_text)
        ask_native_day = btc_th_day_to_sats_th_day(ask_btc_th_day)
        accepted_th = normalize_hashrate_to_th(_safe_float(order.get("acceptedSpeed")), speed_text)
        limit_th = normalize_hashrate_to_th(_safe_float(order.get("limit")), speed_text)
    except ValueError:
        return None

    # On NiceHash, limit == 0 denotes an unlimited speed order
    posted_hash_th = limit_th if limit_th > 0 else accepted_th
    delivered_hash_th = accepted_th if accepted_th > 0 else None

    is_online = bool(order.get("alive", False))
    rigs_count = int(_safe_float(order.get("rigsCount")))
    if not is_online:
        status = "offline"
    elif accepted_th > 0 or rigs_count > 0:
        status = "rented"
    else:
        status = "available"

    compact_payload = {
        "id": str(order_id),
        "algorithm": algo,
        "market": market_key,
        "currencyMarket": currency_market,
        "speed_text": speed_text,
        "type": order.get("type"),
        "price": order.get("price"),
        "ask_btc_th_day": ask_btc_th_day,
        "limit": order.get("limit"),
        "acceptedSpeed": order.get("acceptedSpeed"),
        "payingSpeed": order.get("payingSpeed"),
        "rigsCount": rigs_count,
        "alive": is_online,
    }

    return RawListingRecord(
        chain_id=silo.chain_id,
        snapshot_ts=snapshot_ts,
        source="nicehash",
        rig_id=f"{algo}:{market_key}:{order_id}",
        posted_hash_th=posted_hash_th,
        delivered_hash_th=delivered_hash_th,
        ask_btc_th_day=ask_btc_th_day,
        ask_native_day=ask_native_day,
        native_unit=silo.native_unit,
        status=status,
        is_online=is_online,
        rpi_score=None,  # NiceHash does not expose per-rig RPI
        tenant_id=tenant_id,
        raw_payload=compact_payload,
    )


def fetch_nicehash_listings(
    client: httpx.Client,
    silo: ChainSiloConfig = XBT_BLAKE2B_SILO,
    snapshot_ts: datetime | None = None,
    buy_info: dict[str, str] | None = None,
    *,
    tenant_id: str = DEFAULT_TENANT_ID,
    max_retries: int = 3,
    size: int = 100,
) -> list[RawListingRecord]:
    """Fetch NiceHash orderBook entries strictly for BLAKE2B_SIA.

    Handles HTTP 400/404 gracefully if BLAKE2B_SIA is unavailable or delisted
    without failing the collector run.
    """
    _validate_blake2b_silo(silo)
    if snapshot_ts is None:
        raise ValueError("snapshot_ts is required")

    info_map = buy_info or {}
    algo = "BLAKE2B_SIA"
    speed_text = info_map.get(algo) or FALLBACK_SPEED_TEXT[algo]

    url = f"{NICEHASH_API_BASE}/hashpower/orderBook"
    params = {"algorithm": algo, "size": size}
    try:
        payload = get_json_with_retry(
            client,
            url,
            params=params,
            max_retries=max_retries,
        )
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (400, 404):
            logger.info(
                "NiceHash [xbt_blake2b]: algorithm %s unavailable (HTTP %s); skipping",
                algo,
                exc.response.status_code,
            )
            return []
        raise

    stats = payload.get("stats") if isinstance(payload, dict) else None
    if not isinstance(stats, dict):
        return []

    listings: list[RawListingRecord] = []
    for market_key, market_data in stats.items():
        if not isinstance(market_data, dict):
            continue
        if market_key.upper() == "USDT":
            continue
        for order in market_data.get("orders") or []:
            if not isinstance(order, dict):
                continue
            parsed = parse_nicehash_order(
                order=order,
                algo=algo,
                market_key=market_key,
                speed_text=speed_text,
                silo=silo,
                snapshot_ts=snapshot_ts,
                tenant_id=tenant_id,
            )
            if parsed is not None:
                listings.append(parsed)

    logger.info("NiceHash [xbt_blake2b/%s]: fetched %d BTC-market orders", algo, len(listings))
    return listings
