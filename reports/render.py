"""Markdown and email-ready HTML renderers for the Arc Hash Index Weekly Survey."""

from __future__ import annotations

import html

from reports.summary import WeeklySurveyReport

DEFAULT_DASHBOARD_URL = "https://arc-hash-index.vercel.app"


def _fmt_sats(val: float | None) -> str:
    return f"{val:,.0f} sats/TH/d" if val is not None else "—"


def _fmt_btc(val: float | None, decimals: int = 4) -> str:
    return f"{val:,.{decimals}f} BTC" if val is not None else "—"


def _fmt_usd(val: float | None, decimals: int = 2) -> str:
    return f"${val:,.{decimals}f}" if val is not None else "—"


def _fmt_pct(val: float | None, signed: bool = False, decimals: int = 2) -> str:
    if val is None:
        return "—"
    sign = "+" if signed and val > 0 else ""
    return f"{sign}{val:.{decimals}f}%"


def _fmt_th(val: float | None) -> str:
    if val is None:
        return "—"
    if val >= 1000.0:
        return f"{val / 1000.0:,.2f} PH/s"
    return f"{val:,.2f} TH/s"


def _regime_label(regime: str) -> str:
    return {
        "RENT_HASH": "PROFITABLE TO RENT (RENT HASH)",
        "BUY_SPOT": "BELOW BREAK-EVEN (BUY SPOT)",
        "NEUTRAL": "NEUTRAL ZONE",
    }.get(regime, regime)


def _regime_colors(regime: str) -> tuple[str, str, str]:
    """Return (bg_hex, border_hex, text_hex) for email-safe HTML badges."""
    if regime == "RENT_HASH":
        return ("#ecfdf5", "#a7f3d0", "#047857")
    if regime == "BUY_SPOT":
        return ("#fff1f2", "#fecdd3", "#be123c")
    return ("#fffbeb", "#fde68a", "#b45309")


def render_markdown(
    report: WeeklySurveyReport,
    *,
    dashboard_url: str = DEFAULT_DASHBOARD_URL,
) -> str:
    """Render the weekly market survey digest as clean GitHub/Substack/Discord-ready Markdown."""
    date_range = (
        f"{report.period_start.strftime('%Y-%m-%d')} → {report.period_end.strftime('%Y-%m-%d')} UTC"
    )
    wow_p50 = (
        f"{report.delta_p50_sats:+,.0f} sats ({_fmt_pct(report.delta_p50_pct, signed=True)})"
        if report.delta_p50_sats is not None
        else "N/A (Week 1 baseline)"
    )
    wow_util = (
        f"{report.delta_utilization_pct:+.2f} pp"
        if report.delta_utilization_pct is not None
        else "N/A (Week 1 baseline)"
    )

    lines = [
        f"# Arc Hash Index — Weekly XBT (Blake2b) Market Survey",
        f"**Window:** {date_range} · **Chain:** `{report.chain_id}` · **Snapshots:** {report.snapshot_count:,}",
        f"**Dominant Regime:** `{_regime_label(report.dominant_regime)}`",
        "",
        "## 1. Headline Benchmarks & Week-over-Week Deltas",
        "",
        "| Metric | Current Window | WoW Delta |",
        "| --- | ---: | ---: |",
        f"| **P50 Median Clearing Rate** | {_fmt_sats(report.p50)} | {wow_p50} |",
        f"| **Intrinsic Network Yield** | {_fmt_sats(report.avg_network_yield_native)} | — |",
        f"| **Avg Utilization %** | {_fmt_pct(report.avg_utilization_pct, decimals=1)} | {wow_util} |",
        f"| **Available Capacity** | {_fmt_th(report.avg_available_th)} | {_fmt_pct(report.delta_available_th_pct, signed=True)} |",
        f"| **Raw Arb Spread (0% fee, 100% eff)** | {_fmt_pct(report.avg_raw_spread_pct, signed=True)} | — |",
        f"| **Effective Arb Spread (3% fee, 75% eff)** | {_fmt_pct(report.avg_eff_spread_pct, signed=True)} | — |",
        "",
        "## 2. Percentile Distribution & Bid-Ask Split",
        "",
        "| P10 | P25 (Bargain) | P50 (Median) | P75 | P90 | Cap-Weighted Mean |",
        "| ---: | ---: | ---: | ---: | ---: | ---: |",
        (
            f"| {_fmt_sats(report.p10)} | {_fmt_sats(report.p25)} | **{_fmt_sats(report.p50)}** "
            f"| {_fmt_sats(report.p75)} | {_fmt_sats(report.p90)} | {_fmt_sats(report.cap_weighted_mean)} |"
        ),
        "",
        f"- **Available Asks Median (`rent_p50_available`):** {_fmt_sats(report.rent_p50_available)}",
        f"- **Active Rented Clearing Median (`rent_p50_rented`):** {_fmt_sats(report.rent_p50_rented)}",
        f"- **Target Max Bid Ceiling (Yield × 1.20):** {_fmt_sats(report.max_bid_ceiling_sats)}",
        f"- **Effective Break-Even (3% fee / 75% eff):** "
        f"{f'{report.latest_breakeven_xbt_btc:.8f} XBT/BTC' if report.latest_breakeven_xbt_btc is not None else '—'} "
        f"({_fmt_usd(report.latest_breakeven_xbt_usd)} vs. Spot {_fmt_usd(report.latest_xbt_usd)})",
        "",
        "## 3. Market Structure, Flow & Volume Comparison (v2.0)",
        "",
        f"- **Active Rigs / Unique Owners:** "
        f"{f'{report.avg_active_rigs:,.0f}' if report.avg_active_rigs is not None else '—'} rigs across "
        f"{f'{report.avg_unique_owners:,.0f}' if report.avg_unique_owners is not None else '—'} owners "
        f"(Top-5 Concentration: {_fmt_pct(report.avg_owner_concentration_top5_pct, decimals=1)})",
        f"- **Total Listed / Available Speed:** {_fmt_th(report.avg_total_listed_th)} listed · {_fmt_th(report.avg_available_th)} available",
        f"- **7-Day Rental Flow:** {_fmt_th(report.total_newly_rented_th)} newly rented "
        f"({f'{report.total_newly_rented_rigs:,}' if report.total_newly_rented_rigs is not None else '—'} rigs) · "
        f"{_fmt_th(report.total_released_th)} released · Avg Turnover: {_fmt_pct(report.avg_turnover_rate_pct)}",
        f"- **Implied 24h Rental Volume:** {_fmt_btc(report.avg_implied_vol_btc_24h)} ({_fmt_usd(report.avg_implied_vol_usd_24h, 0)})",
        f"- **PyBLØCK 24h Spot Volume:** {_fmt_btc(report.avg_spot_vol_btc_24h)} ({_fmt_usd(report.avg_spot_vol_usd_24h, 0)})",
        f"- **Hardware Health:** Avg RPI {f'{report.avg_rpi_score:.1f}' if report.avg_rpi_score is not None else '—'} · "
        f"Avg Delivery Eff {_fmt_pct(report.avg_delivery_eff_pct, decimals=1)}",
        "",
        "## 4. Actionable Arc Procurement Targets",
        "",
    ]

    for rec in report.recommendations:
        lines.append(f"- {rec}")

    lines.extend(
        [
            "",
            "---",
            f"Live Dashboard: {dashboard_url} · Pro Arbitrage Terminal: {dashboard_url}/calculator · "
            f"Google Sheets CSV: `{dashboard_url}/api/v1/arc-hash-index.csv`",
            "",
        ]
    )
    return "\n".join(lines)


def render_html(
    report: WeeklySurveyReport,
    *,
    dashboard_url: str = DEFAULT_DASHBOARD_URL,
) -> str:
    """Render an email-safe, ArcXBT Crisp Fintech Daylight styled HTML digest."""
    date_range = (
        f"{report.period_start.strftime('%b %d, %Y')} – {report.period_end.strftime('%b %d, %Y')} UTC"
    )
    bg_hex, border_hex, text_hex = _regime_colors(report.dominant_regime)
    regime_text = html.escape(_regime_label(report.dominant_regime))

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

    rec_items = "\n".join(
        f'<li style="margin:0 0 8px 0;color:#334155;font-size:14px;line-height:1.55;">{html.escape(r)}</li>'
        for r in report.recommendations
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Arc Hash Index — Weekly XBT (Blake2b) Survey</title>
</head>
<body style="margin:0;padding:24px 12px;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <!-- Header -->
    <div style="padding:24px 28px;border-bottom:1px solid #e2e8f0;background:#ffffff;">
      <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#64748b;">
        ArcXBT · Weekly Blake2b Hashrate Survey
      </div>
      <h1 style="margin:6px 0 4px 0;font-size:22px;font-weight:700;color:#0f172a;">
        Arc Hash Index — Bitcoin XBT
      </h1>
      <div style="font-size:13px;color:#475569;">
        {html.escape(date_range)} · {report.snapshot_count:,} snapshots · <code style="font-family:ui-monospace,monospace;">xbt_blake2b</code>
      </div>
      <div style="margin-top:14px;">
        <span style="display:inline-block;padding:5px 10px;border-radius:6px;background:{bg_hex};border:1px solid {border_hex};color:{text_hex};font-family:ui-monospace,monospace;font-size:11px;font-weight:700;letter-spacing:0.06em;">
          REGIME: {regime_text}
        </span>
      </div>
    </div>

    <!-- KPI Grid -->
    <div style="padding:20px 28px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:8px;">
        <tr>
          <td width="50%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;">
            <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;">P50 Median Ask</div>
            <div style="margin-top:4px;font-family:ui-monospace,monospace;font-size:20px;font-weight:700;color:#0f172a;">{html.escape(_fmt_sats(report.p50))}</div>
            <div style="margin-top:4px;font-family:ui-monospace,monospace;font-size:11px;color:#475569;">Δ WoW: {html.escape(wow_p50)}</div>
          </td>
          <td width="50%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;">
            <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;">Avg Utilization</div>
            <div style="margin-top:4px;font-family:ui-monospace,monospace;font-size:20px;font-weight:700;color:#0f172a;">{html.escape(_fmt_pct(report.avg_utilization_pct, decimals=1))}</div>
            <div style="margin-top:4px;font-family:ui-monospace,monospace;font-size:11px;color:#475569;">{html.escape(wow_util)}</div>
          </td>
        </tr>
        <tr>
          <td width="50%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;">
            <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;">Raw vs. Effective Spread</div>
            <div style="margin-top:4px;font-family:ui-monospace,monospace;font-size:18px;font-weight:700;color:#0f172a;">
              {html.escape(_fmt_pct(report.avg_raw_spread_pct, signed=True))} / {html.escape(_fmt_pct(report.avg_eff_spread_pct, signed=True))}
            </div>
            <div style="margin-top:4px;font-family:ui-monospace,monospace;font-size:11px;color:#475569;">0% fee 100% eff · 3% fee 75% eff</div>
          </td>
          <td width="50%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;">
            <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;">Max Bid Ceiling (+20%)</div>
            <div style="margin-top:4px;font-family:ui-monospace,monospace;font-size:20px;font-weight:700;color:#d97706;">{html.escape(_fmt_sats(report.max_bid_ceiling_sats))}</div>
            <div style="margin-top:4px;font-family:ui-monospace,monospace;font-size:11px;color:#475569;">P25 Bargain: {html.escape(_fmt_sats(report.p25))}</div>
          </td>
        </tr>
      </table>

      <!-- Percentile Table -->
      <h2 style="margin:20px 0 8px 0;font-size:14px;font-weight:700;color:#0f172a;text-transform:uppercase;letter-spacing:0.05em;">
        Percentile Matrix &amp; Clearing Split
      </h2>
      <table width="100%" cellspacing="0" cellpadding="8" style="border-collapse:collapse;font-family:ui-monospace,monospace;font-size:12px;border:1px solid #e2e8f0;">
        <thead>
          <tr style="background:#f1f5f9;color:#475569;text-align:right;">
            <th style="text-align:left;border-bottom:1px solid #e2e8f0;">P10</th>
            <th style="border-bottom:1px solid #e2e8f0;">P25</th>
            <th style="border-bottom:1px solid #e2e8f0;">P50</th>
            <th style="border-bottom:1px solid #e2e8f0;">P75</th>
            <th style="border-bottom:1px solid #e2e8f0;">P90</th>
            <th style="border-bottom:1px solid #e2e8f0;">Cap-Wtd</th>
          </tr>
        </thead>
        <tbody>
          <tr style="text-align:right;color:#0f172a;">
            <td style="text-align:left;">{html.escape(_fmt_sats(report.p10))}</td>
            <td>{html.escape(_fmt_sats(report.p25))}</td>
            <td style="font-weight:700;">{html.escape(_fmt_sats(report.p50))}</td>
            <td>{html.escape(_fmt_sats(report.p75))}</td>
            <td>{html.escape(_fmt_sats(report.p90))}</td>
            <td>{html.escape(_fmt_sats(report.cap_weighted_mean))}</td>
          </tr>
        </tbody>
      </table>
      <p style="margin:10px 0 0 0;font-size:12px;color:#475569;font-family:ui-monospace,monospace;">
        Available Asks P50: <strong>{html.escape(_fmt_sats(report.rent_p50_available))}</strong> ·
        Rented Clearing P50: <strong>{html.escape(_fmt_sats(report.rent_p50_rented))}</strong>
      </p>

      <!-- Market Structure & Volume -->
      <h2 style="margin:22px 0 8px 0;font-size:14px;font-weight:700;color:#0f172a;text-transform:uppercase;letter-spacing:0.05em;">
        Market Structure &amp; 24h Volume Comparison
      </h2>
      <p style="margin:0;font-size:13px;line-height:1.65;color:#334155;">
        <strong>Capacity:</strong> {html.escape(_fmt_th(report.avg_total_listed_th))} listed ·
        {html.escape(_fmt_th(report.avg_available_th))} available ·
        Top-5 Owner Concentration: <strong>{html.escape(_fmt_pct(report.avg_owner_concentration_top5_pct, decimals=1))}</strong><br />
        <strong>Rental Flow (7d):</strong> {html.escape(_fmt_th(report.total_newly_rented_th))} newly rented ·
        {html.escape(_fmt_th(report.total_released_th))} released ·
        Avg Turnover: {html.escape(_fmt_pct(report.avg_turnover_rate_pct))}<br />
        <strong>24h Volume:</strong> Implied Hash Rental <strong>{html.escape(_fmt_btc(report.avg_implied_vol_btc_24h))}</strong>
        ({html.escape(_fmt_usd(report.avg_implied_vol_usd_24h, 0))}) vs.
        PyBLØCK Spot <strong>{html.escape(_fmt_btc(report.avg_spot_vol_btc_24h))}</strong>
        ({html.escape(_fmt_usd(report.avg_spot_vol_usd_24h, 0))})
      </p>

      <!-- Actionable Recommendations -->
      <h2 style="margin:22px 0 8px 0;font-size:14px;font-weight:700;color:#0f172a;text-transform:uppercase;letter-spacing:0.05em;">
        Actionable Arc Procurement Targets
      </h2>
      <ul style="margin:0;padding-left:18px;">
        {rec_items}
      </ul>

      <!-- CTA -->
      <div style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;text-align:center;">
        <a href="{html.escape(dashboard_url)}" style="display:inline-block;padding:10px 18px;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:6px;font-size:13px;font-weight:600;margin-right:8px;">
          Open Public Index
        </a>
        <a href="{html.escape(dashboard_url)}/calculator" style="display:inline-block;padding:10px 18px;background:#d97706;color:#ffffff;text-decoration:none;border-radius:6px;font-size:13px;font-weight:600;">
          Pro Arbitrage Terminal
        </a>
      </div>
    </div>
  </div>
</body>
</html>
"""
