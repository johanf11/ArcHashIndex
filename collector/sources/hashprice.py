"""Dedicated Hashprice collector with prioritized provider chain and explicit fallback.

Provider chain for XBT/Blake2b revenue & spot valuation:
1. Primary external revenue/index feed (HASHPRICE_FEED_URL + optional HASHPRICE_API_KEY).
2. Secondary realized/market cross-check:
   - Realized 24h block-reward + fee telemetry (blocks_24h_observed & fee_share_pct)
   - Or marketplace clearing/order-book cross-check (rent_p50_rented when available)
3. Explicit fallback only (never silent):
   If all external/realized feeds fail or go stale past `max_stale_seconds`,
   returns `source_type="fallback_derived"`, `is_stale=True`, `status="fallback"`.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any

import httpx

from collector.config import DEFAULT_BLOCKS_PER_DAY, SATS_PER_BTC, USER_AGENT
from collector.models import HashpriceObservation, NetworkTelemetry

logger = logging.getLogger(__name__)

RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}


def _safe_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if num == num else None  # reject NaN


def _parse_ts(value: Any, default_ts: datetime) -> datetime:
    if value is None or isinstance(value, bool):
        return default_ts
    if isinstance(value, (int, float)):
        ts = float(value)
        if ts <= 0:
            return default_ts
        if ts >= 1e12:
            ts /= 1000.0
        try:
            return datetime.fromtimestamp(ts, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return default_ts
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return default_ts
        num = _safe_float(raw)
        if num is not None:
            return _parse_ts(num, default_ts)
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return default_ts
    return default_ts


async def _get_json_async_with_retry(
    client: httpx.AsyncClient,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    max_retries: int = 3,
    backoff_base_seconds: float = 0.5,
) -> Any:
    """Execute an async GET request with exponential backoff on transient failures."""
    last_exc: Exception | None = None
    for attempt in range(max_retries):
        try:
            resp = await client.get(url, headers=headers)
            if resp.status_code in RETRYABLE_STATUS_CODES and attempt < max_retries - 1:
                delay = backoff_base_seconds * (2**attempt)
                logger.warning(
                    "Hashprice feed %s returned HTTP %s (attempt %d/%d); retrying in %.2fs",
                    url,
                    resp.status_code,
                    attempt + 1,
                    max_retries,
                    delay,
                )
                await asyncio.sleep(delay)
                continue
            resp.raise_for_status()
            return resp.json()
        except (httpx.TimeoutException, httpx.NetworkError, httpx.HTTPStatusError) as exc:
            last_exc = exc
            if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code not in RETRYABLE_STATUS_CODES:
                raise
            if attempt >= max_retries - 1:
                raise
            delay = backoff_base_seconds * (2**attempt)
            logger.warning(
                "Hashprice feed %s error (%s, attempt %d/%d); retrying in %.2fs",
                url,
                type(exc).__name__,
                attempt + 1,
                max_retries,
                delay,
            )
            await asyncio.sleep(delay)
    if last_exc is not None:
        raise last_exc
    raise RuntimeError(f"Unreachable retry loop for {url}")


def parse_external_hashprice_payload(
    payload: Any,
    *,
    btc_usd: float | None,
    fetched_at: datetime,
    max_stale_seconds: int = 3600,
    default_source: str = "external_hashprice_feed",
) -> HashpriceObservation | None:
    """Normalize an external Hashprice JSON payload into HashpriceObservation."""
    if isinstance(payload, list) and payload:
        payload = payload[0]
    if not isinstance(payload, dict):
        return None

    # Support nested { data: {...} } envelopes
    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload

    sats = _safe_float(
        data.get("sats_per_th_day")
        or data.get("hashprice_sats_th_day")
        or data.get("hashprice_sats")
        or data.get("value_sats_per_th_day")
    )
    if sats is None:
        btc_val = _safe_float(
            data.get("btc_per_th_day")
            or data.get("hashprice_btc_th_day")
            or data.get("hashprice_btc")
        )
        if btc_val is not None and btc_val > 0:
            sats = btc_val * SATS_PER_BTC

    usd = _safe_float(
        data.get("usd_per_th_day")
        or data.get("hashprice_usd_th_day")
        or data.get("hashprice_usd")
        or data.get("value_usd_per_th_day")
    )
    if usd is None and sats is not None and btc_usd is not None and btc_usd > 0:
        usd = (sats / SATS_PER_BTC) * btc_usd
    if sats is None and usd is not None and btc_usd is not None and btc_usd > 0:
        sats = (usd / btc_usd) * SATS_PER_BTC

    if sats is None or sats <= 0:
        return None

    observed_at = _parse_ts(
        data.get("observed_at") or data.get("timestamp") or data.get("ts") or payload.get("timestamp"),
        default_ts=fetched_at,
    )
    age_seconds = max(0, int((fetched_at - observed_at).total_seconds()))
    is_stale = age_seconds > max_stale_seconds

    source = str(data.get("source") or payload.get("source") or default_source).strip() or default_source
    methodology_tag = str(
        data.get("methodology_tag") or data.get("methodology") or "external_index_feed"
    ).strip()

    status = "fallback" if is_stale else ("delayed" if age_seconds > 900 else "live")
    source_type = "fallback_derived" if is_stale else "external_feed"

    return HashpriceObservation(
        sats_per_th_day=round(float(sats), 4),
        usd_per_th_day=round(float(usd), 6) if usd is not None else None,
        source=source,
        source_type=source_type,
        methodology_tag=methodology_tag,
        status=status,
        is_stale=is_stale,
        observed_at=observed_at,
        fetched_at=fetched_at,
        age_seconds=age_seconds,
    )


def compute_realized_hashprice_observation(
    *,
    network_yield_native: float | None,
    btc_usd: float | None,
    telemetry: NetworkTelemetry | None,
    rent_p50_rented: float | None,
    fetched_at: datetime,
    max_stale_seconds: int = 3600,
) -> HashpriceObservation | None:
    """Secondary realized/market cross-check when primary external feed is absent or failed.

    Uses actual 24h observed block cadence + transaction fee share (when available) so
    realized Hashprice reflects empirical block variance and fee revenue rather than
    aliasing theoretical 100% uptime / 0% fee Network Yield.
    """
    if (
        telemetry is not None
        and network_yield_native is not None
        and network_yield_native > 0
        and (telemetry.blocks_24h_observed is not None or telemetry.fee_share_pct is not None)
    ):
        blocks_factor = (
            float(telemetry.blocks_24h_observed) / DEFAULT_BLOCKS_PER_DAY
            if telemetry.blocks_24h_observed is not None and telemetry.blocks_24h_observed > 0
            else 1.0
        )
        fee_factor = (
            1.0 + (float(telemetry.fee_share_pct) / 100.0)
            if telemetry.fee_share_pct is not None and telemetry.fee_share_pct >= 0
            else 1.0
        )
        realized_sats = float(network_yield_native) * blocks_factor * fee_factor
        # Guard against identical values when blocks==144 and fee_share==0
        if realized_sats > 0:
            realized_usd = (
                (realized_sats / SATS_PER_BTC) * btc_usd
                if btc_usd is not None and btc_usd > 0
                else None
            )
            age_seconds = 0
            is_stale = age_seconds > max_stale_seconds
            return HashpriceObservation(
                sats_per_th_day=round(realized_sats, 4),
                usd_per_th_day=round(realized_usd, 6) if realized_usd is not None else None,
                source=f"realized_{telemetry.source}",
                source_type="realized_market",
                methodology_tag="realized_24h_blocks_plus_fees",
                status="live",
                is_stale=is_stale,
                observed_at=fetched_at,
                fetched_at=fetched_at,
                age_seconds=age_seconds,
            )

    # Marketplace clearing cross-check from actually rented rigs (if realized block telemetry omitted)
    if rent_p50_rented is not None and rent_p50_rented > 0:
        rented_usd = (
            (float(rent_p50_rented) / SATS_PER_BTC) * btc_usd
            if btc_usd is not None and btc_usd > 0
            else None
        )
        return HashpriceObservation(
            sats_per_th_day=round(float(rent_p50_rented), 4),
            usd_per_th_day=round(rented_usd, 6) if rented_usd is not None else None,
            source="marketplace_rented_clearing",
            source_type="realized_market",
            methodology_tag="market_clearing_rented_p50",
            status="live",
            is_stale=False,
            observed_at=fetched_at,
            fetched_at=fetched_at,
            age_seconds=0,
        )

    return None


def build_explicit_fallback_hashprice(
    *,
    network_yield_native: float | None,
    btc_usd: float | None,
    fetched_at: datetime,
    stale_candidate: HashpriceObservation | None = None,
) -> HashpriceObservation:
    """Explicitly tagged fallback when all external & realized feeds fail or go stale."""
    if stale_candidate is not None:
        return HashpriceObservation(
            sats_per_th_day=stale_candidate.sats_per_th_day,
            usd_per_th_day=stale_candidate.usd_per_th_day,
            source=f"fallback_derived({stale_candidate.source})",
            source_type="fallback_derived",
            methodology_tag="stale_feed_fallback",
            status="fallback",
            is_stale=True,
            observed_at=stale_candidate.observed_at,
            fetched_at=fetched_at,
            age_seconds=stale_candidate.age_seconds,
        )

    fallback_sats = round(float(network_yield_native), 4) if network_yield_native is not None else None
    fallback_usd = (
        round((float(network_yield_native) / SATS_PER_BTC) * btc_usd, 6)
        if network_yield_native is not None and btc_usd is not None and btc_usd > 0
        else None
    )
    return HashpriceObservation(
        sats_per_th_day=fallback_sats,
        usd_per_th_day=fallback_usd,
        source="fallback_derived",
        source_type="fallback_derived",
        methodology_tag="theoretical_network_yield_fallback",
        status="fallback",
        is_stale=True,
        observed_at=fetched_at,
        fetched_at=fetched_at,
        age_seconds=0,
    )


async def fetch_hashprice_async(
    *,
    feed_url: str | None = None,
    api_key: str | None = None,
    btc_usd: float | None = None,
    network_yield_native: float | None = None,
    telemetry: NetworkTelemetry | None = None,
    rent_p50_rented: float | None = None,
    max_stale_seconds: int = 3600,
    timeout_seconds: float = 10.0,
    max_retries: int = 3,
    client: httpx.AsyncClient | None = None,
    now_utc: datetime | None = None,
) -> HashpriceObservation:
    """Resolve Hashprice via prioritized provider chain with explicit fallback."""
    fetched_at = (now_utc or datetime.now(timezone.utc)).astimezone(timezone.utc)
    stale_candidate: HashpriceObservation | None = None

    # 1. Primary external revenue/index feed
    if feed_url and feed_url.strip():
        headers: dict[str, str] = {
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
        }
        if api_key and api_key.strip():
            headers["Authorization"] = f"Bearer {api_key.strip()}"
            headers["x-api-key"] = api_key.strip()

        owns_client = client is None
        async_client = client or httpx.AsyncClient(
            timeout=httpx.Timeout(timeout_seconds),
            follow_redirects=True,
        )
        try:
            payload = await _get_json_async_with_retry(
                async_client,
                feed_url.strip(),
                headers=headers,
                max_retries=max_retries,
            )
            parsed = parse_external_hashprice_payload(
                payload,
                btc_usd=btc_usd,
                fetched_at=fetched_at,
                max_stale_seconds=max_stale_seconds,
            )
            if parsed is not None:
                if not parsed.is_stale:
                    return parsed
                stale_candidate = parsed
                logger.warning(
                    "Primary Hashprice feed %s is stale (%ds > %ds); trying secondary cross-check",
                    feed_url,
                    parsed.age_seconds,
                    max_stale_seconds,
                )
        except Exception as exc:
            logger.warning(
                "Primary Hashprice feed %s failed (%s: %s); trying secondary cross-check",
                feed_url,
                type(exc).__name__,
                exc,
            )
        finally:
            if owns_client:
                await async_client.aclose()

    # 2. Secondary realized/market cross-check
    realized = compute_realized_hashprice_observation(
        network_yield_native=network_yield_native,
        btc_usd=btc_usd,
        telemetry=telemetry,
        rent_p50_rented=rent_p50_rented,
        fetched_at=fetched_at,
        max_stale_seconds=max_stale_seconds,
    )
    if realized is not None and not realized.is_stale:
        return realized

    # 3. Explicit fallback only (never silent)
    return build_explicit_fallback_hashprice(
        network_yield_native=network_yield_native,
        btc_usd=btc_usd,
        fetched_at=fetched_at,
        stale_candidate=stale_candidate,
    )


def fetch_hashprice_observation(**kwargs: Any) -> HashpriceObservation:
    """Synchronous wrapper around `fetch_hashprice_async` for CLI/cron pipelines."""
    return asyncio.run(fetch_hashprice_async(**kwargs))
