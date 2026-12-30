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
    """Return (bg_hex, border_hex, text_hex) for Cloud Light email-safe HTML badges."""
    if regime == "RENT_HASH":
        return ("#FFF4EE", "#FFD6BF", "#B83B00")
    if regime == "BUY_SPOT":
        return ("#FEF2F2", "#FECACA", "#B91C1C")
    return ("#FFFBEB", "#FDE68A", "#B45309")


def _fmt_num(val: float | None) -> str:
    return f"{val:,.0f}" if val is not None else "—"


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
    """Render an email-safe, ArcXBT Cloud Light editorial HTML digest."""
    date_range = (
        f"{report.period_start.strftime('%b %d, %Y')} &ndash; {report.period_end.strftime('%b %d, %Y')} UTC"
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
    idle_label = (
        f"{html.escape(_fmt_th(report.avg_available_th))} idle &middot; {html.escape(wow_util)}"
        if report.avg_available_th is not None
        else html.escape(wow_util)
    )

    rec_rows = []
    total_recs = len(report.recommendations)
    for idx, rec in enumerate(report.recommendations, start=1):
        pad_bottom = "0" if idx == total_recs else "14px"
        rec_rows.append(
            f"""          <tr>
            <td style="width:26px;vertical-align:top;padding:0 0 {pad_bottom} 0;font-family:'IBM Plex Mono',monospace;font-size:11px;font-weight:600;color:#FF5700;">{idx:02d}</td>
            <td style="vertical-align:top;padding:0 0 {pad_bottom} 0;font-size:13.5px;line-height:1.6;color:#2E2D2A;">{html.escape(rec)}</td>
          </tr>"""
        )
    rec_items_html = "\n".join(rec_rows)

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Arc Hash Index — Weekly XBT (Blake2b) Survey</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
</head>
<body style="margin:0;padding:32px 16px;background:#F8F7F4;color:#111110;font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="max-width:680px;margin:0 auto;background:#FFFFFF;border:1px solid #E2DFD7;border-radius:16px;overflow:hidden;">

    <!-- Top Accent Rule -->
    <div style="height:3px;background:#FF5700;width:100%;"></div>

    <!-- Header -->
    <div style="padding:32px 36px 28px 36px;border-bottom:1px solid #E2DFD7;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
        <tr>
          <td style="vertical-align:middle;">
            <div style="font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-weight:500;letter-spacing:0.1em;text-transform:uppercase;color:#6E6B63;">
              ArcXBT &middot; Weekly Blake2b Survey
            </div>
          </td>
          <td style="text-align:right;vertical-align:middle;">
            <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#F8F7F4;border:1px solid #E2DFD7;color:#111110;font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;">
              {html.escape(report.chain_id)}
            </span>
          </td>
        </tr>
      </table>

      <h1 style="margin:14px 0 8px 0;font-size:26px;font-weight:700;letter-spacing:-0.025em;line-height:1.15;color:#111110;">
        Arc Hash Index
      </h1>
      <div style="font-size:13px;color:#6E6B63;line-height:1.5;">
        {date_range} &nbsp;&middot;&nbsp; {report.snapshot_count:,} snapshots &nbsp;&middot;&nbsp; Delayed benchmark
      </div>

      <!-- Regime Pill -->
      <div style="margin-top:20px;">
        <span style="display:inline-block;padding:6px 12px;border-radius:999px;background:{bg_hex};border:1px solid {border_hex};color:{text_hex};font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-weight:600;letter-spacing:0.04em;">
          &bull;&nbsp; REGIME: {regime_text}
        </span>
      </div>
    </div>

    <!-- Primary KPI Strip (Hairline grid) -->
    <div style="padding:0 36px;border-bottom:1px solid #E2DFD7;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
        <tr>
          <td width="50%" style="padding:24px 20px 24px 0;border-right:1px solid #E2DFD7;border-bottom:1px solid #E2DFD7;vertical-align:top;">
            <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#6E6B63;">
              P50 Median Ask
            </div>
            <div style="margin-top:8px;font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:22px;font-weight:600;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;color:#111110;">
              {html.escape(_fmt_num(report.p50))} <span style="font-size:12px;font-weight:500;color:#6E6B63;">sats/TH/d</span>
            </div>
            <div style="margin-top:6px;font-size:12px;color:#6E6B63;">
              &Delta; WoW: {html.escape(wow_p50)}
            </div>
          </td>
          <td width="50%" style="padding:24px 0 24px 24px;border-bottom:1px solid #E2DFD7;vertical-align:top;">
            <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#6E6B63;">
              Avg Utilization
            </div>
            <div style="margin-top:8px;font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:22px;font-weight:600;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;color:#111110;">
              {html.escape(_fmt_pct(report.avg_utilization_pct, decimals=1))}
            </div>
            <div style="margin-top:6px;font-size:12px;color:#6E6B63;">
              {idle_label}
            </div>
          </td>
        </tr>
        <tr>
          <td width="50%" style="padding:24px 20px 24px 0;border-right:1px solid #E2DFD7;vertical-align:top;">
            <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#6E6B63;">
              Raw vs. Effective Spread
            </div>
            <div style="margin-top:8px;font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:20px;font-weight:600;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;color:#111110;">
              {html.escape(_fmt_pct(report.avg_raw_spread_pct, signed=True))} <span style="color:#C8C4BA;font-weight:400;">/</span> {html.escape(_fmt_pct(report.avg_eff_spread_pct, signed=True))}
            </div>
            <div style="margin-top:6px;font-size:12px;color:#6E6B63;">
              0% fee 100% eff &middot; 3% fee 75% eff
            </div>
          </td>
          <td width="50%" style="padding:24px 0 24px 24px;vertical-align:top;">
            <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#6E6B63;">
              Max Bid Ceiling (+20%)
            </div>
            <div style="margin-top:8px;font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:22px;font-weight:600;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;color:#111110;">
              {html.escape(_fmt_num(report.max_bid_ceiling_sats))} <span style="font-size:12px;font-weight:500;color:#6E6B63;">sats/TH/d</span>
            </div>
            <div style="margin-top:6px;font-size:12px;color:#6E6B63;">
              P25 Bargain: <span style="font-family:'IBM Plex Mono',monospace;color:#111110;">{html.escape(_fmt_sats(report.p25))}</span>
            </div>
          </td>
        </tr>
      </table>
    </div>

    <!-- Body Sections -->
    <div style="padding:32px 36px;">

      <!-- Percentile Matrix -->
      <div style="margin-bottom:32px;">
        <h2 style="margin:0 0 12px 0;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#6E6B63;">
          Percentile Matrix &amp; Clearing Split
        </h2>
        <div style="border-top:1px solid #E2DFD7;border-bottom:1px solid #E2DFD7;overflow-x:auto;">
          <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;font-variant-numeric:tabular-nums;">
            <thead>
              <tr style="color:#6E6B63;font-size:11px;text-align:right;border-bottom:1px solid #ECE9E2;">
                <th style="text-align:left;padding:12px 8px 12px 0;font-weight:500;">P10</th>
                <th style="padding:12px 8px;font-weight:500;">P25</th>
                <th style="padding:12px 8px;font-weight:600;color:#111110;">P50</th>
                <th style="padding:12px 8px;font-weight:500;">P75</th>
                <th style="padding:12px 8px;font-weight:500;">P90</th>
                <th style="padding:12px 0 12px 8px;font-weight:500;">Cap-Wtd</th>
              </tr>
            </thead>
            <tbody>
              <tr style="text-align:right;color:#111110;font-size:13px;">
                <td style="text-align:left;padding:14px 8px 14px 0;">{html.escape(_fmt_num(report.p10))}</td>
                <td style="padding:14px 8px;">{html.escape(_fmt_num(report.p25))}</td>
                <td style="padding:14px 8px;font-weight:600;color:#FF5700;">{html.escape(_fmt_num(report.p50))}</td>
                <td style="padding:14px 8px;">{html.escape(_fmt_num(report.p75))}</td>
                <td style="padding:14px 8px;">{html.escape(_fmt_num(report.p90))}</td>
                <td style="padding:14px 0 14px 8px;">{html.escape(_fmt_num(report.cap_weighted_mean))}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div style="margin-top:10px;font-size:12px;color:#6E6B63;line-height:1.5;">
          All values in <span style="font-family:'IBM Plex Mono',monospace;">sats/TH/d</span> &nbsp;&middot;&nbsp;
          Available Asks P50: <strong style="color:#111110;font-family:'IBM Plex Mono',monospace;font-weight:600;">{html.escape(_fmt_num(report.rent_p50_available))}</strong> &nbsp;&middot;&nbsp;
          Rented Clearing P50: <strong style="color:#111110;font-family:'IBM Plex Mono',monospace;font-weight:600;">{html.escape(_fmt_num(report.rent_p50_rented))}</strong>
        </div>
      </div>

      <!-- Market Structure & 24h Volume -->
      <div style="margin-bottom:32px;">
        <h2 style="margin:0 0 12px 0;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#6E6B63;">
          Market Structure &amp; 24h Volume
        </h2>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border-top:1px solid #E2DFD7;font-size:13px;">
          <tr>
            <td style="padding:12px 16px 12px 0;border-bottom:1px solid #ECE9E2;color:#6E6B63;width:36%;">Capacity</td>
            <td style="padding:12px 0;border-bottom:1px solid #ECE9E2;color:#111110;text-align:right;font-family:'IBM Plex Mono',ui-monospace,monospace;font-size:12px;font-variant-numeric:tabular-nums;">
              {html.escape(_fmt_th(report.avg_total_listed_th))} listed &middot; {html.escape(_fmt_th(report.avg_available_th))} avail
            </td>
          </tr>
          <tr>
            <td style="padding:12px 16px 12px 0;border-bottom:1px solid #ECE9E2;color:#6E6B63;">Top-5 Owner Share</td>
            <td style="padding:12px 0;border-bottom:1px solid #ECE9E2;color:#111110;text-align:right;font-family:'IBM Plex Mono',ui-monospace,monospace;font-size:12px;font-variant-numeric:tabular-nums;font-weight:600;">
              {html.escape(_fmt_pct(report.avg_owner_concentration_top5_pct, decimals=1))}
            </td>
          </tr>
          <tr>
            <td style="padding:12px 16px 12px 0;border-bottom:1px solid #ECE9E2;color:#6E6B63;">Rental Flow (7d)</td>
            <td style="padding:12px 0;border-bottom:1px solid #ECE9E2;color:#111110;text-align:right;font-family:'IBM Plex Mono',ui-monospace,monospace;font-size:12px;font-variant-numeric:tabular-nums;">
              {html.escape(_fmt_th(report.total_newly_rented_th))} rented &middot; {html.escape(_fmt_th(report.total_released_th))} released &middot; {html.escape(_fmt_pct(report.avg_turnover_rate_pct))} turnover
            </td>
          </tr>
          <tr>
            <td style="padding:12px 16px 12px 0;border-bottom:1px solid #E2DFD7;color:#6E6B63;">24h Volume</td>
            <td style="padding:12px 0;border-bottom:1px solid #E2DFD7;color:#111110;text-align:right;font-family:'IBM Plex Mono',ui-monospace,monospace;font-size:12px;font-variant-numeric:tabular-nums;">
              Rental <strong>{html.escape(_fmt_btc(report.avg_implied_vol_btc_24h))}</strong> ({html.escape(_fmt_usd(report.avg_implied_vol_usd_24h, 0))}) &nbsp;vs.&nbsp; PyBL&Oslash;CK <strong>{html.escape(_fmt_btc(report.avg_spot_vol_btc_24h))}</strong> ({html.escape(_fmt_usd(report.avg_spot_vol_usd_24h, 0))})
            </td>
          </tr>
        </table>
      </div>

      <!-- Actionable Procurement Targets -->
      <div style="margin-bottom:32px;">
        <h2 style="margin:0 0 14px 0;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#6E6B63;">
          Actionable Arc Procurement Targets
        </h2>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
{rec_items_html}
        </table>
      </div>

      <!-- Footer CTAs -->
      <div style="padding-top:24px;border-top:1px solid #E2DFD7;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td style="vertical-align:middle;">
              <a href="{html.escape(dashboard_url)}" style="display:inline-block;padding:11px 20px;background:#111110;color:#FFFFFF;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600;letter-spacing:-0.01em;margin-right:8px;">
                Open Public Index
              </a>
              <a href="{html.escape(dashboard_url)}/calculator" style="display:inline-block;padding:11px 20px;background:#FF5700;color:#FFFFFF;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600;letter-spacing:-0.01em;">
                Pro Arbitrage Terminal
              </a>
            </td>
            <td style="text-align:right;vertical-align:middle;font-family:'IBM Plex Mono',monospace;font-size:11px;color:#9A968C;">
              arcxbt.com
            </td>
          </tr>
        </table>
      </div>

    </div>
  </div>
</body>
</html>
"""
