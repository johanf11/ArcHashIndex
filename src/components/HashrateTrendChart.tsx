"use client";

import { useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatBtc, formatPct, formatSats, formatSignedPct, formatUtcShort, formatUtcTimestamp } from "@/lib/format";
import type { HistoryPayload, HistoryRange } from "@/lib/types";

interface HashrateTrendChartProps {
  initialHistory: HistoryPayload;
  isPreview: boolean;
}

const CHART_RANGES: Array<{ id: HistoryRange; label: string }> = [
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
      const days = nextRange === "7d" ? 7 : nextRange === "30d" ? 30 : 90;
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

  const chartData = history.points.map((pt) => ({
    ts: pt.snapshot_ts,
    label: formatUtcShort(pt.snapshot_ts),
    p50: unit === "sats" ? pt.rent_p50_median : pt.rent_btc_th_day_p50,
    yieldVal: unit === "sats" ? pt.network_yield_native : pt.network_yield_btc_th_day,
    utilization: pt.utilization_pct,
  }));

  return (
    <section aria-label="P50 vs Intrinsic Network Yield Trend" className="panel p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-ink">
            P50 Clearing Rate vs. Intrinsic Network Yield
          </h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            Delayed 30 min · Independent XBT (Blake2b) order-book median benchmark
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Chart unit toggle"
            className="inline-flex rounded-md border border-hairline bg-canvas p-0.5"
          >
            <button
              id="chart-unit-sats"
              type="button"
              onClick={() => setUnit("sats")}
              className={`rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                unit === "sats"
                  ? "bg-surface-elevated text-ink"
                  : "text-ink-muted hover:text-ink-secondary"
              }`}
            >
              sats/TH/d
            </button>
            <button
              id="chart-unit-btc"
              type="button"
              onClick={() => setUnit("btc")}
              className={`rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                unit === "btc"
                  ? "bg-surface-elevated text-ink"
                  : "text-ink-muted hover:text-ink-secondary"
              }`}
            >
              BTC/TH/d
            </button>
          </div>

          <div
            role="group"
            aria-label="Chart timeframe selector"
            className="inline-flex rounded-md border border-hairline bg-canvas p-0.5"
          >
            {CHART_RANGES.map((item) => (
              <button
                key={item.id}
                id={`chart-range-${item.id}`}
                type="button"
                disabled={loading}
                onClick={() => handleRangeChange(item.id)}
                className={`rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                  range === item.id
                    ? "bg-amber/15 text-amber"
                    : "text-ink-muted hover:text-ink-secondary"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <p className="mt-3 rounded border border-crimson/30 bg-crimson/10 px-3 py-2 text-xs text-[#fb7185]">
          {error}
        </p>
      )}

      <div className="mt-5 h-[320px] w-full sm:h-[360px]">
        {chartData.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded border border-dashed border-hairline text-xs text-ink-muted">
            No delayed snapshots available for this timeframe yet.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 12, left: 4, bottom: 4 }}>
              <defs>
                <linearGradient id="p50AmberFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#e5a00d" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#e5a00d" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#1f2630" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: "#64748b", fontSize: 11, fontFamily: "var(--font-jetbrains-mono)" }}
                axisLine={{ stroke: "#1f2630" }}
                tickLine={false}
                minTickGap={28}
              />
              <YAxis
                tick={{ fill: "#64748b", fontSize: 11, fontFamily: "var(--font-jetbrains-mono)" }}
                axisLine={false}
                tickLine={false}
                width={unit === "sats" ? 58 : 78}
                domain={["auto", "auto"]}
                tickFormatter={(v: number) =>
                  unit === "sats" ? v.toLocaleString("en-US") : v.toFixed(6)
                }
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#0e1217",
                  border: "1px solid #2c3542",
                  borderRadius: "8px",
                  fontSize: "12px",
                  fontFamily: "var(--font-jetbrains-mono)",
                  color: "#f1f5f9",
                }}
                labelFormatter={(_, payload) => {
                  const rawTs = payload?.[0]?.payload?.ts as string | undefined;
                  return rawTs ? formatUtcTimestamp(rawTs) : "";
                }}
                formatter={(value, name) => {
                  const numeric = typeof value === "number" ? value : Number(value);
                  const formatted =
                    unit === "sats" ? formatSats(numeric, 0) : formatBtc(numeric, 8);
                  return [formatted, name === "p50" ? "P50 Clearing Rate" : "Intrinsic Network Yield"];
                }}
              />
              <Area
                type="monotone"
                dataKey="p50"
                name="p50"
                stroke="#e5a00d"
                strokeWidth={2}
                fill="url(#p50AmberFill)"
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="yieldVal"
                name="yieldVal"
                stroke="#38bdf8"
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

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3 text-[11px] text-ink-muted">
        <div className="flex items-center gap-5">
          <span className="inline-flex items-center gap-2">
            <span className="h-0.5 w-4 bg-amber" aria-hidden="true" />
            <span className="text-ink-secondary">Arc Hash Index P50</span>
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-0 w-4 border-t-2 border-dashed border-sky" aria-hidden="true" />
            <span className="text-ink-secondary">Intrinsic Network Yield</span>
          </span>
        </div>
        <span className="font-mono tabular-nums">
          {loading ? "Refreshing..." : `${history.points.length} delayed observations`}
        </span>
      </div>

      {history.monthly_teasers.length > 0 && (
        <div className="mt-5 border-t border-hairline pt-4">
          <h3 className="text-[11px] font-semibold tracking-[0.08em] text-ink-muted uppercase">
            Public Monthly Teaser Rollups
          </h3>
          <div className="mt-2.5 overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-hairline text-[11px] font-medium text-ink-muted uppercase">
                  <th className="py-2 pr-4">Period</th>
                  <th className="py-2 pr-4 text-right">P25</th>
                  <th className="py-2 pr-4 text-right">P50 Median</th>
                  <th className="py-2 pr-4 text-right">P75</th>
                  <th className="py-2 pr-4 text-right">Avg Util</th>
                  <th className="py-2 text-right">MoM Δ</th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {history.monthly_teasers.map((row) => (
                  <tr
                    key={`${row.period_type}-${row.period_month}`}
                    className="border-b border-hairline/60 last:border-b-0"
                  >
                    <td className="py-2 pr-4 text-ink-secondary">
                      {row.period_month.slice(0, 7)}{" "}
                      <span className="font-sans text-[10px] text-ink-muted uppercase">
                        ({row.period_type})
                      </span>
                    </td>
                    <td className="py-2 pr-4 text-right text-ink-secondary">
                      {formatSats(row.p25_median, 0)}
                    </td>
                    <td className="py-2 pr-4 text-right font-medium text-amber">
                      {formatSats(row.p50_median, 0)}
                    </td>
                    <td className="py-2 pr-4 text-right text-ink-secondary">
                      {formatSats(row.p75_median, 0)}
                    </td>
                    <td className="py-2 pr-4 text-right text-ink-secondary">
                      {formatPct(row.avg_utilization_pct, 1)}
                    </td>
                    <td className="py-2 text-right text-ink-secondary">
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
