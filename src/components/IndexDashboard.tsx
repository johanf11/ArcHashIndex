import Link from "next/link";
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

const REGIME_META: Record<RegimeSignal, { label: string; className: string }> = {
  RENT_HASH: {
    label: "RENT HASH",
    className: "border-[#10b981]/35 bg-[#10b981]/10 text-[#34d399]",
  },
  NEUTRAL: {
    label: "NEUTRAL",
    className: "border-[#e5a00d]/35 bg-[#e5a00d]/10 text-[#f2b838]",
  },
  BUY_SPOT: {
    label: "BUY SPOT",
    className: "border-[#f43f5e]/35 bg-[#f43f5e]/10 text-[#fb7185]",
  },
};

export function IndexDashboard({ initialData, siteUrl, googleSheetUrl }: IndexDashboardProps) {
  const { isPreview, previewReason, latest, ticker, history } = initialData;
  const regime = latest.regime_signal ? REGIME_META[latest.regime_signal] : null;

  return (
    <div className="mx-auto min-h-screen w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <header className="flex flex-col gap-4 border-b border-hairline pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-ink-muted uppercase">
            ArcXBT · Decentralized Hashrate Benchmark
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            Arc Hash Index — Bitcoin XBT
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Blake2b rental clearing rates (<code className="font-mono text-xs text-ink">xbt_blake2b</code>) ·{" "}
            {latest.delay_minutes}-minute delayed public tier
          </p>
          <p className="mt-1.5 font-mono text-xs text-ink-muted tabular-nums">
            Marketplaces: <span className="text-ink-secondary">{latest.provider_count ?? "—"}</span> ·
            Rig Owners:{" "}
            <span className="text-ink-secondary">
              {latest.unique_owners_count !== null
                ? latest.unique_owners_count.toLocaleString("en-US")
                : "—"}
            </span>{" "}
            · Total Listed:{" "}
            <span className="text-ink-secondary">{formatHashrateTh(latest.total_listed_th)}</span> ·
            Available:{" "}
            <span className="text-ink-secondary">{formatHashrateTh(latest.available_th)}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/calculator"
            className="inline-flex items-center rounded border border-hairline-strong bg-surface px-2.5 py-1 font-mono text-[11px] font-medium text-ink-secondary transition-colors hover:border-amber/60 hover:text-amber"
          >
            Pro Calculator →
          </Link>
          {regime && (
            <span
              id="current-regime-badge"
              className={`inline-flex items-center rounded border px-2.5 py-1 font-mono text-[11px] font-semibold tracking-[0.08em] uppercase ${regime.className}`}
            >
              Regime: {regime.label}
            </span>
          )}
          <span className="font-mono text-xs text-ink-muted tabular-nums">
            Updated {formatUtcTimestamp(latest.snapshot_ts)}
          </span>
        </div>
      </header>

      {isPreview && previewReason && (
        <div
          id="preview-mode-banner"
          role="status"
          className="mt-4 rounded-md border border-[#e5a00d]/30 bg-[#e5a00d]/10 px-4 py-2.5 text-xs text-[#f2b838]"
        >
          {previewReason}
        </div>
      )}

      <main className="mt-5 space-y-5">
        <DailyTickerStrip ticker={ticker} />
        <KpiScorecard latest={latest} />
        <HashrateTrendChart initialHistory={history} isPreview={isPreview} />
        <ImportDataCtaBanner siteUrl={siteUrl} googleSheetUrl={googleSheetUrl} />
      </main>

      <footer className="mt-8 flex flex-col gap-2 border-t border-hairline pt-4 text-[11px] text-ink-muted sm:flex-row sm:items-center sm:justify-between">
        <span>
          Exclusive to Bitcoin XBT (Blake2b). Public endpoints serve delayed{" "}
          <code className="font-mono text-ink-secondary">v_public_index_delayed</code> data only.
        </span>
        <nav aria-label="Public API Endpoints" className="flex flex-wrap items-center gap-4 font-mono">
          <a href="/api/v1/index/latest" className="hover:text-ink">
            /index/latest
          </a>
          <a href="/api/v1/index/ticker" className="hover:text-ink">
            /index/ticker
          </a>
          <a href="/api/v1/index/history?range=30d" className="hover:text-ink">
            /index/history
          </a>
          <a href="/api/v1/arc-hash-index.csv" className="hover:text-ink">
            /arc-hash-index.csv
          </a>
        </nav>
      </footer>
    </div>
  );
}
