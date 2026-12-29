"""15-minute XBT (Blake2b) treasury payment watcher for Pro sat pass whitelisting."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

import httpx

from collector.config import DEFAULT_TENANT_ID
from collector.http_client import get_json_with_retry

logger = logging.getLogger(__name__)

# XBT-denominated sat pass tiers (default reference $175/XBT: $35=20M sats, $90=51.43M sats)
DEFAULT_XBT_USD_REFERENCE = 175.0
PASS_TIERS_SATS: tuple[tuple[int, int], ...] = (
    (51_430_000, 90),  # 3-Month Pass ($90 / $175 * 1e8 rounded to 5k)
    (20_000_000, 30),  # 1-Month Pass ($35 / $175 * 1e8 rounded to 5k)
)


def compute_xbt_pass_tiers_sats(
    avg_xbt_usd_30d: float = DEFAULT_XBT_USD_REFERENCE,
    *,
    phase: str = "founding",
) -> tuple[tuple[int, int], ...]:
    """Compute descending (min_xbt_sats, duration_days) tiers from 30d avg XBT/USD."""
    ref = avg_xbt_usd_30d if avg_xbt_usd_30d > 0 else DEFAULT_XBT_USD_REFERENCE
    anchors = (
        ((90.0, 90), (35.0, 30))
        if phase != "standard"
        else ((210.0, 180), (120.0, 90), (50.0, 30))
    )
    tiers: list[tuple[int, int]] = []
    for usd_anchor, days in anchors:
        raw_sats = (usd_anchor / ref) * 100_000_000.0
        rounded = int(round(raw_sats / 5000.0) * 5000)
        tiers.append((rounded, days))
    return tuple(tiers)


@dataclass(frozen=True)
class QualifyingPayment:
    txid: str
    sender_address: str
    paid_sats: int
    duration_days: int


def is_placeholder_address(address: str | None) -> bool:
    if not address:
        return True
    trimmed = address.strip()
    return not trimmed or "placeholder" in trimmed.lower()


def resolve_pass_duration_days(
    paid_sats: int,
    tiers: tuple[tuple[int, int], ...] = PASS_TIERS_SATS,
) -> int | None:
    """Map an incoming XBT payment in sats to pass duration days, or None if below minimum."""
    if paid_sats <= 0:
        return None
    for min_sats, days in tiers:
        if paid_sats >= min_sats:
            return days
    return None


def _extract_sender_address(tx: dict[str, Any], treasury_address: str) -> str | None:
    """Extract the primary non-treasury sender address from Esplora vin[].prevout."""
    vins = tx.get("vin")
    if not isinstance(vins, list):
        return None
    for vin in vins:
        if not isinstance(vin, dict):
            continue
        prevout = vin.get("prevout")
        if not isinstance(prevout, dict):
            continue
        addr = prevout.get("scriptpubkey_address")
        if isinstance(addr, str):
            trimmed = addr.strip()
            if trimmed and trimmed != treasury_address:
                return trimmed
    return None


def extract_qualifying_payments(
    txs: list[dict[str, Any]],
    treasury_address: str,
) -> list[QualifyingPayment]:
    """Parse Esplora/Mempool address transactions into qualifying sat pass payments."""
    target = treasury_address.strip()
    qualifying: list[QualifyingPayment] = []

    for tx in txs:
        if not isinstance(tx, dict):
            continue
        txid = tx.get("txid")
        if not isinstance(txid, str) or len(txid.strip()) != 64:
            continue
        vouts = tx.get("vout")
        if not isinstance(vouts, list):
            continue

        paid_sats = 0
        for out in vouts:
            if not isinstance(out, dict):
                continue
            addr = out.get("scriptpubkey_address")
            if isinstance(addr, str) and addr.strip() == target:
                try:
                    val = int(round(float(out.get("value", 0))))
                except (TypeError, ValueError):
                    val = 0
                if val > 0:
                    paid_sats += val

        duration_days = resolve_pass_duration_days(paid_sats)
        if duration_days is None:
            continue

        sender = _extract_sender_address(tx, target)
        if not sender:
            continue

        qualifying.append(
            QualifyingPayment(
                txid=txid.strip().lower(),
                sender_address=sender,
                paid_sats=paid_sats,
                duration_days=duration_days,
            )
        )

    return qualifying


def sync_treasury_payments(
    client: httpx.Client,
    *,
    treasury_address: str | None,
    explorer_api_base: str,
    repository: Any | None,
    tenant_id: str = DEFAULT_TENANT_ID,
    dry_run: bool = False,
    max_retries: int = 3,
) -> dict[str, Any]:
    """Poll the XBT treasury address and auto-whitelist qualifying senders into pro_subscriptions."""
    if is_placeholder_address(treasury_address):
        return {"enabled": False, "reason": "treasury_address_unconfigured"}

    assert treasury_address is not None
    base = explorer_api_base.rstrip("/")
    url = f"{base}/address/{treasury_address.strip()}/txs"

    payload = get_json_with_retry(client, url, max_retries=max_retries)
    if not isinstance(payload, list):
        return {"enabled": True, "ok": False, "error": "Unexpected non-list explorer response"}

    payments = extract_qualifying_payments(payload, treasury_address)
    whitelisted = 0
    skipped_existing = 0

    for payment in payments:
        if dry_run or repository is None:
            continue
        created = repository.grant_pro_subscription_if_new(
            xbt_address=payment.sender_address,
            payment_txid=payment.txid,
            duration_days=payment.duration_days,
            tenant_id=tenant_id,
        )
        if created:
            whitelisted += 1
        else:
            skipped_existing += 1

    logger.info(
        "Payment watcher: checked=%d qualifying=%d whitelisted=%d skipped_existing=%d",
        len(payload),
        len(payments),
        whitelisted,
        skipped_existing,
    )
    return {
        "enabled": True,
        "ok": True,
        "txs_checked": len(payload),
        "qualifying": len(payments),
        "whitelisted": whitelisted,
        "skipped_existing": skipped_existing,
    }
