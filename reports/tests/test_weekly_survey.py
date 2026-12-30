"""Unit tests for the Arc Hash Index Weekly Survey generator & dispatchers."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest
import respx

from reports.dispatch import RESEND_EMAILS_API_URL, build_discord_payload, send_discord_webhook, send_resend_email
from reports.generate_weekly_survey import run_weekly_survey
from reports.render import render_html, render_markdown
from reports.summary import compute_weekly_survey

NOW = datetime(2026, 12, 28, 13, 0, 0, tzinfo=timezone.utc)


def _row(
    ts: datetime,
    *,
    p50: float = 2955.0,
    p25: float = 2840.0,
    p10: float = 2650.0,
    p75: float = 3340.0,
    p90: float = 4120.0,
    util: float = 40.0,
    avail_th: float = 22000.0,
    listed_th: float = 37000.0,
    regime: str = "NEUTRAL",
    eff_spread: float = -5.67,
    raw_spread: float = 29.55,
    newly_rented_th: float = 100.0,
    newly_rented_rigs: int = 12,
    released_th: float = 80.0,
) -> dict:
    return {
        "snapshot_ts": ts.isoformat().replace("+00:00", "Z"),
        "chain_id": "xbt_blake2b",
        "schema_version": "v2.0",
        "rent_p10": p10,
        "rent_p25": p25,
        "rent_p50_median": p50,
        "rent_p75": p75,
        "rent_p90": p90,
        "rent_mean_cap_weighted": p50 + 200.0,
        "rent_p50_available": 3580.0,
        "rent_p50_rented": p50,
        "total_listed_th": listed_th,
        "available_th": avail_th,
        "rented_th": listed_th - avail_th,
        "active_rigs_count": 1020,
        "utilization_pct": util,
        "avg_delivery_eff_pct": 85.0,
        "avg_rpi_score": 97.5,
        "network_yield_native": 3828.0,
        "arb_spread_pct_p50": raw_spread,
        "arb_spread_pct_eff_p50": eff_spread,
        "max_bid_ceiling": 4593.6,
        "regime_signal": regime,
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
        "owner_concentration_top5_pct": 62.8,
        "newly_rented_th": newly_rented_th,
        "newly_rented_rigs_count": newly_rented_rigs,
        "released_th": released_th,
        "turnover_rate_pct": 1.6,
        "implied_vol_btc_24h": 0.436,
        "implied_vol_usd_24h": 21650.0,
        "spot_vol_btc_24h": 7.23,
        "spot_vol_usd_24h": 359000.0,
    }


def test_compute_weekly_survey_wow_deltas_and_cold_start() -> None:
    curr = [
        _row(NOW - timedelta(days=2), p50=2900.0, util=38.0, avail_th=23000.0, newly_rented_th=100.0, newly_rented_rigs=10),
        _row(NOW - timedelta(days=1), p50=3000.0, util=42.0, avail_th=21000.0, newly_rented_th=150.0, newly_rented_rigs=15),
    ]
    prior = [
        _row(NOW - timedelta(days=9), p50=2500.0, util=50.0, avail_th=18000.0),
        _row(NOW - timedelta(days=8), p50=2500.0, util=50.0, avail_th=18000.0),
    ]

    report = compute_weekly_survey(curr, prior, period_start=NOW - timedelta(days=7), period_end=NOW)
    assert report is not None
    assert report.p50 == pytest.approx(2950.0)
    assert report.prev_p50 == pytest.approx(2500.0)
    assert report.delta_p50_sats == pytest.approx(450.0)
    assert report.delta_p50_pct == pytest.approx(18.0)
    assert report.avg_utilization_pct == pytest.approx(40.0)
    assert report.delta_utilization_pct == pytest.approx(-10.0)
    assert report.total_newly_rented_th == pytest.approx(250.0)
    assert report.total_newly_rented_rigs == 25
    assert report.dominant_regime == "NEUTRAL"
    assert report.max_bid_ceiling_sats == pytest.approx(4593.6)
    assert len(report.recommendations) >= 3

    # Week 1 cold start (no prior rows) must return None deltas cleanly
    cold = compute_weekly_survey(curr, [], period_start=NOW - timedelta(days=7), period_end=NOW)
    assert cold is not None
    assert cold.delta_p50_sats is None
    assert cold.delta_p50_pct is None
    assert cold.delta_utilization_pct is None
    assert compute_weekly_survey([], []) is None


def test_render_markdown_and_html_contain_key_sections() -> None:
    report = compute_weekly_survey(
        [_row(NOW - timedelta(hours=1), regime="RENT_HASH", eff_spread=18.5)],
        [_row(NOW - timedelta(days=8), p50=3100.0)],
        period_start=NOW - timedelta(days=7),
        period_end=NOW,
    )
    assert report is not None

    md = render_markdown(report)
    assert "# Arc Hash Index — Weekly XBT (Blake2b) Market Survey" in md
    assert "PROFITABLE TO RENT (RENT HASH)" in md
    assert "2,955 sats/TH/d" in md
    assert "3,580 sats/TH/d" in md
    assert "62.8%" in md

    html_doc = render_html(report)
    assert "<!DOCTYPE html>" in html_doc
    assert "Arc Hash Index" in html_doc
    assert "ArcXBT &middot; Weekly Blake2b Survey" in html_doc
    assert "PROFITABLE TO RENT (RENT HASH)" in html_doc
    assert "4,594" in html_doc


@respx.mock
def test_discord_webhook_and_resend_email_dispatch() -> None:
    report = compute_weekly_survey(
        [_row(NOW - timedelta(hours=1), regime="BUY_SPOT", eff_spread=-18.4)],
        [],
        period_start=NOW - timedelta(days=7),
        period_end=NOW,
    )
    assert report is not None

    payload = build_discord_payload(report)
    assert payload["embeds"][0]["color"] == 0xF43F5E
    assert len(payload["embeds"][0]["fields"]) == 8

    webhook_url = "https://discord.com/api/webhooks/123456/secret-token"
    discord_route = respx.post(webhook_url).mock(return_value=httpx.Response(204))
    resend_route = respx.post(RESEND_EMAILS_API_URL).mock(
        return_value=httpx.Response(200, json={"id": "email_123"})
    )

    with httpx.Client() as client:
        d_res = send_discord_webhook(webhook_url, report, client=client)
        e_res = send_resend_email(
            "re_test_key",
            "Arc Hash Index <index@arcxbt.net>",
            ["ops@arcxbt.net"],
            report,
            render_html(report),
            render_markdown(report),
            client=client,
        )

    assert d_res["ok"] is True
    assert discord_route.called
    assert e_res["ok"] is True
    assert e_res["response"]["id"] == "email_123"
    assert resend_route.called


def test_cli_dry_run_writes_markdown_and_html_without_dispatch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("NEXT_PUBLIC_SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    monkeypatch.setenv("DISCORD_WEBHOOK_URL", "https://discord.com/api/webhooks/should-not-fire")

    result = run_weekly_survey(
        days=7,
        output_dir=tmp_path,
        dry_run=True,
        send_discord=True,
        send_email=True,
        now_utc=NOW,
    )
    assert result["ok"] is True
    assert result["dry_run"] is True
    assert result["used_sample_data"] is True
    assert result["dispatch"] == {"discord": "skipped", "email": "skipped"}
    assert Path(result["markdown_path"]).exists()
    assert Path(result["html_path"]).exists()
