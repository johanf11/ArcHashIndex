"""PyBLØCK Exchange spot/candle collector.

Upstream schema mapping:
  - `now.btc_usd` -> XBT / BLAKE2b USD spot price
  - `now.spm_usd` -> BTC / SHA-256 USD spot price
  - `now.last`    -> XBT / BTC spot ratio
"""

from __future__ import annotations

import logging
from typing import Any

import httpx

from collector.config import PYBLOCK_CANDLES_URL
from collector.http_client import get_json_with_retry
from collector.models import ExchangeSpotData

logger = logging.getLogger(__name__)


def _safe_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed


def parse_pyblock_payload(payload: dict[str, Any]) -> ExchangeSpotData | None:
    """Parse PyBLØCK candles API JSON response into ExchangeSpotData."""
    if not isinstance(payload, dict) or not payload.get("ok", False):
        return None

    now_obj = payload.get("now")
    if not isinstance(now_obj, dict):
        return None

    xbt_usd = _safe_float(now_obj.get("btc_usd"))  # PyBLØCK maps btc_usd -> XBT/BLAKE2b
    btc_usd = _safe_float(now_obj.get("spm_usd"))  # PyBLØCK maps spm_usd -> BTC/SHA-256
    xbt_per_btc = _safe_float(now_obj.get("last"))

    if (xbt_per_btc is None or xbt_per_btc <= 0) and xbt_usd and btc_usd and btc_usd > 0:
        xbt_per_btc = xbt_usd / btc_usd

    ts_raw = now_obj.get("ts")
    ts = int(ts_raw) if isinstance(ts_raw, (int, float)) and not isinstance(ts_raw, bool) else None

    # On PyBLØCK, `btc` = XBT/BLAKE2b, so `now.vol24_btc` is 24h volume in XBT units.
    vol24_xbt = _safe_float(now_obj.get("vol24_btc"))
    spot_vol_btc_24h: float | None = None
    spot_vol_usd_24h: float | None = None
    if vol24_xbt is not None and vol24_xbt > 0:
        if xbt_per_btc is not None and xbt_per_btc > 0:
            spot_vol_btc_24h = vol24_xbt * xbt_per_btc
        if xbt_usd is not None and xbt_usd > 0:
            spot_vol_usd_24h = vol24_xbt * xbt_usd
        elif spot_vol_btc_24h is not None and btc_usd is not None and btc_usd > 0:
            spot_vol_usd_24h = spot_vol_btc_24h * btc_usd

    return ExchangeSpotData(
        source="pyblock",
        ts=ts,
        xbt_usd=xbt_usd,
        btc_usd=btc_usd,
        xbt_per_btc=xbt_per_btc,
        bid=_safe_float(now_obj.get("bid")),
        ask=_safe_float(now_obj.get("ask")),
        stale=bool(now_obj.get("stale", False)),
        spot_vol_btc_24h=spot_vol_btc_24h,
        spot_vol_usd_24h=spot_vol_usd_24h,
    )


def fetch_pyblock_spot(
    client: httpx.Client,
    *,
    max_retries: int = 3,
) -> ExchangeSpotData | None:
    """Fetch PyBLØCK spot prices; returns None on error for graceful fallback."""
    try:
        payload = get_json_with_retry(client, PYBLOCK_CANDLES_URL, max_retries=max_retries)
        parsed = parse_pyblock_payload(payload)
        if parsed is None:
            logger.warning("PyBLØCK returned invalid or non-ok payload")
            return None
        logger.info(
            "PyBLØCK: xbt_usd=%s btc_usd=%s xbt_per_btc=%s stale=%s",
            parsed.xbt_usd,
            parsed.btc_usd,
            parsed.xbt_per_btc,
            parsed.stale,
        )
        return parsed
    except Exception as exc:
        logger.warning("PyBLØCK fetch failed (%s): %s", type(exc).__name__, exc)
        return None
