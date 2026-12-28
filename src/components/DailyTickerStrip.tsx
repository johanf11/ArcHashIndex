import { formatBtc, formatSats, formatSignedPct } from "@/lib/format";
import type { DailyTickerPayload, RefBandLabel } from "@/lib/types";

interface DailyTickerStripProps {
  ticker: DailyTickerPayload;
  liveP50Sats?: number | null;
  liveNetworkYieldSats?: number | null;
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

export function DailyTickerStrip({
  ticker,
  liveP50Sats,
  liveNetworkYieldSats,
}: DailyTickerStripProps) {
  const band = BAND_STYLES[ticker.ref_band_label] ?? BAND_STYLES.FAIR;
  const dodPositive = (ticker.dod_delta_pct ?? 0) > 0;
  const dodNegative = (ticker.dod_delta_pct ?? 0) < 0;
  const dodClass = dodNegative
    ? "text-status-healthy"
    : dodPositive
      ? "text-status-critical"
      : "text-muted";

  // Live spread: Hashprice vs. P50 (positive = Hashprice > P50, favorable raw baseline for renting hash)
  const refP50 = liveP50Sats ?? ticker.p50_close;
  const refYield = liveNetworkYieldSats ?? ticker.network_yield_native;
  const hashpriceVsP50Pct =
    refYield !== null && refYield > 0 && refP50 > 0
      ? ((refYield - refP50) / refP50) * 100
      : null;

  const hashpriceVsP50Class =
    hashpriceVsP50Pct === null
      ? "border-hairline bg-surface-elevated text-muted"
      : hashpriceVsP50Pct > 2
        ? "border-status-healthy/30 bg-status-healthy/10 text-status-healthy"
        : hashpriceVsP50Pct < -2
          ? "border-status-critical/30 bg-status-critical/10 text-status-critical"
          : "border-status-maturing/30 bg-status-maturing/10 text-status-maturing";

  const has30dBand = ticker.rolling_30d_p25 !== null && ticker.rolling_30d_p75 !== null;
  const bandMin = has30dBand ? Math.round(ticker.rolling_30d_p25!) : null;
  const bandMax = has30dBand ? Math.round(ticker.rolling_30d_p75!) : null;
  const isEarlyBand =
    has30dBand && (bandMin === bandMax || ticker.wow_delta_pct === null);

  return (
    <section
      aria-label="Daily BTC/TH/d Clearing Ticker"
      className="ticker-strip px-4 py-3 sm:px-5"
    >
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span className="h-2 w-2 rounded-full bg-baton" aria-hidden="true" />
            <span className="font-mono text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
              Daily Ticker · {ticker.ticker_date} UTC
            </span>
          </div>

          <span className="hidden h-4 w-px bg-hairline sm:inline-block" aria-hidden="true" />

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="text-xs font-medium text-muted whitespace-nowrap">
              BTC/TH/d (P50)
            </span>
            <span className="font-mono text-base font-semibold text-ink tabular-nums whitespace-nowrap">
              {formatSats(ticker.p50_close, 0)}
            </span>
            <span className="font-mono text-xs text-muted tabular-nums whitespace-nowrap">
              ({formatBtc(ticker.p50_close_btc_th_day, 8)})
            </span>
            {hashpriceVsP50Pct !== null && (
              <span
                id="ticker-vs-yield-badge"
                title="Hashprice compared to P50 rental ask (positive = Hashprice above P50)"
                className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap ${hashpriceVsP50Class}`}
              >
                Hashprice vs. P50: {formatSignedPct(hashpriceVsP50Pct, 1)}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
          <div
            className="flex items-center gap-1.5 text-xs whitespace-nowrap"
            title={
              ticker.dod_delta_pct === null
                ? "Requires at least 2 daily UTC closes"
                : "24-hour day-over-day P50 change"
            }
          >
            <span className="text-muted">24h Δ</span>
            <span className={`font-mono font-semibold tabular-nums ${dodClass}`}>
              {ticker.dod_delta_pct === null
                ? "—"
                : `${dodNegative ? "▼" : dodPositive ? "▲" : ""} ${formatSignedPct(ticker.dod_delta_pct, 2)}`}
            </span>
          </div>

          <div
            className="flex items-center gap-1.5 text-xs whitespace-nowrap"
            title={
              ticker.wow_delta_pct === null
                ? "Requires at least 7 daily UTC closes"
                : "7-day week-over-week P50 change"
            }
          >
            <span className="text-muted">7d Δ</span>
            <span className="font-mono font-medium text-ink tabular-nums">
              {formatSignedPct(ticker.wow_delta_pct, 2)}
            </span>
          </div>

          {has30dBand && bandMin !== null && bandMax !== null && (
            <div
              className="hidden items-center gap-1.5 text-xs text-muted whitespace-nowrap xl:flex"
              title={
                isEarlyBand
                  ? "Rolling 30D P25–P75 band expands automatically as daily UTC closes accumulate"
                  : "Rolling 30-day P25–P75 clearing range"
              }
            >
              <span>30D Band:</span>
              <span className="font-mono font-medium text-ink tabular-nums">
                {bandMin.toLocaleString("en-US")}–{bandMax.toLocaleString("en-US")} sats
              </span>
              {isEarlyBand && (
                <span className="text-[10px] text-muted/80">(building)</span>
              )}
            </div>
          )}

          <span
            id="daily-ref-band-badge"
            className={`inline-flex items-center rounded-lg border px-2.5 py-0.5 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase whitespace-nowrap ${band.className}`}
          >
            {band.label}
          </span>
        </div>
      </div>
    </section>
  );
}
