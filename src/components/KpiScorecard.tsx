import {
  formatBtc,
  formatHashrateTh,
  formatPct,
  formatSats,
  formatSignedPct,
  formatUsd,
} from "@/lib/format";
import type { LatestIndexPayload } from "@/lib/types";

interface KpiScorecardProps {
  latest: LatestIndexPayload;
}

export function KpiScorecard({ latest }: KpiScorecardProps) {
  const rawPremiumPct =
    latest.network_yield_native && latest.network_yield_native > 0
      ? ((latest.rent_p50_median - latest.network_yield_native) / latest.network_yield_native) * 100
      : null;

  const ceilingHeadroomPct =
    latest.max_bid_ceiling && latest.rent_p50_median > 0
      ? ((latest.max_bid_ceiling - latest.rent_p50_median) / latest.rent_p50_median) * 100
      : null;

  const utilizationClamped =
    latest.utilization_pct !== null ? Math.min(Math.max(latest.utilization_pct, 0), 100) : 0;

  return (
    <section
      aria-label="Arc Hash Index KPI Scorecard"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5"
    >
      {/* 1. Arc Hash Index P50 */}
      <article className="panel flex flex-col justify-between p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
            Arc Hash Index P50
          </span>
          <span className="h-2 w-2 rounded-full bg-baton" aria-hidden="true" />
        </div>
        <div className="mt-3">
          <div className="font-mono text-2xl font-semibold tracking-tight text-baton tabular-nums">
            {formatSats(latest.rent_p50_median, 0)}
          </div>
          <div className="mt-1 font-mono text-xs text-muted tabular-nums">
            {formatBtc(latest.rent_btc_th_day_p50, 8)} / TH/d
          </div>
        </div>
        <div className="mt-3 border-t border-hairline pt-2.5 text-[11px] text-muted tabular-nums">
          {latest.rent_usd_th_day_p50 !== null ? (
            <div className="flex items-center justify-between gap-1.5">
              <span>Fuel Price</span>
              <span className="font-mono font-semibold text-ink">
                {formatUsd(latest.rent_usd_th_day_p50, 3)} / TH/d
              </span>
            </div>
          ) : (
            "Median ask across valid Blake2b rigs"
          )}
        </div>
      </article>

      {/* 2. Intrinsic Network Yield */}
      <article className="panel flex flex-col justify-between p-4">
        <div className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
          Intrinsic Network Yield
        </div>
        <div className="mt-3">
          <div className="font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {formatSats(latest.network_yield_native, 0)}
          </div>
          <div className="mt-1 font-mono text-xs text-muted tabular-nums">
            {rawPremiumPct !== null
              ? `P50 vs Yield: ${formatSignedPct(rawPremiumPct, 1)}`
              : "100% uptime · 0% pool fee"}
          </div>
        </div>
        <div className="mt-3 border-t border-hairline pt-2.5 font-mono text-[11px] text-muted tabular-nums">
          {latest.xbt_net_hash_ths !== null
            ? `Net hash ${(latest.xbt_net_hash_ths / 1000).toFixed(2)} PH/s`
            : "Theoretical Blake2b subsidy yield"}
        </div>
      </article>

      {/* 3. All-In Cost @ 85% Eff */}
      <article className="panel flex flex-col justify-between p-4">
        <div className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
          All-In Cost @ 85% Eff
        </div>
        <div className="mt-3">
          <div className="font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {formatSats(latest.rent_all_in_85_eff_p50, 0)}
          </div>
          <div className="mt-1 font-mono text-xs text-muted tabular-nums">
            {formatBtc(latest.rent_all_in_85_eff_p50 / 100_000_000, 8)} / TH/d
          </div>
        </div>
        <div className="mt-3 border-t border-hairline pt-2.5 text-[11px] tracking-[-0.01em] text-muted whitespace-nowrap">
          Inc. 3.0% fee &amp; 15% delivery haircut
        </div>
      </article>

      {/* 4. Target Max Bid Ceiling (+20%) */}
      <article className="panel flex flex-col justify-between p-4">
        <div className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
          Target Max Bid (+20%)
        </div>
        <div className="mt-3">
          <div className="font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {formatSats(latest.max_bid_ceiling, 0)}
          </div>
          <div className="mt-1 font-mono text-xs text-muted tabular-nums">
            {ceilingHeadroomPct !== null
              ? `Headroom: ${formatSignedPct(ceilingHeadroomPct, 1)}`
              : "Yield × 1.20 entry discipline"}
          </div>
        </div>
        <div className="mt-3 border-t border-hairline pt-2.5 text-[11px] text-muted">
          Disciplined raw bid cap rule
        </div>
      </article>

      {/* 5. Utilization % */}
      <article className="panel flex flex-col justify-between p-4">
        <div className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
          Utilization Rate
        </div>
        <div className="mt-3">
          <div className="font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {formatPct(latest.utilization_pct, 1)}
          </div>
          <div
            className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface"
            role="progressbar"
            aria-valuenow={Math.round(utilizationClamped)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Marketplace hashrate utilization"
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${utilizationClamped}%`,
                backgroundColor:
                  utilizationClamped > 80
                    ? "#C93B2B"
                    : utilizationClamped < 40
                      ? "#168A56"
                      : "#C27803",
              }}
            />
          </div>
        </div>
        <div className="mt-3 space-y-1 border-t border-hairline pt-2.5 font-mono text-[11px] text-muted tabular-nums">
          <div className="flex items-center justify-between gap-2">
            <span>Listed: {formatHashrateTh(latest.total_listed_th)}</span>
            <span className="font-medium text-ink">Avail: {formatHashrateTh(latest.available_th)}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>
              Owners:{" "}
              {latest.unique_owners_count !== null
                ? latest.unique_owners_count.toLocaleString("en-US")
                : "—"}
            </span>
            <span>
              {latest.active_rigs_count !== null
                ? `${latest.active_rigs_count.toLocaleString("en-US")} rigs`
                : "—"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>
              Marketplaces: {latest.provider_count !== null ? latest.provider_count : "—"}
            </span>
          </div>
        </div>
      </article>
    </section>
  );
}
