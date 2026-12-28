"""Discord Webhook and Resend Email dispatchers for the Arc Hash Index Weekly Survey."""

from __future__ import annotations

import logging
from typing import Any, Sequence

import httpx

from reports.render import DEFAULT_DASHBOARD_URL, _fmt_btc, _fmt_pct, _fmt_sats, _fmt_th, _fmt_usd, _regime_label
from reports.summary import WeeklySurveyReport

logger = logging.getLogger(__name__)

RESEND_EMAILS_API_URL = "https://api.resend.com/emails"


def _discord_embed_color(regime: str) -> int:
    if regime == "RENT_HASH":
        return 0x10B981  # Emerald
    if regime == "BUY_SPOT":
        return 0xF43F5E  # Rose
    return 0xE5A00D  # Amber


def build_discord_payload(
    report: WeeklySurveyReport,
    *,
    dashboard_url: str = DEFAULT_DASHBOARD_URL,
) -> dict[str, Any]:
    """Build a rich Discord Webhook embed payload (strictly within Discord size limits)."""
    date_range = (
        f"{report.period_start.strftime('%Y-%m-%d')} → {report.period_end.strftime('%Y-%m-%d')} UTC"
    )
    wow_p50 = (
        f"{report.delta_p50_sats:+,.0f} sats ({_fmt_pct(report.delta_p50_pct, signed=True)})"
        if report.delta_p50_sats is not None
        else "Week 1 baseline"
    )
    wow_util = (
        f"{report.delta_utilization_pct:+.2f} pp WoW"
        if report.delta_utilization_pct is not None
        else "Week 1 baseline"
    )

    recs_text = "\n".join(f"• {r}" for r in report.recommendations[:4])
    if len(recs_text) > 1000:
        recs_text = recs_text[:997] + "..."

    fields = [
        {
            "name": "P50 Median (WoW)",
            "value": f"**{_fmt_sats(report.p50)}**\n{wow_p50}",
            "inline": True,
        },
        {
            "name": "Network Yield / Ceiling",
            "value": f"Yield: {_fmt_sats(report.avg_network_yield_native)}\nCap (+20%): **{_fmt_sats(report.max_bid_ceiling_sats)}**",
            "inline": True,
        },
        {
            "name": "Utilization & Supply",
            "value": f"**{_fmt_pct(report.avg_utilization_pct, decimals=1)}** ({wow_util})\nAvail: {_fmt_th(report.avg_available_th)}",
            "inline": True,
        },
        {
            "name": "Percentiles (P10 / P25 / P75 / P90)",
            "value": (
                f"{_fmt_sats(report.p10)} · **{_fmt_sats(report.p25)}** · "
                f"{_fmt_sats(report.p75)} · {_fmt_sats(report.p90)}"
            ),
            "inline": False,
        },
        {
            "name": "Clearing Split (Avail vs. Rented)",
            "value": f"Avail P50: {_fmt_sats(report.rent_p50_available)} · Rented P50: {_fmt_sats(report.rent_p50_rented)}",
            "inline": True,
        },
        {
            "name": "Raw vs. Effective Spread",
            "value": (
                f"Raw: **{_fmt_pct(report.avg_raw_spread_pct, signed=True)}** · "
                f"Eff (3%/75%): **{_fmt_pct(report.avg_eff_spread_pct, signed=True)}**"
            ),
            "inline": True,
        },
        {
            "name": "24h Volume & Concentration",
            "value": (
                f"Rental: {_fmt_btc(report.avg_implied_vol_btc_24h)} ({_fmt_usd(report.avg_implied_vol_usd_24h, 0)}) · "
                f"Spot: {_fmt_btc(report.avg_spot_vol_btc_24h)} ({_fmt_usd(report.avg_spot_vol_usd_24h, 0)})\n"
                f"Top-5 Owners: {_fmt_pct(report.avg_owner_concentration_top5_pct, decimals=1)}"
            ),
            "inline": False,
        },
        {
            "name": "Arc Procurement Targets",
            "value": recs_text or "No recommendations generated.",
            "inline": False,
        },
    ]

    return {
        "username": "Arc Hash Index",
        "content": f"**Arc Hash Index — Weekly XBT (Blake2b) Survey** ({date_range})",
        "embeds": [
            {
                "title": f"Regime: {_regime_label(report.dominant_regime)}",
                "url": dashboard_url,
                "description": (
                    f"Window: **{date_range}** · `{report.chain_id}` · "
                    f"{report.snapshot_count:,} snapshots\n"
                    f"[Public Index]({dashboard_url}) · "
                    f"[Pro Calculator]({dashboard_url}/calculator) · "
                    f"[CSV Feed]({dashboard_url}/api/v1/arc-hash-index.csv)"
                ),
                "color": _discord_embed_color(report.dominant_regime),
                "fields": fields,
                "footer": {
                    "text": "ArcXBT · Decentralized Blake2b Hashrate Benchmark (v2.0)",
                },
            }
        ],
    }


def send_discord_webhook(
    webhook_url: str,
    report: WeeklySurveyReport,
    *,
    dashboard_url: str = DEFAULT_DASHBOARD_URL,
    client: httpx.Client | None = None,
    timeout: float = 15.0,
) -> dict[str, Any]:
    """Post the weekly market survey embed to a Discord Webhook URL."""
    if not webhook_url or not webhook_url.strip():
        raise ValueError("webhook_url is required")

    payload = build_discord_payload(report, dashboard_url=dashboard_url)
    owns_client = client is None
    http = client if client is not None else httpx.Client(timeout=timeout)
    try:
        resp = http.post(webhook_url.strip(), json=payload)
        resp.raise_for_status()
        logger.info("Discord weekly survey webhook delivered (HTTP %d)", resp.status_code)
        return {"ok": True, "status_code": resp.status_code}
    finally:
        if owns_client:
            http.close()


def send_resend_email(
    api_key: str,
    from_addr: str,
    to_addrs: Sequence[str],
    report: WeeklySurveyReport,
    html_body: str,
    text_body: str,
    *,
    client: httpx.Client | None = None,
    timeout: float = 15.0,
) -> dict[str, Any]:
    """Send the styled HTML + plain-text weekly survey via Resend REST API."""
    recipients = [addr.strip() for addr in to_addrs if addr and addr.strip()]
    if not api_key or not from_addr or not recipients:
        raise ValueError("api_key, from_addr, and at least one recipient are required")

    subject = (
        f"Arc Hash Index Weekly ({report.period_end.strftime('%b %d')}): "
        f"P50 {report.p50:,.0f} sats/TH/d · {_regime_label(report.dominant_regime)}"
    )
    payload = {
        "from": from_addr.strip(),
        "to": recipients,
        "subject": subject,
        "html": html_body,
        "text": text_body,
    }
    headers = {
        "Authorization": f"Bearer {api_key.strip()}",
        "Content-Type": "application/json",
    }

    owns_client = client is None
    http = client if client is not None else httpx.Client(timeout=timeout)
    try:
        resp = http.post(RESEND_EMAILS_API_URL, json=payload, headers=headers)
        resp.raise_for_status()
        data = resp.json() if resp.content else {}
        logger.info("Resend weekly survey email delivered to %d recipient(s)", len(recipients))
        return {"ok": True, "status_code": resp.status_code, "response": data}
    finally:
        if owns_client:
            http.close()
