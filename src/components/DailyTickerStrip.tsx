import { formatBtc, formatSats, formatSignedPct } from "@/lib/format";
import type { DailyTickerPayload, RefBandLabel } from "@/lib/types";

interface DailyTickerStripProps {
  ticker: DailyTickerPayload;
}

const BAND_STYLES: Record<RefBandLabel, { label: string; className: string }> = {
  LOW: {
    label: "LOW",
    className: "border-status-healthy/30 bg-status-healthy/10 text-status-healthy",
  },
  FAIR: {
    label: "FAIR",
    className: "border-status-maturing/30 bg-status-maturing/10 text-status-maturing",
  },
  HIGH: {
    label: "HIGH",
    className: "border-status-critical/30 bg-status-critical/10 text-status-critical",
  },
};

export function DailyTickerStrip({ ticker }: DailyTickerStripProps) {
  const band = BAND_STYLES[ticker.ref_band_label] ?? BAND_STYLES.FAIR;
  const dodPositive = (ticker.dod_delta_pct ?? 0) > 0;
  const dodNegative = (ticker.dod_delta_pct ?? 0) < 0;
  const dodClass = dodNegative
    ? "text-status-healthy"
    : dodPositive
      ? "text-status-critical"
      : "text-muted";

  return (
    <section
      aria-label="Daily XBT/Blake2b Clearing Ticker"
      className="ticker-strip px-4 py-3.5 sm:px-5"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-baton" aria-hidden="true" />
            <span className="font-mono text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
              Daily Ticker · {ticker.ticker_date} UTC
            </span>
          </div>

          <span className="hidden h-4 w-px bg-hairline sm:inline-block" aria-hidden="true" />

          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-xs font-medium text-muted">XBT/TH/d P50 Close</span>
            <span className="font-mono text-base font-semibold text-ink tabular-nums">
              {formatSats(ticker.p50_close, 0)}
            </span>
            <span className="font-mono text-xs text-muted tabular-nums">
              ({formatBtc(ticker.p50_close_btc_th_day, 8)})
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-muted">24h Δ</span>
            <span className={`font-mono font-semibold tabular-nums ${dodClass}`}>
              {ticker.dod_delta_pct === null
                ? "—"
                : `${dodNegative ? "▼" : dodPositive ? "▲" : ""} ${formatSignedPct(ticker.dod_delta_pct, 2)}`}
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-muted">7d Δ</span>
            <span className="font-mono font-medium text-ink tabular-nums">
              {formatSignedPct(ticker.wow_delta_pct, 2)}
            </span>
          </div>

          {ticker.rolling_30d_p25 !== null && ticker.rolling_30d_p75 !== null && (
            <div className="hidden items-center gap-1.5 text-xs text-muted xl:flex">
              <span>30D Band:</span>
              <span className="font-mono font-medium text-ink tabular-nums">
                {Math.round(ticker.rolling_30d_p25).toLocaleString("en-US")}–
                {Math.round(ticker.rolling_30d_p75).toLocaleString("en-US")} sats
              </span>
            </div>
          )}

          <span
            id="daily-ref-band-badge"
            className={`inline-flex items-center rounded-lg border px-2.5 py-0.5 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase ${band.className}`}
          >
            {band.label}
          </span>
        </div>
      </div>
    </section>
  );
}
