"use client";

import { useState } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { KpiInfoTooltip } from "@/components/KpiInfoTooltip";
import {
  formatBtc,
  formatHashrateTh,
  formatPct,
  formatSats,
  formatSignedPct,
  formatUsd,
  formatUtcShort,
  formatUtcTime,
  formatUtcTimestamp,
} from "@/lib/format";
import { DASHBOARD_COPY, type Locale } from "@/lib/i18n";
import type { HashpriceStatus, HistoryPayload, HistoryRange } from "@/lib/types";

interface HashrateTrendChartProps {
  initialHistory: HistoryPayload;
  isPreview: boolean;
  locale?: Locale;
}

const CHART_RANGES: Array<{ id: HistoryRange; label: string }> = [
  { id: "1d", label: "1D" },
  { id: "7d", label: "7D" },
  { id: "30d", label: "30D" },
  { id: "90d", label: "90D" },
  { id: "all", label: "ALL" },
];

type UnitMode = "sats" | "btc";

interface ChartDatum {
  ts: string;
  label: string;
  p50: number;
  hashpriceVal: number | null;
  p50Sats: number;
  hashpriceSats: number | null;
  hashpriceUsd: number | null;
  hashpriceStatus: HashpriceStatus;
  hashpriceSource: string;
  hashpriceIsStale: boolean;
  utilization: number | null;
  newlyRentedTh: number | null;
}

interface SharedTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: ChartDatum }>;
  unit: UnitMode;
}

function SharedTerminalTooltip({ active, payload, unit }: SharedTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const point = payload[0]?.payload;
  if (!point) return null;

  const p50Formatted =
    unit === "sats" ? formatSats(point.p50, 0) : formatBtc(point.p50, 8);
  const hashpriceFormatted =
    point.hashpriceVal !== null
      ? unit === "sats"
        ? formatSats(point.hashpriceVal, 0)
        : formatBtc(point.hashpriceVal, 8)
      : "—";
  const hashpriceVsP50Pct =
    point.hashpriceSats !== null && point.hashpriceSats > 0 && point.p50Sats > 0
      ? ((point.hashpriceSats - point.p50Sats) / point.p50Sats) * 100
      : null;
  const statusTag =
    point.hashpriceStatus === "fallback" || point.hashpriceIsStale
      ? "fallback"
      : point.hashpriceStatus === "delayed"
        ? "delayed"
        : null;

  return (
    <div className="rounded-xl border border-hairline bg-surface-elevated px-3.5 py-2.5 text-xs text-ink shadow-lg">
      <div className="mb-1.5 font-sans text-[11px] font-medium text-muted">
        {formatUtcTimestamp(point.ts)}
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-5">
          <span className="inline-flex items-center gap-1.5 font-sans text-muted">
            <span className="h-2 w-2 rounded-full bg-baton" aria-hidden="true" />
            <span>P50 Clearing Rate</span>
          </span>
          <span className="font-mono font-semibold text-ink tabular-nums">{p50Formatted}</span>
        </div>
        <div className="flex items-center justify-between gap-5">
          <span className="inline-flex items-center gap-1.5 font-sans text-muted">
            <span className="h-0 w-2 border-t-2 border-dashed border-ink/70" aria-hidden="true" />
            <span>Hashprice</span>
            {statusTag && (
              <span className="rounded-full border border-hairline bg-surface px-1.5 py-0 text-[10px] font-medium text-muted">
                {statusTag}
              </span>
            )}
          </span>
          <span className="font-mono font-medium text-ink tabular-nums">
            {hashpriceFormatted}
            {point.hashpriceUsd !== null && (
              <span className="ml-1.5 text-[11px] text-muted">
                ({formatUsd(point.hashpriceUsd, 3)})
              </span>
            )}
            {hashpriceVsP50Pct !== null && (
              <span
                className={`ml-1.5 text-[11px] font-semibold ${
                  hashpriceVsP50Pct > 0 ? "text-status-healthy" : "text-status-maturing"
                }`}
              >
                ({formatSignedPct(hashpriceVsP50Pct, 1)})
              </span>
            )}
          </span>
        </div>
        <div className="flex items-center justify-between gap-5 border-t border-hairline/70 pt-1.5">
          <span className="inline-flex items-center gap-1.5 font-sans text-muted">
            <span
              className="h-2 w-2 rounded-[2px] border border-hairline bg-baton/30"
              aria-hidden="true"
            />
            <span>New Flow</span>
          </span>
          <span className="font-mono font-medium text-ink tabular-nums">
            {point.newlyRentedTh !== null ? formatHashrateTh(point.newlyRentedTh) : "—"}
          </span>
        </div>
      </div>
    </div>
  );
}

function computeTightPriceDomain(
  data: ChartDatum[],
  showHashprice: boolean,
  unit: UnitMode
): [number, number] | ["auto", "auto"] {
  const values: number[] = [];
  for (const d of data) {
    if (Number.isFinite(d.p50)) values.push(d.p50);
    if (showHashprice && d.hashpriceVal !== null && Number.isFinite(d.hashpriceVal)) {
      values.push(d.hashpriceVal);
    }
  }
  if (values.length === 0) return ["auto", "auto"];

  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = maxVal - minVal;

  if (span > 0) {
    const pad = span * 0.12;
    const low = Math.max(0, minVal - pad);
    const high = maxVal + pad;
    return unit === "sats" ? [Math.floor(low), Math.ceil(high)] : [low, high];
  }

  const fallbackPad = Math.max(minVal * 0.04, unit === "sats" ? 25 : 0.0000005);
  const low = Math.max(0, minVal - fallbackPad);
  const high = maxVal + fallbackPad;
  return unit === "sats" ? [Math.floor(low), Math.ceil(high)] : [low, high];
}

export function HashrateTrendChart({
  initialHistory,
  isPreview,
  locale = "en",
}: HashrateTrendChartProps) {
  const copy = DASHBOARD_COPY[locale];
  const [range, setRange] = useState<HistoryRange>(initialHistory.range);
  const [unit, setUnit] = useState<UnitMode>("sats");
  const [showYield, setShowYield] = useState<boolean>(true);
  const [history, setHistory] = useState<HistoryPayload>(initialHistory);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRangeChange(nextRange: HistoryRange) {
    setRange(nextRange);
    setError(null);

    if (isPreview) {
      const days =
        nextRange === "1d" ? 2 : nextRange === "7d" ? 7 : nextRange === "30d" ? 30 : 90;
      const sliced =
        nextRange === "all"
          ? initialHistory.points
          : initialHistory.points.slice(-Math.min(days, initialHistory.points.length));
      setHistory({ ...initialHistory, range: nextRange, points: sliced });
      return;
    }

    setLoading(true);
    try {
      const response = await fetch(`/api/v1/index/history?range=${nextRange}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Request failed (${response.status})`);
      }
      const nextPayload = (await response.json()) as HistoryPayload;
      setHistory(nextPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to refresh time-series data");
    } finally {
      setLoading(false);
    }
  }

  const firstTs =
    history.points.length > 0 ? new Date(history.points[0].snapshot_ts).getTime() : 0;
  const lastTs =
    history.points.length > 0
      ? new Date(history.points[history.points.length - 1].snapshot_ts).getTime()
      : 0;
  const visibleSpanHours =
    history.points.length > 1 && Number.isFinite(firstTs) && Number.isFinite(lastTs)
      ? (lastTs - firstTs) / 3_600_000
      : 0;
  const useIntradayTicks = range === "1d" || visibleSpanHours <= 48;

  const chartData: ChartDatum[] = history.points.map((pt) => {
    const hpSats = pt.hashprice_sats_th_day ?? pt.network_yield_native ?? null;
    const hpBtc =
      pt.hashprice_btc_th_day ?? (hpSats !== null ? hpSats / 100_000_000 : null);
    const hpUsd =
      pt.hashprice_usd_th_day ??
      (hpSats !== null && pt.btc_usd && pt.btc_usd > 0
        ? (hpSats / 100_000_000) * pt.btc_usd
        : null);
    const hpStatus: HashpriceStatus =
      pt.hashprice_status ??
      (pt.hashprice_sats_th_day !== undefined &&
      pt.hashprice_sats_th_day !== null &&
      !pt.hashprice_is_stale
        ? "delayed"
        : "fallback");
    const hpIsStale = Boolean(pt.hashprice_is_stale ?? pt.hashprice_sats_th_day === undefined);
    const hpSource = pt.hashprice_source ?? "fallback_derived";

    return {
      ts: pt.snapshot_ts,
      label: useIntradayTicks ? `${formatUtcTime(pt.snapshot_ts)} UTC` : formatUtcShort(pt.snapshot_ts),
      p50: unit === "sats" ? pt.rent_p50_median : pt.rent_btc_th_day_p50,
      hashpriceVal: unit === "sats" ? hpSats : hpBtc,
      p50Sats: pt.rent_p50_median,
      hashpriceSats: hpSats,
      hashpriceUsd: hpUsd,
      hashpriceStatus: hpStatus,
      hashpriceSource: hpSource,
      hashpriceIsStale: hpIsStale,
      utilization: pt.utilization_pct,
      newlyRentedTh: pt.newly_rented_th ?? null,
    };
  });

  const priceDomain = computeTightPriceDomain(chartData, showYield, unit);
  const yAxisWidth = unit === "sats" ? 58 : 78;

  const hasFlowBars = chartData.some((d) => d.newlyRentedTh !== null && d.newlyRentedTh > 0);

  const latestPoint = history.points.length > 0 ? history.points[history.points.length - 1] : null;
  const latestDatum = chartData.length > 0 ? chartData[chartData.length - 1] : null;
  const latestHashpriceIsFallback =
    latestDatum !== null &&
    (latestDatum.hashpriceStatus === "fallback" || latestDatum.hashpriceIsStale);
  const latestTurnover = latestPoint?.turnover_rate_pct ?? null;
  const latestNewFlow = latestPoint?.newly_rented_th ?? null;
  const latestVol24h = latestPoint?.implied_vol_usd_24h ?? null;

  return (
    <section
      aria-label="Hashprice vs. P50 Clearing Rate Trend"
      className="relative z-10 rounded-2xl border border-hairline bg-surface-elevated p-5 shadow-subtle sm:p-7"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
            {copy.chartTitle}
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            {copy.chartSubtitle}
            {latestPoint ? ` · As of ${formatUtcTimestamp(latestPoint.snapshot_ts)}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Chart unit toggle"
            className="inline-flex rounded-full border border-hairline bg-surface p-0.5"
          >
            <button
              id="chart-unit-sats"
              type="button"
              onClick={() => setUnit("sats")}
              className={`rounded-full px-3 py-1 font-mono text-[11px] font-medium transition-colors ${
                unit === "sats"
                  ? "bg-surface-elevated text-ink shadow-subtle"
                  : "text-muted hover:text-ink"
              }`}
            >
              sats/TH/d
            </button>
            <button
              id="chart-unit-btc"
              type="button"
              onClick={() => setUnit("btc")}
              className={`rounded-full px-3 py-1 font-mono text-[11px] font-medium transition-colors ${
                unit === "btc"
                  ? "bg-surface-elevated text-ink shadow-subtle"
                  : "text-muted hover:text-ink"
              }`}
            >
              BTC/TH/d
            </button>
          </div>

          <div
            role="group"
            aria-label="Chart timeframe selector"
            className="inline-flex rounded-full border border-hairline bg-surface p-0.5"
          >
            {CHART_RANGES.map((item) => (
              <button
                key={item.id}
                id={`chart-range-${item.id}`}
                type="button"
                disabled={loading}
                onClick={() => handleRangeChange(item.id)}
                className={`rounded-full px-3 py-1 font-mono text-[11px] font-semibold transition-colors ${
                  range === item.id
                    ? "bg-baton text-white"
                    : "text-muted hover:text-ink"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <p className="mt-3 rounded-lg border border-status-critical/30 bg-status-critical/10 px-3 py-2 text-xs font-medium text-status-critical">
          {error}
        </p>
      )}

      {/* 2-Pane Synchronized Chart */}
      <div className="mt-5 w-full">
        {chartData.length === 0 ? (
          <div className="flex h-[320px] items-center justify-center rounded-xl border border-dashed border-hairline bg-canvas text-xs text-muted sm:h-[360px]">
            No delayed snapshots available for this timeframe yet.
          </div>
        ) : (
          <div className="flex flex-col">
            {/* Top Pane (~75% height): P50 Clearing Rate + Hashprice */}
            <div className={hasFlowBars ? "h-[245px] w-full sm:h-[275px]" : "h-[320px] w-full sm:h-[360px]"}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={chartData}
                  syncId="arcHashTrend"
                  margin={{ top: 10, right: 12, left: 4, bottom: hasFlowBars ? 2 : 4 }}
                >
                  <defs>
                    <linearGradient id="p50BatonFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#FF5700" stopOpacity={0.14} />
                      <stop offset="95%" stopColor="#FF5700" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="var(--border-subtle)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    hide={hasFlowBars}
                    tick={{
                      fill: "#6B7280",
                      fontSize: 11,
                      fontFamily: "var(--font-ibm-plex-mono), monospace",
                    }}
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={false}
                    minTickGap={28}
                  />
                  <YAxis
                    tick={{
                      fill: "#6B7280",
                      fontSize: 11,
                      fontFamily: "var(--font-ibm-plex-mono), monospace",
                    }}
                    axisLine={false}
                    tickLine={false}
                    width={yAxisWidth}
                    domain={priceDomain}
                    tickFormatter={(v: number) =>
                      unit === "sats" ? v.toLocaleString("en-US") : v.toFixed(6)
                    }
                  />
                  <Tooltip
                    content={<SharedTerminalTooltip unit={unit} />}
                    cursor={{ stroke: "var(--border-strong)", strokeDasharray: "3 3" }}
                  />
                  <Area
                    type="linear"
                    dataKey="p50"
                    name="p50"
                    stroke="#FF5700"
                    strokeWidth={2.25}
                    fill="url(#p50BatonFill)"
                    dot={chartData.length <= 24 ? { r: 2.5, fill: "#FF5700", strokeWidth: 0 } : false}
                    activeDot={{ r: 4.5, fill: "#FF5700", stroke: "#FFFFFF", strokeWidth: 1.5 }}
                    isAnimationActive={false}
                  />
                  {showYield && (
                    <Line
                      type="linear"
                      dataKey="hashpriceVal"
                      name="hashpriceVal"
                      stroke="var(--text-primary)"
                      strokeOpacity={0.75}
                      strokeWidth={1.75}
                      strokeDasharray="5 4"
                      dot={false}
                      connectNulls
                      isAnimationActive={false}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            {/* Bottom Pane (~25% height): Independent 0-Based New Flow (TH/s) Bars */}
            {hasFlowBars && (
              <div className="mt-1 border-t border-hairline/70 pt-1.5">
                <div className="mb-0.5 flex items-center justify-between pl-1">
                  <span className="text-[11px] font-medium text-muted">
                    New Flow (TH/s)
                  </span>
                </div>
                <div className="h-[88px] w-full sm:h-[96px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={chartData}
                      syncId="arcHashTrend"
                      margin={{ top: 4, right: 12, left: 4, bottom: 2 }}
                    >
                      <CartesianGrid stroke="var(--border-subtle)" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{
                          fill: "#6B7280",
                          fontSize: 11,
                          fontFamily: "var(--font-ibm-plex-mono), monospace",
                        }}
                        axisLine={{ stroke: "var(--border-subtle)" }}
                        tickLine={false}
                        minTickGap={28}
                      />
                      <YAxis
                        tick={{
                          fill: "#6B7280",
                          fontSize: 10,
                          fontFamily: "var(--font-ibm-plex-mono), monospace",
                        }}
                        axisLine={false}
                        tickLine={false}
                        width={yAxisWidth}
                        tickCount={3}
                        domain={[0, "auto"]}
                        tickFormatter={(v: number) =>
                          v === 0 ? "0" : Math.round(v).toLocaleString("en-US")
                        }
                      />
                      <Tooltip
                        content={() => null}
                        cursor={{ fill: "rgba(255, 87, 0, 0.08)" }}
                      />
                      <Bar
                        dataKey="newlyRentedTh"
                        name="newlyRentedTh"
                        fill="#FF5700"
                        fillOpacity={0.28}
                        stroke="#E2DFD7"
                        strokeWidth={0.75}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={24}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Legend + Optional Intrinsic Yield Toggle + Live Flow Summary Strip */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3 text-[11px] text-muted">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="inline-flex items-center gap-2">
            <span className="h-0.5 w-4 bg-baton" aria-hidden="true" />
            <span className="font-medium text-ink">P50 Clearing Rate</span>
          </span>

          <button
            id="chart-toggle-intrinsic-yield"
            type="button"
            aria-pressed={showYield}
            onClick={() => setShowYield((prev) => !prev)}
            className={`inline-flex items-center gap-2 rounded-md border px-2 py-0.5 transition-colors ${
              showYield
                ? "border-charcoal/25 bg-surface text-ink"
                : "border-hairline bg-canvas text-muted hover:border-hairline-strong hover:text-ink"
            }`}
            title={
              showYield
                ? "Hide Hashprice line to focus on P50 movement"
                : "Overlay Hashprice dashed reference line"
            }
          >
            <span
              className={`h-0 w-3.5 border-t-2 border-dashed ${
                showYield ? "border-charcoal" : "border-muted/60"
              }`}
              aria-hidden="true"
            />
            <span className="font-medium">Hashprice</span>
            {latestHashpriceIsFallback && (
              <span className="rounded-full border border-status-maturing/30 bg-status-maturing/10 px-1.5 py-0 text-[10px] font-medium text-status-maturing">
                fallback
              </span>
            )}
          </button>

          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-[2px] border border-hairline bg-baton/30"
              aria-hidden="true"
            />
            <span className="font-medium text-ink">New Flow (TH/s)</span>
            <KpiInfoTooltip
              label="New Rental Flow"
              definition="Flow bars show newly rented TH/s per snapshot interval (t vs t−1 diff), helping distinguish quiet markets from active clearing."
              formula="New Flow = Newly Rented TH/s (snapshot t vs t−1)"
              desktopAlign="left"
            />
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono tabular-nums">
          <span>
            Turnover:{" "}
            <span className="font-medium text-ink">
              {latestTurnover !== null ? formatPct(latestTurnover, 1) : "—"}
            </span>
          </span>
          <span className="text-hairline-strong" aria-hidden="true">
            ·
          </span>
          <span>
            New Flow:{" "}
            <span className="font-medium text-ink">
              {latestNewFlow !== null ? formatHashrateTh(latestNewFlow) : "—"}
            </span>
          </span>
          <span className="text-hairline-strong" aria-hidden="true">
            ·
          </span>
          <span>
            Est. 24h Vol:{" "}
            <span className="font-medium text-ink">
              {latestVol24h !== null ? formatUsd(latestVol24h, 0) : "—"}
            </span>
          </span>
          <span className="text-hairline-strong" aria-hidden="true">
            ·
          </span>
          <span>
            {loading ? "Refreshing..." : `${history.points.length} delayed observations`}
          </span>
        </div>
      </div>

      {history.monthly_teasers.length > 0 && (
        <div className="mt-6 border-t border-hairline pt-5">
          <h3 className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
            Public Monthly Teaser Rollups
          </h3>
          <div className="mt-3 overflow-x-auto rounded-lg border border-hairline">
            <table className="w-full min-w-[540px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-hairline bg-surface text-[11px] font-semibold text-muted uppercase">
                  <th className="px-3 py-2.5">Period</th>
                  <th className="px-3 py-2.5 text-right">P25</th>
                  <th className="px-3 py-2.5 text-right">P50 Median</th>
                  <th className="px-3 py-2.5 text-right">P75</th>
                  <th className="px-3 py-2.5 text-right">Avg Util</th>
                  <th className="px-3 py-2.5 text-right">MoM Δ</th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {history.monthly_teasers.map((row) => (
                  <tr
                    key={`${row.period_type}-${row.period_month}`}
                    className="border-b border-hairline odd:bg-surface-elevated even:bg-surface/45 last:border-b-0"
                  >
                    <td className="px-3 py-2.5 text-ink">
                      {row.period_month.slice(0, 7)}{" "}
                      <span className="font-sans text-[10px] font-medium text-muted uppercase">
                        ({row.period_type})
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right text-muted">
                      {formatSats(row.p25_median, 0)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-baton">
                      {formatSats(row.p50_median, 0)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-muted">
                      {formatSats(row.p75_median, 0)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-ink">
                      {formatPct(row.avg_utilization_pct, 1)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-ink">
                      {formatSignedPct(row.mom_delta_pct, 1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
