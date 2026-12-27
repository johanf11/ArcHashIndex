"""Shared httpx client builder and exponential backoff retry helper."""

from __future__ import annotations

import logging
import random
import time
from typing import Any, Callable

import httpx

from collector.config import USER_AGENT

logger = logging.getLogger(__name__)

RETRYABLE_STATUS_CODES = frozenset({429, 500, 502, 503, 504})


def create_http_client(
    timeout_seconds: float = 15.0,
    transport: httpx.BaseTransport | None = None,
) -> httpx.Client:
    """Create a configured httpx.Client with polite timeouts and User-Agent."""
    timeout = httpx.Timeout(
        connect=5.0,
        read=timeout_seconds,
        write=10.0,
        pool=5.0,
    )
    return httpx.Client(
        timeout=timeout,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        follow_redirects=True,
        transport=transport,
    )


def _compute_retry_delay(
    attempt: int,
    base_backoff: float,
    response: httpx.Response | None = None,
) -> float:
    if response is not None and response.status_code == 429:
        retry_after = response.headers.get("Retry-After")
        if retry_after is not None:
            try:
                return max(0.0, float(retry_after))
            except ValueError:
                pass
    return base_backoff * (2**attempt) + random.uniform(0.0, 0.25)


def get_json_with_retry(
    client: httpx.Client,
    url: str,
    *,
    params: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    max_retries: int = 3,
    base_backoff: float = 0.75,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> Any:
    """Issue a GET request and return decoded JSON, retrying transient errors.

    Retries on timeouts, network/protocol errors, and HTTP 429/500/502/503/504.
    Non-retryable client errors (400, 401, 403, 404, etc.) raise immediately.
    """
    last_exc: Exception | None = None

    for attempt in range(max_retries + 1):
        try:
            response = client.get(url, params=params, headers=headers)
            if response.status_code in RETRYABLE_STATUS_CODES:
                if attempt < max_retries:
                    delay = _compute_retry_delay(attempt, base_backoff, response)
                    logger.warning(
                        "Retryable HTTP %s for %s (attempt %d/%d); sleeping %.2fs",
                        response.status_code,
                        url,
                        attempt + 1,
                        max_retries + 1,
                        delay,
                    )
                    sleep_fn(delay)
                    continue
            response.raise_for_status()
            return response.json()
        except httpx.HTTPStatusError as exc:
            # Non-retryable 4xx (or exhausted retryable status) fail immediately here
            if exc.response.status_code not in RETRYABLE_STATUS_CODES:
                raise
            last_exc = exc
        except (httpx.TimeoutException, httpx.NetworkError, httpx.RemoteProtocolError) as exc:
            last_exc = exc
            if attempt < max_retries:
                delay = _compute_retry_delay(attempt, base_backoff)
                logger.warning(
                    "Transient error %s for %s (attempt %d/%d); sleeping %.2fs",
                    type(exc).__name__,
                    url,
                    attempt + 1,
                    max_retries + 1,
                    delay,
                )
                sleep_fn(delay)
                continue
            raise

    if last_exc is not None:
        raise last_exc
    raise RuntimeError(f"Failed to fetch {url} after {max_retries + 1} attempts")
