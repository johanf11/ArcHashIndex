"use client";

import { useState } from "react";
import {
  Area,
  Bar,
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
import type { HistoryPayload, HistoryRange } from "@/lib/types";

interface HashrateTrendChartProps {
  initialHistory: HistoryPayload;
  isPreview: boolean;
}

const CHART_RANGES: Array<{ id: HistoryRange; label: string }> = [
  { id: "1d", label: "1D" },
  { id: "7d", label: "7D" },
  { id: "30d", label: "30D" },
  { id: "90d", label: "90D" },
  { id: "all", label: "ALL" },
];

type UnitMode = "sats" | "btc";

export function HashrateTrendChart({ initialHistory, isPreview }: HashrateTrendChartProps) {
  const [range, setRange] = useState<HistoryRange>(initialHistory.range);
  const [unit, setUnit] = useState<UnitMode>("sats");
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

  const chartData = history.points.map((pt) => ({
    ts: pt.snapshot_ts,
    label: useIntradayTicks ? formatUtcTime(pt.snapshot_ts) : formatUtcShort(pt.snapshot_ts),
    p50: unit === "sats" ? pt.rent_p50_median : pt.rent_btc_th_day_p50,
    yieldVal: unit === "sats" ? pt.network_yield_native : pt.network_yield_btc_th_day,
    utilization: pt.utilization_pct,
    newlyRentedTh: pt.newly_rented_th ?? null,
  }));

  const maxFlowTh = chartData.reduce(
    (acc, d) => (d.newlyRentedTh !== null && d.newlyRentedTh > acc ? d.newlyRentedTh : acc),
    0
  );
  const hasFlowBars = maxFlowTh > 0;

  const latestPoint = history.points.length > 0 ? history.points[history.points.length - 1] : null;
  const latestTurnover = latestPoint?.turnover_rate_pct ?? null;
  const latestNewFlow = latestPoint?.newly_rented_th ?? null;
  const latestVol24h = latestPoint?.implied_vol_usd_24h ?? null;

  return (
    <section aria-label="P50 vs Intrinsic Network Yield Trend" className="panel p-5 sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
            P50 Clearing Rate vs. Intrinsic Network Yield
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Delayed 30 min · Independent XBT (Blake2b) order-book median benchmark
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Chart unit toggle"
            className="inline-flex rounded-lg border border-hairline bg-surface p-0.5"
          >
            <button
              id="chart-unit-sats"
              type="button"
              onClick={() => setUnit("sats")}
              className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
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
              className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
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
            className="inline-flex rounded-lg border border-hairline bg-surface p-0.5"
          >
            {CHART_RANGES.map((item) => (
              <button
                key={item.id}
                id={`chart-range-${item.id}`}
                type="button"
                disabled={loading}
                onClick={() => handleRangeChange(item.id)}
                className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors ${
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

      <div className="mt-5 h-[320px] w-full sm:h-[360px]">
        {chartData.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-hairline bg-canvas text-xs text-muted">
            No delayed snapshots available for this timeframe yet.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 12, left: 4, bottom: 4 }}>
              <defs>
                <linearGradient id="p50BatonFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#FF5700" stopOpacity={0.14} />
                  <stop offset="95%" stopColor="#FF5700" stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#E2DFD7" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: "#6B7280", fontSize: 11, fontFamily: "var(--font-ibm-plex-mono), monospace" }}
                axisLine={{ stroke: "#E2DFD7" }}
                tickLine={false}
                minTickGap={28}
              />
              <YAxis
                yAxisId="price"
                tick={{ fill: "#6B7280", fontSize: 11, fontFamily: "var(--font-ibm-plex-mono), monospace" }}
                axisLine={false}
                tickLine={false}
                width={unit === "sats" ? 58 : 78}
                domain={["auto", "auto"]}
                tickFormatter={(v: number) =>
                  unit === "sats" ? v.toLocaleString("en-US") : v.toFixed(6)
                }
              />
              {hasFlowBars && (
                <YAxis
                  yAxisId="flow"
                  orientation="right"
                  hide
                  domain={[0, Math.ceil(maxFlowTh * 3.5)]}
                />
              )}
              <Tooltip
                contentStyle={{
                  backgroundColor: "#FFFFFF",
                  border: "1px solid #E2DFD7",
                  borderRadius: "8px",
                  boxShadow: "0 4px 12px rgba(12, 13, 15, 0.08)",
                  fontSize: "12px",
                  fontFamily: "var(--font-ibm-plex-mono), monospace",
                  color: "#0C0D0F",
                }}
                labelStyle={{
                  color: "#6B7280",
                  marginBottom: "4px",
                  fontWeight: 500,
                }}
                labelFormatter={(_, payload) => {
                  const rawTs = payload?.[0]?.payload?.ts as string | undefined;
                  return rawTs ? formatUtcTimestamp(rawTs) : "";
                }}
                formatter={(value, name) => {
                  const numeric = typeof value === "number" ? value : Number(value);
                  if (name === "newlyRentedTh") {
                    return [formatHashrateTh(numeric), "New Rental Flow"];
                  }
                  const formatted =
                    unit === "sats" ? formatSats(numeric, 0) : formatBtc(numeric, 8);
                  return [formatted, name === "p50" ? "P50 Clearing Rate" : "Intrinsic Network Yield"];
                }}
              />
              {hasFlowBars && (
                <Bar
                  yAxisId="flow"
                  dataKey="newlyRentedTh"
                  name="newlyRentedTh"
                  fill="#FF5700"
                  fillOpacity={0.18}
                  stroke="#E2DFD7"
                  strokeWidth={0.5}
                  radius={[2, 2, 0, 0]}
                  maxBarSize={14}
                  isAnimationActive={false}
                />
              )}
              <Area
                yAxisId="price"
                type="monotone"
                dataKey="p50"
                name="p50"
                stroke="#FF5700"
                strokeWidth={2.25}
                fill="url(#p50BatonFill)"
                isAnimationActive={false}
              />
              <Line
                yAxisId="price"
                type="monotone"
                dataKey="yieldVal"
                name="yieldVal"
                stroke="#0C0D0F"
                strokeWidth={1.75}
                strokeDasharray="5 4"
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3 text-[11px] text-muted">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="inline-flex items-center gap-2">
            <span className="h-0.5 w-4 bg-baton" aria-hidden="true" />
            <span className="font-medium text-ink">Arc Hash Index P50</span>
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-0 w-4 border-t-2 border-dashed border-charcoal" aria-hidden="true" />
            <span className="font-medium text-ink">Intrinsic Network Yield</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-[2px] border border-hairline bg-baton/20"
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
