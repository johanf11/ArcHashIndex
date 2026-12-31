# ArcHashIndex Design System (`DESIGN.md`)

**Aesthetic:** *Crisp Fintech Daylight* — calm, consumer-friendly **Apple / Square / Stripe** clarity that stays unmistakably **ArcXBT** (Cloud Light `#F8F7F4`, Baton Orange `#FF5700`, Carbon `[data-theme="dark"]` toggle, hairline `#E2DFD7` framing, and `Plus Jakarta Sans` + `IBM Plex Mono` `tabular-nums`).

This document mirrors the live codebase (`src/app/globals.css`, `src/components/`, and `src/app/calculator/`) so future features—including the **TideHash Partner Program** integration—never drift into cluttered "Bloomberg terminal" boxes or break layout/theme invariants.

---

## 1. Color & Theme Tokens (`src/app/globals.css`)

Dark mode is **explicitly toggled** via `[data-theme="dark"]` on the root element (`color-scheme: dark`). Never rely on Tailwind's OS-level `dark:` variant (`@media (prefers-color-scheme: dark)`) for elevated surfaces or popovers, or light-mode users with dark OS themes will see inverted/black cutouts. Use CSS custom properties (`bg-canvas`, `bg-surface`, `bg-surface-elevated`, `text-ink`, `text-muted`, `border-hairline`) or `[[data-theme=dark]_&]:...` when explicit hex values are required.

| Token | Cloud Light (Default) | Carbon Dark (`[data-theme="dark"]`) | Usage |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` (`bg-canvas`) | `#F8F7F4` | `#0C0D0F` | Primary page canvas (60%) |
| `--bg-surface` (`bg-surface`) | `#F1EFEA` | `#14161A` | Nested strips, formula boxes, subtle fills (30%) |
| `--bg-elevated` (`bg-surface-elevated`) | `#FFFFFF` | `#181B20` | Primary chart card, `/calculator` cards, tooltips |
| `--border-subtle` (`border-hairline`) | `#E2DFD7` | `#252932` | 1px hairline dividers, card borders, input strokes |
| `--border-strong` (`border-hairline-strong`) | `#D0CCC2` | `#343944` | Hover/active hairline borders |
| `--accent-primary` (`text-baton` / `bg-baton`) | `#FF5700` | `#FF5700` | Baton Orange: primary chart line, active timeframe pill, primary CTA (10%) |
| `--accent-hover` (`hover:bg-baton-hover`) | `#E04D00` | `#E04D00` | Hover/pressed state for primary CTAs |
| `--text-primary` (`text-ink`) | `#0C0D0F` | `#F3F4F6` | Headings, primary metrics, high-emphasis copy |
| `--text-secondary` (`text-muted`) | `#6B7280` | `#9CA3AF` | Subtitles, labels, metadata, table headers |
| `--status-healthy` | `#168A56` | `#168A56` | `RENT_HASH` / positive spread / healthy |
| `--status-maturing` | `#C27803` | `#C27803` | `NEUTRAL` / fallback / pinned warning |
| `--status-critical` | `#C93B2B` | `#C93B2B` | `BUY_SPOT` / negative spread / critical |

---

## 2. Typography

- **UI & Editorial (`font-sans`):** `Plus Jakarta Sans` for all headings, labels, buttons, tooltips, descriptions, and badges.
- **Numerical & Code (`font-mono tabular-nums`):** `IBM Plex Mono` with `tabular-nums` reserved strictly for numerical figures, satoshi/USD/BTC rates, percentages, timestamps, formulas, and `=IMPORTDATA(...)` / Stratum snippets.
- **Unit Clarity:** Satoshi figures across the index and calculator are **BTC satoshis (`10^8/BTC`)** (rental spend quoted in BTC to acquire XBT). Keep the compact hairline unit footnote directly beneath the KPI strip (`BTC sats (10^8/BTC) · Paying in BTC for XBT · {delay_minutes}m delay`).

---

## 3. Corner Radius & Surface Scale

- **Outer cards & main panels** (Chart container, `/calculator` panels, `ProRigScanner`): `rounded-2xl` (`16px`), `border border-hairline bg-surface-elevated shadow-subtle`.
- **Inputs, percentile pills & inner stat tiles:** `rounded-xl` (`12px`).
- **Buttons, status pills, timeframe selectors & `Rent →` CTAs:** `rounded-full`.
- **Tooltips (`KpiInfoTooltip`):** `rounded-lg` (`8px`).
- **No heavy double-borders:** Use whitespace and single `1px solid` hairline dividers (`border-hairline`) rather than nested boxes inside boxes.

---

## 4. Public Index (`src/components/IndexDashboard.tsx`)

1. **Top Navigation (`TopNavHeader.tsx`):** Single-row light header on canvas (no heavy black hero banner). Left: ArcXBT mark + `Hash Index`. Right: `Pool Dashboard`, `Docs` (`https://www.arcxbt.com/docs`), `Pro Calculator` (`bg-baton rounded-full` pill), Dark/Light toggle, and gear-icon `EN / ES / FR` switcher.
2. **Flat Hero:** Status pill (`● {Regime} · Effective @ 85% Eff · Delayed 30m`), `H1` (`Arc Hash Index`), 1-line subtitle, and a quiet inline metadata line (`Updated {MMM D, HH:MM UTC} · {n} rigs · {avail} / {listed} PH/s available · 24h: {delta}`).
3. **Flat 5-Metric KPI Strip (`KpiScorecard.tsx`):**
   - **No individual card borders.** 5 columns separated only by vertical hairlines (`lg:divide-x lg:divide-hairline`) between top and bottom `border-y border-hairline`.
   - **Uniform single-line subtext** on all 5 cards:
     1. **P50 Clearing Rate** (`sats`, `$X.XXX / TH/d`)
     2. **Hashprice** (`sats`, `$X.XXX / TH/d`, exact age/source inside `ⓘ` popover)
     3. **Network Yield** (`sats`, `100% uptime · 0% pool fee`)
     4. **Spread vs. Yield** (`±XX.X%`, `±X,XXX sats (85% eff.)`)
     5. **Utilization Rate** (`XX.X%` + thin progress bar, `XX.XX PH/s listed`)
   - **Hairline BTC-Sats Footnote:** Single-line `truncate font-mono text-[11px] text-[#6B7280] tabular-nums` strip below the 5-card grid (`border-t border-[#E2DFD7] pt-2.5`).
4. **Primary Chart (`HashrateTrendChart.tsx`):**
   - `rounded-2xl border border-hairline bg-surface-elevated`, `relative z-10`.
   - Concise title & subtitle on left; `sats/TH/d | BTC/TH/d` and `1D · 7D · 30D · 90D · ALL` pill toggles on right.
   - Intraday X-axis ticks always include `UTC` (`HH:MM UTC`).
   - Bottom legend + single-line summary strip (`flex items-center gap-x-2.5 overflow-x-auto whitespace-nowrap font-mono tabular-nums`) for `Turnover`, `New Flow`, `Est. 24h Vol`, and `{n} delayed observations`.
5. **Bottom Split (`ImportDataCtaBanner.tsx`):** Two calm columns (`Free Google Sheets Live CSV Feed` + `Pro Web Calculator`) separated by whitespace and a top hairline divider.

---

## 5. Info Popovers (`KpiInfoTooltip.tsx`)

- Section stacking: `KpiScorecard` sits at `relative z-30` above `HashrateTrendChart` (`relative z-10`); active `KpiInfoTooltip` wrapper elevates to `z-50` with popover at `z-[9999]`.
- Explicit daylight surface with `[data-theme=dark]` scope only:
  `w-[280px] max-w-[calc(100vw-2rem)] whitespace-normal break-words rounded-lg border border-[#E2DFD7] bg-[#FFFFFF] p-3.5 text-left text-[#0C0D0F] shadow-lg [[data-theme=dark]_&]:border-[#252932] [[data-theme=dark]_&]:bg-[#181B20] [[data-theme=dark]_&]:text-[#F3F4F6]`
- Viewport-safe `desktopAlign`: `"left"` (`left-0`), `"right"` (`right-0`), `"center"` (`left-1/2 -translate-x-1/2`). Never clip on mobile or desktop.

---

## 6. Pro Calculator & TideHash Partner Guardrails (`/calculator`, `ProRigScanner.tsx`)

1. **Preserve the Calm Two-Column Flow:**
   - Keep the 6 clickable percentile pills (`P10`–`Cap-Weighted`) flat (`rounded-xl`).
   - Keep `Rental & Execution Assumptions` (left) and `Results & Regime Signal` (right) in `rounded-2xl` cards with faint hairline inner tiles—never heavy nested boxes.
2. **TideHash Integration Rules:**
   - **Never** alter `rent_p50_median` or the 22-column `A–V` CSV contract (`/api/v1/arc-hash-index.csv`).
   - Surface TideHash order-book state cleanly via the single `TideHash Last Cleared` pill (`rounded-full`, Baton Orange accent) and `TideHash` row badges in `ProRigScanner` (`border-b` horizontal row dividers only, no vertical grid lines).
   - All outbound TideHash links use `?ref=arcxbt` (`https://tidehash.com/?ref=arcxbt#place`).
   - Any Partner Order API execution, balance, or `$500/day` spend-cap controls must remain **strictly server-side and operator/admin-gated** (`x-admin-code`), invisible to regular Pro users so the `/calculator` UX stays fast, focused, and uncluttered.
