"""Standalone CLI to generate & dispatch the Arc Hash Index Weekly Market Survey.

Usage:
  python -m reports.generate_weekly_survey --dry-run
  python -m reports.generate_weekly_survey --days 7 --output-dir reports/output --send-discord --send-email
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from supabase import create_client

from collector.config import PRIMARY_CHAIN_ID
from reports.dispatch import send_discord_webhook, send_resend_email
from reports.render import DEFAULT_DASHBOARD_URL, render_html, render_markdown
from reports.summary import compute_weekly_survey, fetch_window_snapshots

logger = logging.getLogger(__name__)


def _build_sample_rows(now_utc: datetime) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Deterministic sample snapshots used ONLY in --dry-run when Supabase creds are absent."""
    curr = [
        {
            "snapshot_ts": (now_utc - timedelta(days=i)).isoformat().replace("+00:00", "Z"),
            "chain_id": PRIMARY_CHAIN_ID,
            "schema_version": "v2.0",
            "rent_p10": 2650.0,
            "rent_p25": 2840.0,
            "rent_p50_median": 2955.0,
            "rent_p75": 3340.0,
            "rent_p90": 4120.0,
            "rent_mean_cap_weighted": 3180.0,
            "rent_p50_available": 3580.0,
            "rent_p50_rented": 2955.0,
            "total_listed_th": 37282.0,
            "available_th": 22521.0,
            "rented_th": 14761.0,
            "active_rigs_count": 1027,
            "utilization_pct": 39.59,
            "avg_delivery_eff_pct": 84.8,
            "avg_rpi_score": 97.4,
            "network_yield_native": 3828.0,
            "arb_spread_pct_p50": 29.55,
            "arb_spread_pct_eff_p50": -5.67,
            "max_bid_ceiling": 4593.6,
            "regime_signal": "NEUTRAL",
            "btc_usd": 49637.0,
            "xbt_usd": 168.91,
            "xbt_btc_spot": 0.00340292,
            "xbt_difficulty": 5588258188.78,
            "xbt_block_reward": 3.125,
            "th_per_xbt_day": 88.894,
            "breakeven_xbt_btc_p50": 0.0036075,
            "breakeven_xbt_usd_p50": 179.07,
            "provider_count": 1,
            "unique_owners_count": 296,
            "owner_concentration_top5_pct": 62.83,
            "newly_rented_th": 96.01,
            "newly_rented_rigs_count": 17,
            "released_th": 112.4,
            "turnover_rate_pct": 1.59,
            "implied_vol_btc_24h": 0.4362,
            "implied_vol_usd_24h": 21651.0,
            "spot_vol_btc_24h": 7.2336,
            "spot_vol_usd_24h": 359050.0,
        }
        for i in range(7)
    ]
    prior = [
        {
            **curr[0],
            "snapshot_ts": (now_utc - timedelta(days=7 + i)).isoformat().replace("+00:00", "Z"),
            "rent_p50_median": 3020.0,
            "utilization_pct": 42.1,
            "available_th": 21400.0,
        }
        for i in range(7)
    ]
    return curr, prior


def run_weekly_survey(
    *,
    days: int = 7,
    output_dir: str | Path = "reports/output",
    dry_run: bool = False,
    send_discord: bool = False,
    send_email: bool = False,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Generate Markdown + HTML weekly reports and optionally dispatch to Discord / Email."""
    load_dotenv(override=False)
    load_dotenv(dotenv_path=Path("collector/.env"), override=False)

    end_ts = (now_utc or datetime.now(timezone.utc)).astimezone(timezone.utc)
    start_ts = end_ts - timedelta(days=days)
    prior_start_ts = start_ts - timedelta(days=days)

    supabase_url = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL")
    service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    dashboard_url = (os.getenv("NEXT_PUBLIC_SITE_URL") or DEFAULT_DASHBOARD_URL).rstrip("/")

    used_sample_data = False
    if supabase_url and service_key:
        client = create_client(supabase_url, service_key)
        curr_rows = fetch_window_snapshots(client, start_ts=start_ts, end_ts=end_ts)
        prior_rows = fetch_window_snapshots(client, start_ts=prior_start_ts, end_ts=start_ts)
    elif dry_run:
        logger.warning(
            "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set; using deterministic sample data for --dry-run"
        )
        curr_rows, prior_rows = _build_sample_rows(end_ts)
        used_sample_data = True
    else:
        raise RuntimeError(
            "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (or pass --dry-run for local preview)."
        )

    report = compute_weekly_survey(
        curr_rows,
        prior_rows,
        period_start=start_ts,
        period_end=end_ts,
        days=days,
    )
    if report is None:
        raise RuntimeError(f"No valid {PRIMARY_CHAIN_ID} snapshots found in the last {days} days.")

    md_text = render_markdown(report, dashboard_url=dashboard_url)
    html_text = render_html(report, dashboard_url=dashboard_url)

    out_path = Path(output_dir)
    out_path.mkdir(parents=True, exist_ok=True)
    slug = f"arc-hash-weekly-{end_ts.strftime('%Y-%m-%d')}"
    md_file = out_path / f"{slug}.md"
    html_file = out_path / f"{slug}.html"
    md_file.write_text(md_text, encoding="utf-8")
    html_file.write_text(html_text, encoding="utf-8")
    logger.info("Wrote weekly survey artifacts: %s and %s", md_file, html_file)

    dispatch_status: dict[str, Any] = {"discord": "skipped", "email": "skipped"}

    if send_discord and not dry_run:
        webhook_url = os.getenv("DISCORD_WEBHOOK_URL", "").strip()
        if webhook_url:
            dispatch_status["discord"] = send_discord_webhook(
                webhook_url, report, dashboard_url=dashboard_url
            )
        else:
            logger.info("DISCORD_WEBHOOK_URL not configured; skipping Discord dispatch")
            dispatch_status["discord"] = "unconfigured"

    if send_email and not dry_run:
        resend_key = os.getenv("RESEND_API_KEY", "").strip()
        from_addr = os.getenv("REPORT_EMAIL_FROM", "").strip()
        to_raw = os.getenv("REPORT_EMAIL_TO", "").strip()
        recipients = [addr.strip() for addr in to_raw.split(",") if addr.strip()]
        if resend_key and from_addr and recipients:
            dispatch_status["email"] = send_resend_email(
                resend_key, from_addr, recipients, report, html_text, md_text
            )
        else:
            logger.info("RESEND_API_KEY / REPORT_EMAIL_FROM / REPORT_EMAIL_TO not configured; skipping Email dispatch")
            dispatch_status["email"] = "unconfigured"

    return {
        "ok": True,
        "dry_run": dry_run,
        "used_sample_data": used_sample_data,
        "markdown_path": str(md_file),
        "html_path": str(html_file),
        "dispatch": dispatch_status,
        "summary": report.to_dict(),
    }


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Generate and optionally distribute the Arc Hash Index Weekly Survey (xbt_blake2b)."
    )
    parser.add_argument("--days", type=int, default=7, help="Lookback window in days (default: 7)")
    parser.add_argument(
        "--output-dir",
        default="reports/output",
        help="Directory for generated .md and .html reports (default: reports/output)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Generate Markdown/HTML locally without sending Discord or Email notifications",
    )
    parser.add_argument(
        "--send-discord",
        action="store_true",
        help="Post the weekly embed to DISCORD_WEBHOOK_URL (skipped on --dry-run)",
    )
    parser.add_argument(
        "--send-email",
        action="store_true",
        help="Send the styled HTML digest via Resend (skipped on --dry-run)",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(
        level=os.getenv("LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    args = build_arg_parser().parse_args(argv)
    result = run_weekly_survey(
        days=max(1, args.days),
        output_dir=args.output_dir,
        dry_run=args.dry_run,
        send_discord=args.send_discord,
        send_email=args.send_email,
    )
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
