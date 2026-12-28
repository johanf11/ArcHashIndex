import type { ProListingDto } from "./types";

export type RigFilterMode = "both" | "price_only";

export interface FilterScannerListingsParams {
  listings: ProListingDto[];
  maxAskSats: number;
  minEfficiencyPct: number;
  mode: RigFilterMode;
}

export interface FilteredRigSummary {
  listings: ProListingDto[];
  matchingRigs: number;
  matchingAvailableTh: number;
  cheapestSats: number | null;
  bestAvailableEffPct: number | null;
  priceOnlyCount: number;
}

/**
 * Pure client-side combo filter for ProRigScanner:
 * - "both": requires ask_sats_th_day <= maxAskSats AND delivered_eff_pct >= minEfficiencyPct
 * - "price_only": relaxes efficiency floor while keeping ask_sats_th_day <= maxAskSats
 */
export function filterScannerListings({
  listings,
  maxAskSats,
  minEfficiencyPct,
  mode,
}: FilterScannerListingsParams): FilteredRigSummary {
  const cap = Number.isFinite(maxAskSats) && maxAskSats > 0 ? maxAskSats : null;
  const effFloor = Number.isFinite(minEfficiencyPct) ? minEfficiencyPct : 0;

  const priceMatched =
    cap !== null ? listings.filter((item) => item.ask_sats_th_day <= cap) : listings;

  let bestAvailableEffPct: number | null = null;
  for (const item of priceMatched) {
    if (item.delivered_eff_pct !== null && Number.isFinite(item.delivered_eff_pct)) {
      if (bestAvailableEffPct === null || item.delivered_eff_pct > bestAvailableEffPct) {
        bestAvailableEffPct = item.delivered_eff_pct;
      }
    }
  }

  const filtered =
    mode === "both"
      ? priceMatched.filter(
          (item) =>
            item.delivered_eff_pct !== null &&
            Number.isFinite(item.delivered_eff_pct) &&
            item.delivered_eff_pct >= effFloor
        )
      : priceMatched;

  let matchingAvailableTh = 0;
  let cheapestSats: number | null = null;
  for (const item of filtered) {
    if (item.status === "available") {
      matchingAvailableTh += item.posted_hash_th;
    }
    if (cheapestSats === null || item.ask_sats_th_day < cheapestSats) {
      cheapestSats = item.ask_sats_th_day;
    }
  }

  return {
    listings: filtered,
    matchingRigs: filtered.length,
    matchingAvailableTh: Number(matchingAvailableTh.toFixed(2)),
    cheapestSats,
    bestAvailableEffPct:
      bestAvailableEffPct !== null ? Number(bestAvailableEffPct.toFixed(1)) : null,
    priceOnlyCount: priceMatched.length,
  };
}
