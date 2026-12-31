"""xbt.live BLAKE2b network telemetry collector with mempool.kilombino.com fallback."""

from __future__ import annotations

from datetime import datetime, timezone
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
DIFFICULTY_1_HASHES = 4_294_967_296.0  # 2^32


def _normalize_standard_difficulty(difficulty: float, net_hash_hs: float) -> float:
    """Normalize raw-hash difficulty (difficulty * 2^32) back to standard difficulty."""
    expected_std_diff = (net_hash_hs * 600.0) / DIFFICULTY_1_HASHES if net_hash_hs > 0 else 0.0
    if (expected_std_diff > 0 and (difficulty / expected_std_diff) > 1_000_000.0) or difficulty > 1e15:
        normalized = difficulty / DIFFICULTY_1_HASHES
        logger.info(
            "Normalized raw-hash difficulty %.3e -> standard difficulty %.3e (÷ 2^32)",
            difficulty,
            normalized,
        )
        return normalized
    return difficulty


def _safe_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _safe_int(value: Any) -> int | None:
    f = _safe_float(value)
    if f is None or f < 0:
        return None
    return int(f)


def _parse_epoch_ts(value: Any) -> datetime | None:
    """Parse Unix timestamp (ms or s) or ISO-8601 string into UTC datetime."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        ts = float(value)
        if ts <= 0:
            return None
        # Heuristic: values >= 1e12 are epoch milliseconds
        if ts >= 1e12:
            ts /= 1000.0
        try:
            return datetime.fromtimestamp(ts, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return None
        num = _safe_float(raw)
        if num is not None:
            return _parse_epoch_ts(num)
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def _derive_fee_share_pct_from_blocks(blocks: Any, block_reward: float) -> float | None:
    """Derive average fee share % of total block reward from recentBlocks[].totalFees (sats)."""
    if not isinstance(blocks, list) or not blocks or block_reward <= 0:
        return None
    fee_sats_values: list[float] = []
    for blk in blocks:
        if not isinstance(blk, dict):
            continue
        fee_sats = _safe_float(blk.get("totalFees"))
        if fee_sats is not None and fee_sats >= 0:
            fee_sats_values.append(fee_sats)
    if not fee_sats_values:
        return None
    avg_fee_sats = sum(fee_sats_values) / len(fee_sats_values)
    subsidy_sats = float(block_reward) * SATS_PER_BTC
    total_reward_sats = subsidy_sats + avg_fee_sats
    if total_reward_sats <= 0:
        return None
    return round((avg_fee_sats / total_reward_sats) * 100.0, 4)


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

    difficulty = _normalize_standard_difficulty(difficulty, net_hash_hs)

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

    retarget = payload.get("retarget")
    est_retarget_pct: float | None = None
    est_retarget_ts: datetime | None = None
    if isinstance(retarget, dict):
        est_retarget_pct = _safe_float(retarget.get("change"))
        est_retarget_ts = _parse_epoch_ts(retarget.get("eta"))

    fee_share_pct = _safe_float(payload.get("feeSharePct"))
    mempool_tx_count = _safe_int(
        payload.get("mempoolTxCount")
        if payload.get("mempoolTxCount") is not None
        else payload.get("mempoolTxs")
    )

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
        est_retarget_pct=est_retarget_pct,
        est_retarget_ts=est_retarget_ts,
        fee_share_pct=fee_share_pct,
        mempool_tx_count=mempool_tx_count,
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

    difficulty = _normalize_standard_difficulty(difficulty, net_hash_hs)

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

    est_retarget_pct = _safe_float(payload.get("difficultyChangePct"))
    est_retarget_ts = _parse_epoch_ts(payload.get("difficultyRetargetDate"))
    fee_share_pct = _safe_float(payload.get("feeSharePct"))
    if fee_share_pct is None:
        fee_share_pct = _derive_fee_share_pct_from_blocks(payload.get("recentBlocks"), block_reward)

    mempool_tx_count = _safe_int(
        payload.get("mempoolTxCount")
        if payload.get("mempoolTxCount") is not None
        else payload.get("cleanBlockTxs")
    )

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
        est_retarget_pct=est_retarget_pct,
        est_retarget_ts=est_retarget_ts,
        fee_share_pct=fee_share_pct,
        mempool_tx_count=mempool_tx_count,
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
