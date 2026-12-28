import { KpiInfoTooltip } from "@/components/KpiInfoTooltip";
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

  const hashpriceUsdPerThDay =
    latest.network_yield_native !== null &&
    latest.btc_usd !== null &&
    latest.btc_usd > 0
      ? (latest.network_yield_native / 100_000_000) * latest.btc_usd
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
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
            <span className="h-1.5 w-1.5 rounded-full bg-baton" aria-hidden="true" />
            <span>Arc Hash Index P50</span>
          </span>
          <KpiInfoTooltip
            label="Arc Hash Index P50"
            definition="Median (middle) daily rental ask for 1 TH/s of BLAKE2b hashrate across active marketplace listings—resistant to extreme idle-rig outliers. USD Rate shows the same rate in USD."
            formula="P50 = Median(BTC/TH/d) | USD Rate = P50 × BTC/USD"
            desktopAlign="left"
          />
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
              <span>USD Rate</span>
              <span className="font-mono font-semibold text-ink">
                {formatUsd(latest.rent_usd_th_day_p50, 3)} / TH/d
              </span>
            </div>
          ) : (
            "Median ask across valid Blake2b rigs"
          )}
        </div>
      </article>

      {/* 2. Hashprice (100% Base) */}
      <article className="panel flex flex-col justify-between p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
            {rawPremiumPct !== null && (
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  rawPremiumPct < 0 ? "bg-status-healthy" : "bg-status-maturing"
                }`}
                aria-hidden="true"
              />
            )}
            <span>Hashprice (100% Base)</span>
          </span>
          <KpiInfoTooltip
            label="Hashprice (100% Base)"
            definition="Theoretical daily revenue earned by 1 TH/s at 100% uptime and 0% pool fee, converted to sats/TH/d at spot. Serves as the baseline floor for comparing rental asks. Reading the %: A negative value (green dot) means the median rental ask is below theoretical Hashprice (a raw discount before fees and efficiency loss). Positive (amber dot) means sellers are charging a premium."
            formula="Hashprice = (1 / TH_per_XBT_d) × (XBT/BTC) × 10^8"
          />
        </div>
        <div className="mt-3">
          <div className="font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {formatSats(latest.network_yield_native, 0)}
          </div>
          <div className="mt-1 font-mono text-xs text-muted tabular-nums">
            {rawPremiumPct !== null
              ? `P50 vs Hashprice: ${formatSignedPct(rawPremiumPct, 1)}`
              : "100% uptime · 0% pool fee"}
          </div>
          {latest.xbt_net_hash_ths !== null && (
            <div className="mt-0.5 font-mono text-[11px] text-muted/80 tabular-nums">
              Net hash {(latest.xbt_net_hash_ths / 1000).toFixed(2)} PH/s
            </div>
          )}
        </div>
        <div className="mt-3 border-t border-hairline pt-2.5 text-[11px] text-muted tabular-nums">
          {hashpriceUsdPerThDay !== null ? (
            <div className="flex items-center justify-between gap-1.5">
              <span>USD Rate</span>
              <span className="font-mono font-semibold text-ink">
                {formatUsd(hashpriceUsdPerThDay, 3)} / TH/d
              </span>
            </div>
          ) : (
            "100% uptime · 0% pool fee"
          )}
        </div>
      </article>

      {/* 3. All-In Cost @ 85% Eff */}
      <article className="panel flex flex-col justify-between p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
            All-In Cost @ 85% Eff
          </span>
          <KpiInfoTooltip
            label="All-In Cost @ 85% Eff"
            definition="True effective cost per delivered TH/d after accounting for the 3.0% marketplace checkout fee and a 15% delivery haircut (stale shares, disconnects, routing loss)."
            formula="All-In = P50 × (1 + 0.03) / 0.85"
          />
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
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
            Target Max Bid (+20%)
          </span>
          <KpiInfoTooltip
            label="Target Max Bid (+20%)"
            definition="Disciplined raw bid ceiling set at 20% above Hashprice (100% base). Bidding above this cap leaves little margin once fees and efficiency loss are applied."
            formula="Max Bid = Hashprice × 1.20"
          />
        </div>
        <div className="mt-3">
          <div className="font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {formatSats(latest.max_bid_ceiling, 0)}
          </div>
          <div className="mt-1 font-mono text-xs text-muted tabular-nums">
            {ceilingHeadroomPct !== null
              ? `Headroom: ${formatSignedPct(ceilingHeadroomPct, 1)}`
              : "Hashprice × 1.20 entry discipline"}
          </div>
        </div>
        <div className="mt-3 border-t border-hairline pt-2.5 text-[11px] text-muted">
          Disciplined raw bid cap rule
        </div>
      </article>

      {/* 5. Utilization % */}
      <article className="panel flex flex-col justify-between p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
            Utilization Rate
          </span>
          <KpiInfoTooltip
            label="Utilization Rate"
            definition="Share of total listed BLAKE2b hashrate currently rented. Higher utilization indicates tight supply (seller's market); lower utilization signals idle rig overhang."
            formula="(Listed TH - Available TH) / Listed TH"
          />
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
