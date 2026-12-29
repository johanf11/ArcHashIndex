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

  const networkYieldUsd =
    latest.network_yield_native !== null && latest.btc_usd !== null
      ? (latest.network_yield_native / 100_000_000) * latest.btc_usd
      : null;

  const rentAdvantagePct =
    latest.network_yield_native !== null &&
    latest.network_yield_native > 0 &&
    latest.rent_all_in_85_eff_p50 > 0
      ? ((latest.network_yield_native - latest.rent_all_in_85_eff_p50) /
          latest.rent_all_in_85_eff_p50) *
        100
      : null;

  const rentAdvantageSats =
    latest.network_yield_native !== null && latest.rent_all_in_85_eff_p50 > 0
      ? latest.network_yield_native - latest.rent_all_in_85_eff_p50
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

        {/* 2. Network Yield */}
        <article className="flex flex-col justify-between lg:px-6">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted">{copy.kpiNetworkYieldLabel}</span>
            <KpiInfoTooltip
              label="Network Yield"
              definition="Intrinsic baseline coinbase reward per 1 TH/s/day (100% uptime, 0% pool fee) converted to sats/TH/d at spot XBT/BTC."
              formula="Network Yield = (1 / TH_per_XBT_d) × (XBT/BTC) × 10^8"
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums sm:text-[26px]">
            {formatSats(latest.network_yield_native, 0)}
          </div>
          <div className="mt-1 text-xs text-muted">
            {networkYieldUsd !== null ? (
              <span className="font-mono tabular-nums">
                {formatUsd(networkYieldUsd, 3)} / TH/d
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

        {/* 4. Rent Advantage / Spread */}
        <article className="flex flex-col justify-between lg:px-6">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted">{copy.kpiSpreadLabel}</span>
            <KpiInfoTooltip
              label="Rent Advantage / Spread"
              definition={`Compares All-In Cost (85% Eff.) against Network Yield. Positive (+) means renting hash is cheaper than buying spot; negative (-) means buying spot is cheaper. Target Max Bid (+20% ceiling): ${formatSats(latest.max_bid_ceiling, 0)} raw ask cap.`}
              formula="Spread = (Yield - All-In) / All-In | Max Bid = Yield × 1.20"
            />
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums sm:text-[26px] ${
              rentAdvantagePct === null
                ? "text-ink"
                : rentAdvantagePct > 0
                  ? "text-status-healthy"
                  : rentAdvantagePct < 0
                    ? "text-status-critical"
                    : "text-status-maturing"
            }`}
          >
            {rentAdvantagePct !== null ? formatSignedPct(rentAdvantagePct, 1) : "—"}
          </div>
          <div className="mt-1 text-xs text-muted">
            {rentAdvantageSats !== null ? (
              <span className="font-mono tabular-nums">
                {rentAdvantageSats >= 0 ? "+" : "-"}
                {Math.abs(Math.round(rentAdvantageSats)).toLocaleString("en-US")} sats vs. yield
              </span>
            ) : (
              "All-In vs. Network Yield"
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
