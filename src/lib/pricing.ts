import type { SupabaseClient } from "@supabase/supabase-js";
import { CHAIN_ID, SATS_PER_BTC, type ProPassOption, type SatPassPaymentAsset } from "./constants";
import { getPublicSupabaseClient, isSupabasePublicConfigured } from "./supabase";

export type PricingPhase = "founding" | "standard";
export type PricingTierId = "1_month" | "3_months" | "6_months";

export interface PricingTierAnchor {
  id: PricingTierId;
  label: string;
  months: number;
  duration_days: number;
  usd_anchor: number;
  monthly_usd_effective: number;
  badge?: string;
  summary: string;
}

export interface ComputedPricingTier extends PricingTierAnchor {
  price_sats: number;
  price_xbt: number;
  /** @deprecated Backwards-compatible alias for price_xbt */
  price_btc: number;
  sats_per_month: number;
  btc_price_sats: number;
  btc_price_btc: number;
}

export interface PricingResetCycle {
  locked_month: string;
  next_reset_iso: string;
  window_days: number;
  sample_count: number;
  used_fallback_all_v2: boolean;
}

export interface PricingPayload {
  active_phase: PricingPhase;
  reference_xbt_usd_30d: number;
  /** @deprecated Backwards-compatible alias for reference_xbt_usd_30d */
  reference_btc_usd_30d: number;
  reference_btc_spot_usd: number;
  reset_cycle: PricingResetCycle;
  tiers: ComputedPricingTier[];
  upcoming_phase2_tiers: ComputedPricingTier[];
}

export const DEFAULT_REFERENCE_XBT_USD = 175;
export const DEFAULT_REFERENCE_BTC_USD = DEFAULT_REFERENCE_XBT_USD;
export const DEFAULT_REFERENCE_BTC_SPOT_USD = 50_000;
export const STANDARD_MONTHLY_USD_ANCHOR = 50;

export const PRICING_ANCHORS: Record<PricingPhase, readonly PricingTierAnchor[]> = {
  founding: [
    {
      id: "1_month",
      label: "1-Month Pass",
      months: 1,
      duration_days: 30,
      usd_anchor: 35,
      monthly_usd_effective: 35,
      summary:
        "Real-time P10–P90 order-book feed, Pro Rig Scanner with 1-click MRR deep links, and full arbitrage calculator.",
    },
    {
      id: "3_months",
      label: "3-Month Pass",
      months: 3,
      duration_days: 90,
      usd_anchor: 90,
      monthly_usd_effective: 30,
      badge: "Best Value",
      summary:
        "Quarterly Founding Miner access (~$30/mo effective) with live P10–P90 matrix, rig scanner, and Pro Google Sheet.",
    },
  ],
  standard: [
    {
      id: "1_month",
      label: "1-Month Pass",
      months: 1,
      duration_days: 30,
      usd_anchor: 50,
      monthly_usd_effective: 50,
      summary:
        "Real-time P10–P90 order-book feed, Pro Rig Scanner with 1-click MRR deep links, and full arbitrage calculator.",
    },
    {
      id: "3_months",
      label: "3-Month Pass",
      months: 3,
      duration_days: 90,
      usd_anchor: 120,
      monthly_usd_effective: 40,
      badge: "Popular",
      summary:
        "90-day Pro access ($40/mo effective) with live delivered efficiency, rig scanner, and Pro Google Sheet.",
    },
    {
      id: "6_months",
      label: "6-Month Pass",
      months: 6,
      duration_days: 180,
      usd_anchor: 210,
      monthly_usd_effective: 35,
      badge: "Best Value",
      summary:
        "Full 180-day Pro access ($35/mo effective) with live P10–P90 matrix, rig scanner, and API feed.",
    },
  ],
};

export function getActivePricingPhase(raw?: string | null): PricingPhase {
  const candidate = (raw ?? process.env.NEXT_PUBLIC_PRICING_PHASE ?? "").trim().toLowerCase();
  return candidate === "standard" ? "standard" : "founding";
}

export function roundToNearest5k(sats: number): number {
  if (!Number.isFinite(sats) || sats <= 0) {
    return 0;
  }
  return Math.round(sats / 5000) * 5000;
}

export function roundToNearest1k(sats: number): number {
  if (!Number.isFinite(sats) || sats <= 0) {
    return 0;
  }
  return Math.max(1000, Math.round(sats / 1000) * 1000);
}

export function usdToLockedSats(usdAnchor: number, avgXbtUsd30d: number): number {
  if (!Number.isFinite(usdAnchor) || usdAnchor <= 0) return 0;
  if (!Number.isFinite(avgXbtUsd30d) || avgXbtUsd30d <= 0) return 0;
  return roundToNearest5k((usdAnchor / avgXbtUsd30d) * SATS_PER_BTC);
}

export function usdToLockedBtcSats(usdAnchor: number, btcSpotUsd: number): number {
  if (!Number.isFinite(usdAnchor) || usdAnchor <= 0) return 0;
  if (!Number.isFinite(btcSpotUsd) || btcSpotUsd <= 0) return 0;
  return roundToNearest1k((usdAnchor / btcSpotUsd) * SATS_PER_BTC);
}

export function computePricingTiers(
  phase: PricingPhase,
  avgXbtUsd30d: number,
  btcSpotUsd: number = DEFAULT_REFERENCE_BTC_SPOT_USD
): ComputedPricingTier[] {
  const refXbt =
    Number.isFinite(avgXbtUsd30d) && avgXbtUsd30d > 0 ? avgXbtUsd30d : DEFAULT_REFERENCE_XBT_USD;
  const refBtc =
    Number.isFinite(btcSpotUsd) && btcSpotUsd > 0 ? btcSpotUsd : DEFAULT_REFERENCE_BTC_SPOT_USD;

  return PRICING_ANCHORS[phase].map((anchor) => {
    const priceSats = usdToLockedSats(anchor.usd_anchor, refXbt);
    const priceXbt = Number((priceSats / SATS_PER_BTC).toFixed(8));
    const satsPerMonth = Math.round(priceSats / anchor.months);
    const btcPriceSats = usdToLockedBtcSats(anchor.usd_anchor, refBtc);
    const btcPriceBtc = Number((btcPriceSats / SATS_PER_BTC).toFixed(8));
    return {
      ...anchor,
      price_sats: priceSats,
      price_xbt: priceXbt,
      price_btc: priceXbt,
      sats_per_month: satsPerMonth,
      btc_price_sats: btcPriceSats,
      btc_price_btc: btcPriceBtc,
    };
  });
}

export function resolveDynamicPassTierForSats(
  paidSats: number,
  tiers: readonly ComputedPricingTier[],
  paymentAsset: SatPassPaymentAsset = "XBT"
): ProPassOption | null {
  if (!Number.isFinite(paidSats) || paidSats <= 0 || tiers.length === 0) {
    return null;
  }
  const getTierSats = (t: ComputedPricingTier) =>
    paymentAsset === "BTC" ? t.btc_price_sats : t.price_sats;
  const sortedDesc = [...tiers].sort((a, b) => getTierSats(b) - getTierSats(a));
  const match = sortedDesc.find((t) => paidSats >= getTierSats(t));
  if (!match) return null;
  const idMap: Record<PricingTierId, ProPassOption["id"]> = {
    "1_month": "pro_30d",
    "3_months": "pro_90d",
    "6_months": "pro_90d",
  };
  return {
    id: idMap[match.id],
    label: `${match.label} (${match.duration_days} Days)`,
    duration_days: match.duration_days,
    tier: "pro",
    price_sats: getTierSats(match),
    price_btc: paymentAsset === "BTC" ? match.btc_price_btc : match.price_xbt,
    summary: match.summary,
  };
}

function computeResetCycle(
  now: Date,
  sampleCount: number,
  usedFallbackAllV2: boolean
): PricingResetCycle {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const lockedMonth = `${year}-${String(month + 1).padStart(2, "0")}`;
  const nextResetIso = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0)).toISOString();
  return {
    locked_month: lockedMonth,
    next_reset_iso: nextResetIso,
    window_days: 30,
    sample_count: sampleCount,
    used_fallback_all_v2: usedFallbackAllV2,
  };
}

export function buildPricingPayload(params: {
  avgXbtUsd30d?: number;
  avgBtcUsd30d?: number;
  btcSpotUsd?: number;
  phase?: PricingPhase;
  now?: Date;
  sampleCount?: number;
  usedFallbackAllV2?: boolean;
}): PricingPayload {
  const activePhase = params.phase ?? getActivePricingPhase();
  const rawPrice = params.avgXbtUsd30d ?? params.avgBtcUsd30d ?? DEFAULT_REFERENCE_XBT_USD;
  const refXbt =
    Number.isFinite(rawPrice) && rawPrice > 0
      ? Number(rawPrice.toFixed(2))
      : DEFAULT_REFERENCE_XBT_USD;
  const rawBtcSpot = params.btcSpotUsd ?? DEFAULT_REFERENCE_BTC_SPOT_USD;
  const refBtcSpot =
    Number.isFinite(rawBtcSpot) && rawBtcSpot > 0
      ? Number(rawBtcSpot.toFixed(2))
      : DEFAULT_REFERENCE_BTC_SPOT_USD;
  const now = params.now ?? new Date();

  return {
    active_phase: activePhase,
    reference_xbt_usd_30d: refXbt,
    reference_btc_usd_30d: refXbt,
    reference_btc_spot_usd: refBtcSpot,
    reset_cycle: computeResetCycle(
      now,
      params.sampleCount ?? 0,
      params.usedFallbackAllV2 ?? false
    ),
    tiers: computePricingTiers(activePhase, refXbt, refBtcSpot),
    upcoming_phase2_tiers: computePricingTiers("standard", refXbt, refBtcSpot),
  };
}

interface XbtUsdRow {
  xbt_usd: number | string | null;
  btc_usd?: number | string | null;
  snapshot_ts?: string | null;
}

function extractValidXbtPrices(rows: XbtUsdRow[]): {
  avg: number | null;
  latestBtcSpot: number | null;
  count: number;
  spanDays: number;
} {
  let sum = 0;
  let count = 0;
  let latestBtcSpot: number | null = null;
  let minTs = Number.POSITIVE_INFINITY;
  let maxTs = Number.NEGATIVE_INFINITY;

  for (const row of rows) {
    if (latestBtcSpot === null && row.btc_usd !== undefined && row.btc_usd !== null) {
      const btcVal = typeof row.btc_usd === "number" ? row.btc_usd : Number(row.btc_usd);
      if (Number.isFinite(btcVal) && btcVal > 1000) {
        latestBtcSpot = btcVal;
      }
    }
    const val = typeof row.xbt_usd === "number" ? row.xbt_usd : Number(row.xbt_usd);
    if (!Number.isFinite(val) || val <= 0) continue;
    sum += val;
    count += 1;
    if (row.snapshot_ts) {
      const ts = new Date(row.snapshot_ts).getTime();
      if (Number.isFinite(ts)) {
        if (ts < minTs) minTs = ts;
        if (ts > maxTs) maxTs = ts;
      }
    }
  }

  const spanDays =
    count > 1 && Number.isFinite(minTs) && Number.isFinite(maxTs)
      ? (maxTs - minTs) / 86_400_000
      : 0;

  return {
    avg: count > 0 ? sum / count : null,
    latestBtcSpot,
    count,
    spanDays,
  };
}

async function querySurveyXbtRows(
  client: SupabaseClient,
  opts: { cutoffIso: string | null; filterV2: boolean }
): Promise<{ rows: XbtUsdRow[]; error: { message: string } | null }> {
  let query = client
    .from("survey_snapshots")
    .select("xbt_usd,btc_usd,snapshot_ts")
    .eq("chain_id", CHAIN_ID);

  if (opts.filterV2) {
    query = query.eq("schema_version", "v2.0");
  }
  if (opts.cutoffIso) {
    query = query.gte("snapshot_ts", opts.cutoffIso);
  }

  const { data, error } = await query
    .order("snapshot_ts", { ascending: false })
    .limit(2880);

  return {
    rows: (data ?? []) as unknown as XbtUsdRow[],
    error: error ? { message: error.message } : null,
  };
}

/**
 * Fetches the trailing 30-day average `xbt_usd` from `public.survey_snapshots`
 * (using the public anon client). Falls back to all available `schema_version = 'v2.0'`
 * rows until 30 days of history accumulate, and gracefully handles environments
 * where `schema_version` is not yet granted to `anon` or Supabase is unconfigured.
 */
export async function fetchTrailing30dAvgXbtUsd(
  clientArg?: SupabaseClient,
  now: Date = new Date()
): Promise<{
  avgXbtUsd30d: number;
  btcSpotUsd: number;
  sampleCount: number;
  usedFallbackAllV2: boolean;
}> {
  if (!clientArg && !isSupabasePublicConfigured()) {
    return {
      avgXbtUsd30d: DEFAULT_REFERENCE_XBT_USD,
      btcSpotUsd: DEFAULT_REFERENCE_BTC_SPOT_USD,
      sampleCount: 0,
      usedFallbackAllV2: true,
    };
  }

  const client = clientArg ?? getPublicSupabaseClient();
  const cutoffIso = new Date(now.getTime() - 30 * 86_400_000).toISOString();

  // 1. Primary: trailing 30d of schema_version = 'v2.0'
  let res = await querySurveyXbtRows(client, { cutoffIso, filterV2: true });
  let filterV2Supported = true;

  // If anon role lacks SELECT grant on schema_version, retry without schema_version filter
  if (res.error) {
    filterV2Supported = false;
    res = await querySurveyXbtRows(client, { cutoffIso, filterV2: false });
  }

  if (!res.error) {
    const stats = extractValidXbtPrices(res.rows);
    if (stats.avg !== null) {
      return {
        avgXbtUsd30d: stats.avg,
        btcSpotUsd: stats.latestBtcSpot ?? DEFAULT_REFERENCE_BTC_SPOT_USD,
        sampleCount: stats.count,
        usedFallbackAllV2: stats.spanDays < 29,
      };
    }
  }

  // 2. Fallback: all available schema_version = 'v2.0' rows (or all rows if schema_version unavailable)
  const fallbackRes = await querySurveyXbtRows(client, {
    cutoffIso: null,
    filterV2: filterV2Supported,
  });

  if (!fallbackRes.error) {
    const stats = extractValidXbtPrices(fallbackRes.rows);
    if (stats.avg !== null) {
      return {
        avgXbtUsd30d: stats.avg,
        btcSpotUsd: stats.latestBtcSpot ?? DEFAULT_REFERENCE_BTC_SPOT_USD,
        sampleCount: stats.count,
        usedFallbackAllV2: true,
      };
    }
  }

  return {
    avgXbtUsd30d: DEFAULT_REFERENCE_XBT_USD,
    btcSpotUsd: DEFAULT_REFERENCE_BTC_SPOT_USD,
    sampleCount: 0,
    usedFallbackAllV2: true,
  };
}

export async function fetchMonthlyPricing(
  clientArg?: SupabaseClient,
  opts?: { phase?: PricingPhase; now?: Date }
): Promise<PricingPayload> {
  const now = opts?.now ?? new Date();
  const { avgXbtUsd30d, btcSpotUsd, sampleCount, usedFallbackAllV2 } =
    await fetchTrailing30dAvgXbtUsd(clientArg, now);
  return buildPricingPayload({
    avgXbtUsd30d,
    btcSpotUsd,
    phase: opts?.phase,
    now,
    sampleCount,
    usedFallbackAllV2,
  });
}
