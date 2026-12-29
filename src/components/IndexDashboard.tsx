import Link from "next/link";
import { ArcLogo } from "@/components/ArcLogo";
import { DailyTickerStrip } from "@/components/DailyTickerStrip";
import { HashrateTrendChart } from "@/components/HashrateTrendChart";
import { ImportDataCtaBanner } from "@/components/ImportDataCtaBanner";
import { KpiScorecard } from "@/components/KpiScorecard";
import { formatHashrateTh, formatUtcTimestamp } from "@/lib/format";
import type { IndexDashboardData, RegimeSignal } from "@/lib/types";

interface IndexDashboardProps {
  initialData: IndexDashboardData;
  siteUrl: string;
  googleSheetUrl: string;
}

const REGIME_META: Record<RegimeSignal, { label: string; dotClass: string; className: string }> = {
  RENT_HASH: {
    label: "RENT HASH",
    dotClass: "bg-status-healthy",
    className: "border-status-healthy/40 bg-status-healthy/15 text-[#4ADE80]",
  },
  NEUTRAL: {
    label: "NEUTRAL",
    dotClass: "bg-status-maturing",
    className: "border-status-maturing/45 bg-status-maturing/15 text-[#FBBF24]",
  },
  BUY_SPOT: {
    label: "BUY SPOT",
    dotClass: "bg-status-critical",
    className: "border-status-critical/45 bg-status-critical/15 text-[#F87171]",
  },
};

export function IndexDashboard({ initialData, siteUrl, googleSheetUrl }: IndexDashboardProps) {
  const { isPreview, previewReason, latest, ticker, history } = initialData;
  const regime = latest.regime_signal ? REGIME_META[latest.regime_signal] : null;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Charcoal Hero / Top Nav Contrast Strip with 3px Baton Orange bottom border */}
      <header className="border-b-[3px] border-baton bg-charcoal text-white">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <Link href="/" className="focus:outline-none">
                  <ArcLogo variant="dark" />
                </Link>
                <span className="hidden h-4 w-px bg-charcoal-border sm:inline-block" aria-hidden="true" />
                <p className="font-mono text-[11px] font-medium tracking-[0.1em] text-[#9BA1AA] uppercase">
                  Decentralized Hashrate Benchmark
                </p>
              </div>

              <h1 className="mt-4 text-2xl font-bold tracking-[-0.03em] text-white sm:text-[32px] sm:leading-[1.15]">
                Arc Hash Index — Bitcoin XBT
              </h1>
              <p className="mt-1.5 text-sm text-[#D1D5DB]">
                Blake2b rental clearing rates (
                <code className="rounded bg-charcoal-surface px-1.5 py-0.5 font-mono text-xs text-white">
                  xbt_blake2b
                </code>
                ) · {latest.delay_minutes}-minute delayed public tier
              </p>
              <p className="mt-2.5 font-mono text-xs text-[#9BA1AA] tabular-nums">
                Marketplaces: <span className="text-white">{latest.provider_count ?? "—"}</span> ·
                Rig Owners:{" "}
                <span className="text-white">
                  {latest.unique_owners_count !== null
                    ? latest.unique_owners_count.toLocaleString("en-US")
                    : "—"}
                </span>{" "}
                · Total Listed:{" "}
                <span className="text-white">{formatHashrateTh(latest.total_listed_th)}</span> ·
                Available:{" "}
                <span className="text-white">{formatHashrateTh(latest.available_th)}</span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {regime && (
                <span
                  id="current-regime-badge"
                  title={`Canonical regime from survey_snapshots (${latest.delay_minutes}m delayed public tier, Effective @ 85% Eff basis)`}
                  className={`inline-flex flex-wrap items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase ${regime.className}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${regime.dotClass}`} aria-hidden="true" />
                  <span>Regime: {regime.label}</span>
                  <span className="text-[10px] font-normal opacity-80">
                    · Effective @ 85% Eff · Delayed {latest.delay_minutes}m
                  </span>
                </span>
              )}
              <Link
                href="/calculator"
                className="inline-flex items-center rounded-lg bg-baton px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-baton-hover focus:outline-none focus:ring-2 focus:ring-baton focus:ring-offset-2 focus:ring-offset-charcoal"
              >
                Pro Calculator →
              </Link>
              <span className="font-mono text-xs text-[#9BA1AA] tabular-nums">
                Updated {formatUtcTimestamp(latest.snapshot_ts)}
              </span>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        {isPreview && previewReason && (
          <div
            id="preview-mode-banner"
            role="status"
            className="mb-6 rounded-lg border border-status-maturing/30 bg-status-maturing/10 px-4 py-3 text-xs font-medium text-status-maturing"
          >
            {previewReason}
          </div>
        )}

        <main className="space-y-6">
          <DailyTickerStrip
            ticker={ticker}
            liveP50Sats={latest.rent_p50_median}
            liveNetworkYieldSats={latest.network_yield_native}
          />
          <KpiScorecard latest={latest} />
          <HashrateTrendChart initialHistory={history} isPreview={isPreview} />
          <ImportDataCtaBanner siteUrl={siteUrl} googleSheetUrl={googleSheetUrl} />
        </main>

        <footer className="mt-10 flex flex-col gap-3 border-t border-hairline pt-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <span>
            Exclusive to Bitcoin XBT (Blake2b). Public endpoints serve delayed{" "}
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink">
              v_public_index_delayed
            </code>{" "}
            data only.
          </span>
          <nav aria-label="Public API Endpoints" className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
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
