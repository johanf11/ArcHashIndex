import { KpiInfoTooltip } from "@/components/KpiInfoTooltip";
import {
  DEFAULT_INDIFFERENCE_BUFFER_PCT,
  MARKETPLACE_FEE_RATE,
  MAX_BID_CEILING_MULTIPLIER,
  REFERENCE_EFFICIENCY,
} from "@/lib/constants";
import {
  formatHashrateTh,
  formatPct,
  formatSats,
  formatSignedPct,
  formatUsd,
  formatUtcTimestamp,
} from "@/lib/format";
import { DASHBOARD_COPY, type Locale } from "@/lib/i18n";
import type { LatestIndexPayload } from "@/lib/types";

interface KpiScorecardProps {
  latest: LatestIndexPayload;
  locale?: Locale;
}

function formatAgeLabel(ageSeconds: number | null): string {
  if (ageSeconds === null || !Number.isFinite(ageSeconds)) return "unknown age";
  if (ageSeconds < 60) return `${ageSeconds}s ago`;
  const mins = Math.round(ageSeconds / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  return `${hours}h ago`;
}

export function KpiScorecard({ latest, locale = "en" }: KpiScorecardProps) {
  const copy = DASHBOARD_COPY[locale];

  const networkYieldSats = latest.network_yield.sats_per_th_day;
  const hashprice = latest.hashprice;
  const isFallbackOrStale =
    hashprice.source_type === "fallback_derived" || hashprice.is_stale || hashprice.status === "fallback";

  const spreadVsYieldPct =
    networkYieldSats !== null &&
    networkYieldSats > 0 &&
    latest.rent_all_in_85_eff_p50 > 0
      ? ((networkYieldSats - latest.rent_all_in_85_eff_p50) /
          latest.rent_all_in_85_eff_p50) *
        100
      : null;

  const spreadVsYieldSats =
    networkYieldSats !== null && latest.rent_all_in_85_eff_p50 > 0
      ? networkYieldSats - latest.rent_all_in_85_eff_p50
      : null;

  const utilizationClamped =
    latest.utilization_pct !== null ? Math.min(Math.max(latest.utilization_pct, 0), 100) : 0;

  const hashpriceFreshnessLabel = isFallbackOrStale
    ? `Fallback (${hashprice.source}, stale)`
    : `${hashprice.status} · ${formatAgeLabel(hashprice.age_seconds)}`;
  const hashpriceObservedUtc = hashprice.observed_at
    ? formatUtcTimestamp(hashprice.observed_at)
    : null;

  return (
    <section
      aria-label="Arc Hash Index KPI Scorecard"
      className="relative z-30 border-y border-hairline py-6"
    >
      <div className="grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-3 lg:grid-cols-5 lg:gap-0 lg:divide-x lg:divide-hairline">
        {/* 1. P50 Clearing Rate */}
        <article className="flex flex-col justify-between lg:pr-6">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted">{copy.kpiP50Label}</span>
            <KpiInfoTooltip
              label="P50 Clearing Rate"
              definition="Median open-market daily rental ask for 1 TH/s of BLAKE2b hashrate across active marketplace listings—resistant to extreme idle-rig outliers."
              formula="P50 = Median(BTC/TH/d) | USD Rate = P50 × BTC/USD"
              desktopAlign="left"
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums sm:text-[26px]">
            {formatSats(latest.p50_clearing_rate.sats_per_th_day, 0)}
          </div>
          <div className="mt-1 text-xs text-muted">
            {latest.p50_clearing_rate.usd_per_th_day !== null ? (
              <span className="font-mono tabular-nums">
                {formatUsd(latest.p50_clearing_rate.usd_per_th_day, 3)} / TH/d
              </span>
            ) : (
              "Median Blake2b ask"
            )}
          </div>
        </article>

        {/* 2. Hashprice (Dedicated External / Realized Revenue Series) */}
        <article className="flex flex-col justify-between lg:px-6">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted">{copy.kpiHashpriceLabel}</span>
            {isFallbackOrStale && (
              <span
                className="inline-flex items-center rounded-full border border-status-maturing/30 bg-status-maturing/10 px-1.5 py-0.5 text-[10px] font-medium text-status-maturing"
                title="External/realized market feed unavailable or stale; displaying explicit fallback"
              >
                Fallback
              </span>
            )}
            <KpiInfoTooltip
              label="Hashprice"
              definition={`Realized daily revenue per 1 TH/s of BLAKE2b hashrate (includes 24h observed block cadence & tx fees, so it can exceed 144-block / 0%-fee Network Yield). Source: ${hashprice.source} (${hashpriceFreshnessLabel}${hashpriceObservedUtc ? `, observed ${hashpriceObservedUtc}` : ""}).`}
              formula={`Methodology: ${hashprice.methodology_tag}`}
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums sm:text-[26px]">
            {formatSats(hashprice.sats_per_th_day, 0)}
          </div>
          <div className="mt-1 text-xs text-muted">
            {hashprice.usd_per_th_day !== null ? (
              <span className="font-mono tabular-nums">
                {formatUsd(hashprice.usd_per_th_day, 3)} / TH/d
              </span>
            ) : (
              hashpriceFreshnessLabel
            )}
          </div>
        </article>

        {/* 3. Network Yield */}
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
            {formatSats(networkYieldSats, 0)}
          </div>
          <div className="mt-1 text-xs text-muted">100% uptime · 0% pool fee</div>
        </article>

        {/* 4. Spread vs. Yield */}
        <article className="flex flex-col justify-between lg:px-6">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted">{copy.kpiSpreadLabel}</span>
            <KpiInfoTooltip
              label="Spread vs. Yield"
              definition={`Compares Network Yield (${formatSats(networkYieldSats, 0)}) against modeled All-In Cost (${formatSats(latest.rent_all_in_85_eff_p50, 0)} at ${Math.round(MARKETPLACE_FEE_RATE * 100)}% fee, ${Math.round(REFERENCE_EFFICIENCY * 100)}% est. efficiency). + means renting is below yield; - means above yield. Regime uses a ±${DEFAULT_INDIFFERENCE_BUFFER_PCT}% buffer and ≤ +${Math.round((MAX_BID_CEILING_MULTIPLIER - 1) * 100)}% target ceiling.`}
              formula={`Spread = (Yield - All-In) / All-In | All-In = P50 × ${(1 + MARKETPLACE_FEE_RATE).toFixed(2)} / ${REFERENCE_EFFICIENCY.toFixed(2)}`}
              actionHref="/calculator"
              actionLabel="Open /calculator for custom bid math →"
            />
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums sm:text-[26px] ${
              spreadVsYieldPct === null
                ? "text-ink"
                : spreadVsYieldPct > 0
                  ? "text-status-healthy"
                  : spreadVsYieldPct < 0
                    ? "text-status-critical"
                    : "text-status-maturing"
            }`}
          >
            {spreadVsYieldPct !== null ? formatSignedPct(spreadVsYieldPct, 1) : "—"}
          </div>
          <div className="mt-1 text-xs text-muted">
            {spreadVsYieldSats !== null ? (
              <span className="font-mono tabular-nums">
                {spreadVsYieldSats >= 0 ? "+" : "-"}
                {Math.abs(Math.round(spreadVsYieldSats)).toLocaleString("en-US")} sats (85% eff.)
              </span>
            ) : (
              "All-In vs. Network Yield"
            )}
          </div>
        </article>

        {/* 5. Utilization Rate */}
        <article className="col-span-2 flex flex-col justify-between sm:col-span-1 lg:pl-6">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted">{copy.kpiUtilLabel}</span>
            <KpiInfoTooltip
              label="Utilization Rate"
              definition={`Share of total listed BLAKE2b hashrate currently rented. Available capacity: ${
                latest.available_th !== null ? formatHashrateTh(latest.available_th) : "—"
              } across ${
                latest.total_listed_th !== null ? formatHashrateTh(latest.total_listed_th) : "—"
              } listed.`}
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
            {latest.total_listed_th !== null ? (
              <>
                <span className="font-mono tabular-nums">
                  {formatHashrateTh(latest.total_listed_th)}
                </span>{" "}
                listed
              </>
            ) : (
              "of listed capacity rented"
            )}
          </div>
        </article>
      </div>
      <div className="mt-5 border-t border-[#E2DFD7] pt-3 dark:border-hairline">
        <p className="font-mono text-[11px] text-[#6B7280] tabular-nums">
          BTC sats (10⁸/BTC) · Rental spend quoted in BTC to acquire XBT · Public tier delayed{" "}
          {latest.delay_minutes}m
        </p>
      </div>
    </section>
  );
}
