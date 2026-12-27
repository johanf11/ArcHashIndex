"""xbt.live BLAKE2b network telemetry collector with mempool.kilombino.com fallback."""

from __future__ import annotations

import logging
from typing import Any

import httpx

from collector.config import (
    DEFAULT_BLOCKS_PER_DAY,
    KILOMBINO_WIDGET_URL,
    PRIMARY_CHAIN_ID,
    SATS_PER_BTC,
    XBT_LIVE_WIDGET_URL,
)
from collector.http_client import get_json_with_retry
from collector.models import NetworkTelemetry

logger = logging.getLogger(__name__)

HALVING_INTERVAL_BLOCKS = 210_000
INITIAL_BLOCK_SUBSIDY = 50.0


def _safe_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def derive_block_reward_from_height(height: int) -> float:
    """Derive block subsidy from block height using the 210k halving schedule."""
    if height < 0:
        raise ValueError("height must be non-negative")
    halvings = height // HALVING_INTERVAL_BLOCKS
    if halvings >= 64:
        return 0.0
    return INITIAL_BLOCK_SUBSIDY / (2**halvings)


def _extract_xbt_live_height(payload: dict[str, Any]) -> float | None:
    """Extract block height from top-level `height` or fall back to `blocks[0].height`."""
    height_raw = _safe_float(payload.get("height"))
    if height_raw is not None and height_raw > 0:
        return height_raw
    blocks = payload.get("blocks")
    if isinstance(blocks, list) and blocks:
        first = blocks[0]
        if isinstance(first, dict):
            blk_height = _safe_float(first.get("height"))
            if blk_height is not None and blk_height > 0:
                return blk_height
    return None


def parse_xbt_live_payload(payload: dict[str, Any]) -> NetworkTelemetry | None:
    """Parse `https://xbt.live/api/widget` JSON into NetworkTelemetry."""
    if not isinstance(payload, dict):
        return None

    height_raw = _extract_xbt_live_height(payload)
    net_hash_hs = _safe_float(payload.get("hashrate"))
    difficulty = _safe_float(payload.get("difficulty"))

    if (
        height_raw is None
        or net_hash_hs is None
        or net_hash_hs <= 0
        or difficulty is None
        or difficulty <= 0
    ):
        return None

    height = int(height_raw)
    explicit_reward = _safe_float(payload.get("blockReward"))
    block_reward = (
        explicit_reward
        if explicit_reward is not None and explicit_reward > 0
        else derive_block_reward_from_height(height)
    )

    blocks_24h_raw = _safe_float(payload.get("blocks24h"))
    blocks_24h_observed = int(blocks_24h_raw) if blocks_24h_raw is not None else None

    xbt_per_btc = _safe_float(payload.get("xbtPerBtc"))
    if xbt_per_btc is not None and xbt_per_btc <= 0:
        xbt_per_btc = None

    return NetworkTelemetry(
        source="xbt_live",
        chain_id=PRIMARY_CHAIN_ID,
        height=height,
        block_reward=block_reward,
        net_hash_hs=net_hash_hs,
        net_hash_ths=net_hash_hs / 1e12,
        difficulty=difficulty,
        blocks_per_day=DEFAULT_BLOCKS_PER_DAY,
        blocks_24h_observed=blocks_24h_observed,
        xbt_per_btc_fallback=xbt_per_btc,
        xbt_usd_fallback=_safe_float(payload.get("price")),
        btc_usd_fallback=_safe_float(payload.get("btcUsd")),
    )


def parse_kilombino_payload(payload: dict[str, Any]) -> NetworkTelemetry | None:
    """Parse `https://mempool.kilombino.com/api/v1/blake2b/widget` JSON into NetworkTelemetry."""
    if not isinstance(payload, dict):
        return None

    height_raw = _safe_float(payload.get("height"))
    net_hash_hs = _safe_float(payload.get("networkHashps"))
    difficulty = _safe_float(payload.get("difficulty"))

    if (
        height_raw is None
        or net_hash_hs is None
        or net_hash_hs <= 0
        or difficulty is None
        or difficulty <= 0
    ):
        return None

    height = int(height_raw)
    explicit_reward = _safe_float(payload.get("blockReward"))
    block_reward = (
        explicit_reward
        if explicit_reward is not None and explicit_reward > 0
        else derive_block_reward_from_height(height)
    )

    xbt_usd_fallback = _safe_float(payload.get("xbtUsd"))
    btc_usd_fallback = _safe_float(payload.get("spamUsd"))

    xbt_poolsats = _safe_float(payload.get("xbtPoolsats"))
    if xbt_poolsats is not None and xbt_poolsats > 0:
        xbt_per_btc_fallback: float | None = xbt_poolsats / SATS_PER_BTC
    elif xbt_usd_fallback and xbt_usd_fallback > 0 and btc_usd_fallback and btc_usd_fallback > 0:
        xbt_per_btc_fallback = xbt_usd_fallback / btc_usd_fallback
    else:
        xbt_per_btc_fallback = None

    return NetworkTelemetry(
        source="mempool_kilombino",
        chain_id=PRIMARY_CHAIN_ID,
        height=height,
        block_reward=block_reward,
        net_hash_hs=net_hash_hs,
        net_hash_ths=net_hash_hs / 1e12,
        difficulty=difficulty,
        blocks_per_day=DEFAULT_BLOCKS_PER_DAY,
        blocks_24h_observed=None,
        xbt_per_btc_fallback=xbt_per_btc_fallback,
        xbt_usd_fallback=xbt_usd_fallback,
        btc_usd_fallback=btc_usd_fallback,
    )


def fetch_xbt_live_telemetry(
    client: httpx.Client,
    *,
    max_retries: int = 3,
    enable_fallback: bool = True,
) -> NetworkTelemetry | None:
    """Fetch BLAKE2b telemetry from xbt.live, falling back to mempool.kilombino.com.

    Triggers fallback whenever the primary endpoint errors, returns null/zero
    difficulty, or omits required telemetry fields.
    """
    try:
        payload = get_json_with_retry(client, XBT_LIVE_WIDGET_URL, max_retries=max_retries)
        parsed = parse_xbt_live_payload(payload)
        if parsed is not None:
            logger.info(
                "xbt.live: height=%d reward=%.4f net_hash_ths=%.2f difficulty=%.3e",
                parsed.height,
                parsed.block_reward,
                parsed.net_hash_ths,
                parsed.difficulty,
            )
            return parsed
        logger.warning(
            "xbt.live returned incomplete payload (height=%r, hashrate=%r, difficulty=%r); falling back",
            payload.get("height") if isinstance(payload, dict) else None,
            payload.get("hashrate") if isinstance(payload, dict) else None,
            payload.get("difficulty") if isinstance(payload, dict) else None,
        )
    except Exception as exc:
        logger.warning("xbt.live fetch failed (%s): %s", type(exc).__name__, exc)

    if not enable_fallback:
        return None

    try:
        logger.info("Trying fallback telemetry endpoint: %s", KILOMBINO_WIDGET_URL)
        fb_payload = get_json_with_retry(client, KILOMBINO_WIDGET_URL, max_retries=max_retries)
        fb_parsed = parse_kilombino_payload(fb_payload)
        if fb_parsed is None:
            logger.warning("mempool.kilombino.com returned incomplete payload")
            return None
        logger.info(
            "mempool.kilombino.com fallback: height=%d reward=%.4f net_hash_ths=%.2f difficulty=%.3e",
            fb_parsed.height,
            fb_parsed.block_reward,
            fb_parsed.net_hash_ths,
            fb_parsed.difficulty,
        )
        return fb_parsed
    except Exception as exc:
        logger.warning("mempool.kilombino.com fallback failed (%s): %s", type(exc).__name__, exc)
        return None
