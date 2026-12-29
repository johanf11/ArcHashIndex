import { KpiInfoTooltip } from "@/components/KpiInfoTooltip";
import {
  formatHashrateTh,
  formatPct,
  formatSats,
  formatSignedPct,
  formatUsd,
} from "@/lib/format";
import { DASHBOARD_COPY, type Locale } from "@/lib/i18n";
import type { LatestIndexPayload } from "@/lib/types";

interface KpiScorecardProps {
  latest: LatestIndexPayload;
  locale?: Locale;
}

export function KpiScorecard({ latest, locale = "en" }: KpiScorecardProps) {
  const copy = DASHBOARD_COPY[locale];

  const hashpriceVsP50Pct =
    latest.network_yield_native &&
    latest.network_yield_native > 0 &&
    latest.rent_p50_median > 0
      ? ((latest.network_yield_native - latest.rent_p50_median) / latest.rent_p50_median) * 100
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
      className="relative z-10 border-y border-hairline py-6"
    >
      <div className="grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-3 lg:grid-cols-5 lg:gap-0 lg:divide-x lg:divide-hairline">
        {/* 1. P50 Clearing Rate */}
        <article className="flex flex-col justify-between lg:pr-6">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted">{copy.kpiP50Label}</span>
            <KpiInfoTooltip
              label="P50 Clearing Rate"
              definition="Median (middle) daily rental ask for 1 TH/s of BLAKE2b hashrate across active marketplace listings—resistant to extreme idle-rig outliers."
              formula="P50 = Median(BTC/TH/d) | USD Rate = P50 × BTC/USD"
              desktopAlign="left"
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums sm:text-[26px]">
            {formatSats(latest.rent_p50_median, 0)}
          </div>
          <div className="mt-1 text-xs text-muted">
            {latest.rent_usd_th_day_p50 !== null ? (
              <span className="font-mono tabular-nums">
                {formatUsd(latest.rent_usd_th_day_p50, 3)} / TH/d
              </span>
            ) : (
              "Median Blake2b ask"
            )}
          </div>
        </article>

        {/* 2. Hashprice (100% Base) */}
        <article className="flex flex-col justify-between lg:px-6">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted">{copy.kpiHashpriceLabel}</span>
            <KpiInfoTooltip
              label="Hashprice (100% Base)"
              definition="Theoretical daily revenue per 1 TH/s (100% uptime, 0% fee) in sats/TH/d at spot. A positive spread means Hashprice exceeds the P50 rental ask before fees and efficiency loss; negative means sellers are charging a premium."
              formula="Hashprice = (1 / TH_per_XBT_d) * (XBT/BTC) * 10^8"
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums sm:text-[26px]">
            {formatSats(latest.network_yield_native, 0)}
          </div>
          <div className="mt-1 text-xs text-muted">
            {hashpriceVsP50Pct !== null ? (
              <span
                className={`font-mono font-medium tabular-nums ${
                  hashpriceVsP50Pct > 0 ? "text-status-healthy" : "text-status-maturing"
                }`}
              >
                {formatSignedPct(hashpriceVsP50Pct, 1)} vs. P50
              </span>
            ) : (
              "100% uptime · 0% pool fee"
            )}
          </div>
        </article>

        {/* 3. All-In Cost (85% Eff.) */}
        <article className="flex flex-col justify-between lg:px-6">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted">{copy.kpiAllInLabel}</span>
            <KpiInfoTooltip
              label="All-In Cost (85% Eff.)"
              definition="True effective cost per delivered TH/d after accounting for the 3.0% marketplace checkout fee and a 15% delivery haircut (stale shares, disconnects, routing loss)."
              formula="All-In = P50 × (1 + 0.03) / 0.85"
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums sm:text-[26px]">
            {formatSats(latest.rent_all_in_85_eff_p50, 0)}
          </div>
          <div className="mt-1 text-xs text-muted">{copy.kpiAllInSub}</div>
        </article>

        {/* 4. Target Max Bid (+20%) */}
        <article className="flex flex-col justify-between lg:px-6">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted">{copy.kpiMaxBidLabel}</span>
            <KpiInfoTooltip
              label="Target Max Bid (+20%)"
              definition="Disciplined raw bid ceiling set at 20% above Hashprice (100% base). Bidding above this cap leaves little margin once fees and efficiency loss are applied."
              formula="Max Bid = Hashprice × 1.20"
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums sm:text-[26px]">
            {formatSats(latest.max_bid_ceiling, 0)}
          </div>
          <div className="mt-1 text-xs text-muted">
            {ceilingHeadroomPct !== null ? (
              <>
                <span className="font-mono tabular-nums">
                  {formatSignedPct(ceilingHeadroomPct, 1)}
                </span>{" "}
                headroom
              </>
            ) : (
              "Hashprice × 1.20 cap"
            )}
          </div>
        </article>

        {/* 5. Utilization */}
        <article className="col-span-2 flex flex-col justify-between sm:col-span-1 lg:pl-6">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted">{copy.kpiUtilLabel}</span>
            <KpiInfoTooltip
              label="Utilization"
              definition="Share of total listed BLAKE2b hashrate currently rented. Higher utilization indicates tight supply; lower utilization signals idle rig overhang."
              formula="(Listed TH - Available TH) / Listed TH"
            />
          </div>
          <div className="mt-2 flex items-baseline gap-2.5">
            <span className="font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums sm:text-[26px]">
              {formatPct(latest.utilization_pct, 1)}
            </span>
            <span
              className="inline-block h-1.5 w-12 overflow-hidden rounded-full bg-surface align-middle"
              role="progressbar"
              aria-valuenow={Math.round(utilizationClamped)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Marketplace hashrate utilization"
            >
              <span
                className="block h-full rounded-full transition-all duration-300"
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
            </span>
          </div>
          <div className="mt-1 text-xs text-muted">
            {latest.available_th !== null ? (
              <>
                <span className="font-mono tabular-nums">
                  {formatHashrateTh(latest.available_th)}
                </span>{" "}
                avail.
              </>
            ) : (
              "Available capacity"
            )}
          </div>
        </article>
      </div>
    </section>
  );
}
