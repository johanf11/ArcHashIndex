import { KpiInfoTooltip } from "@/components/KpiInfoTooltip";
import { formatBtc, formatSats, formatSignedPct } from "@/lib/format";
import type { DailyTickerPayload } from "@/lib/types";

interface DailyTickerStripProps {
  ticker: DailyTickerPayload;
  liveP50Sats?: number | null;
  liveNetworkYieldSats?: number | null;
}

export function DailyTickerStrip({ ticker }: DailyTickerStripProps) {
  const dodPositive = (ticker.dod_delta_pct ?? 0) > 0;
  const dodNegative = (ticker.dod_delta_pct ?? 0) < 0;
  const dodClass = dodNegative
    ? "text-status-healthy"
    : dodPositive
      ? "text-status-critical"
      : "text-muted";

  const has30dBand = ticker.rolling_30d_p25 !== null && ticker.rolling_30d_p75 !== null;
  const bandMin = has30dBand ? Math.round(ticker.rolling_30d_p25!) : null;
  const bandMax = has30dBand ? Math.round(ticker.rolling_30d_p75!) : null;
  const isEarlyBand =
    has30dBand && (bandMin === bandMax || ticker.wow_delta_pct === null);

  return (
    <section
      aria-label="Daily Rolling P50 Ticker"
      className="ticker-strip relative z-30 px-4 py-3 sm:px-5"
    >
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-4">
        {/* Left Cluster: Label + Headline Rolling P50 + Info Tooltip */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span className="h-2 w-2 rounded-full bg-baton" aria-hidden="true" />
            <span className="font-mono text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
              Daily Ticker · {ticker.ticker_date} UTC
            </span>
          </div>

          <span className="hidden h-4 w-px bg-hairline sm:inline-block" aria-hidden="true" />

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-muted">
              <span className="whitespace-nowrap">Rolling P50 (BTC/TH/d)</span>
              <KpiInfoTooltip
                label="Daily Rolling P50 Average"
                title="Daily Rolling P50 Average"
                definition="The rolling 24-hour median (P50) daily rental ask for 1 TH/s of BLAKE2b hashrate across delayed public snapshots. It smooths out single-snapshot noise, which is why it may differ slightly from the live Arc Hash Index P50 card below."
                formula="Rolling P50 = Median(P50 asks over trailing 24h UTC)"
                desktopAlign="center"
              />
            </span>
            <span className="font-mono text-base font-semibold text-ink tabular-nums whitespace-nowrap">
              {formatSats(ticker.p50_close, 0)}
            </span>
            <span className="font-mono text-xs text-muted tabular-nums whitespace-nowrap">
              ({formatBtc(ticker.p50_close_btc_th_day, 8)})
            </span>
          </div>
        </div>

        {/* Right Cluster: Changes & Range, Vertically Centered */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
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

          <span className="h-3.5 w-px bg-hairline" aria-hidden="true" />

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
            <>
              <span className="h-3.5 w-px bg-hairline" aria-hidden="true" />
              <div
                className="flex items-center gap-1.5 text-xs text-muted whitespace-nowrap"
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
            </>
          )}
        </div>
      </div>
    </section>
  );
}
