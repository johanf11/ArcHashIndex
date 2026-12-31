"use client";

import { useEffect, useState } from "react";
import { HashrateTrendChart } from "@/components/HashrateTrendChart";
import { ImportDataCtaBanner } from "@/components/ImportDataCtaBanner";
import { KpiScorecard } from "@/components/KpiScorecard";
import { SpotPriceUtilityBar } from "@/components/SpotPriceUtilityBar";
import { TopNavHeader } from "@/components/TopNavHeader";
import { formatSignedPct, formatUtcTimestamp } from "@/lib/format";
import { DASHBOARD_COPY, type Locale } from "@/lib/i18n";
import type { IndexDashboardData, RegimeSignal } from "@/lib/types";

interface IndexDashboardProps {
  initialData: IndexDashboardData;
  siteUrl: string;
  googleSheetUrl: string;
}

const REGIME_STYLE: Record<
  RegimeSignal,
  { dotClass: string; badgeClass: string }
> = {
  RENT_HASH: {
    dotClass: "bg-status-healthy",
    badgeClass: "border-status-healthy/25 bg-status-healthy/10 text-status-healthy",
  },
  NEUTRAL: {
    dotClass: "bg-status-maturing",
    badgeClass: "border-status-maturing/30 bg-status-maturing/10 text-status-maturing",
  },
  BUY_SPOT: {
    dotClass: "bg-status-critical",
    badgeClass: "border-status-critical/30 bg-status-critical/10 text-status-critical",
  },
};

export function IndexDashboard({ initialData, siteUrl, googleSheetUrl }: IndexDashboardProps) {
  const { isPreview, previewReason, latest, ticker, history } = initialData;
  const [locale, setLocale] = useState<Locale>("en");
  const copy = DASHBOARD_COPY[locale];

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("arcxbt-locale");
      if (saved === "en" || saved === "es" || saved === "fr") {
        setLocale(saved);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  function handleLocaleChange(next: Locale) {
    setLocale(next);
    try {
      window.localStorage.setItem("arcxbt-locale", next);
    } catch {
      // ignore
    }
  }

  const regimeSignal = latest.regime_signal;
  const regimeStyle = regimeSignal ? REGIME_STYLE[regimeSignal] : null;
  const regimeLabel =
    regimeSignal === "RENT_HASH"
      ? copy.regimeRentHash
      : regimeSignal === "BUY_SPOT"
        ? copy.regimeBuySpot
        : copy.regimeNeutral;

  const availPh =
    latest.available_th !== null ? (latest.available_th / 1000).toFixed(2) : "—";
  const listedPh =
    latest.total_listed_th !== null ? (latest.total_listed_th / 1000).toFixed(2) : "—";

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <TopNavHeader locale={locale} onLocaleChange={handleLocaleChange} />
      <SpotPriceUtilityBar summary={initialData.spotSummary} locale={locale} />

      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        {isPreview && previewReason && (
          <div
            id="preview-mode-banner"
            role="status"
            className="mb-6 rounded-xl border border-status-maturing/30 bg-status-maturing/10 px-4 py-3 text-xs font-medium text-status-maturing"
          >
            {previewReason}
          </div>
        )}

        {/* 1. Clean Hero (Flat on Canvas, No Black Banner) */}
        <section aria-label="Arc Hash Index Overview" className="pb-7">
          {regimeStyle && (
            <span
              id="current-regime-badge"
              title={`Canonical regime from survey_snapshots (${latest.delay_minutes}m delayed public tier, Effective @ 85% Eff basis)`}
              className={`inline-flex flex-wrap items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${regimeStyle.badgeClass}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${regimeStyle.dotClass}`} aria-hidden="true" />
              <span>{regimeLabel}</span>
              <span className="opacity-75">
                · Effective @ 85% Eff · Delayed {latest.delay_minutes}m
              </span>
            </span>
          )}

          <h1 className="mt-4 text-3xl font-bold tracking-[-0.03em] text-ink sm:text-[40px] sm:leading-[1.12]">
            {copy.heroTitle}
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted sm:text-[15px]">
            {copy.heroSubtitle}
          </p>

          {/* Quiet Inline Metadata Line (No Box) */}
          <p className="mt-3 text-xs text-muted">
            Updated{" "}
            <span className="font-mono text-ink tabular-nums">
              {formatUtcTimestamp(latest.snapshot_ts)}
            </span>{" "}
            ·{" "}
            <span className="font-mono text-ink tabular-nums">
              {latest.active_rigs_count !== null
                ? latest.active_rigs_count.toLocaleString("en-US")
                : "—"}
            </span>{" "}
            rigs ·{" "}
            <span className="font-mono text-ink tabular-nums">
              {availPh} / {listedPh} PH/s
            </span>{" "}
            available
            {ticker.dod_delta_pct !== null && (
              <>
                {" "}
                · 24h:{" "}
                <span
                  className={`font-mono font-medium tabular-nums ${
                    ticker.dod_delta_pct < 0
                      ? "text-status-healthy"
                      : ticker.dod_delta_pct > 0
                        ? "text-status-critical"
                        : "text-ink"
                  }`}
                >
                  {formatSignedPct(ticker.dod_delta_pct, 2)}
                </span>
              </>
            )}
          </p>
        </section>

        {/* 2. Flat 5-Metric Strip + 3. Airy Primary Chart + 4. Bottom Split */}
        <main className="space-y-8">
          <KpiScorecard latest={latest} locale={locale} />
          <HashrateTrendChart initialHistory={history} isPreview={isPreview} locale={locale} />
          <ImportDataCtaBanner
            siteUrl={siteUrl}
            googleSheetUrl={googleSheetUrl}
            locale={locale}
          />
        </main>

        {/* Quiet Footer */}
        <footer className="mt-12 flex flex-col gap-3 border-t border-hairline pt-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <span>
            Exclusive to Bitcoin XBT (Blake2b). Public endpoints serve delayed{" "}
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink">
              v_public_index_delayed
            </code>{" "}
            data only.
          </span>
          <nav
            aria-label="Public API Endpoints"
            className="flex flex-wrap items-center gap-4 font-mono text-[11px]"
          >
            <a href="/api/v1/index/latest" className="transition-colors hover:text-baton">
              /index/latest
            </a>
            <a href="/api/v1/index/ticker" className="transition-colors hover:text-baton">
              /index/ticker
            </a>
            <a href="/api/v1/index/history?range=30d" className="transition-colors hover:text-baton">
              /index/history
            </a>
            <a href="/api/v1/arc-hash-index.csv" className="transition-colors hover:text-baton">
              /arc-hash-index.csv
            </a>
          </nav>
        </footer>
      </div>
    </div>
  );
}
