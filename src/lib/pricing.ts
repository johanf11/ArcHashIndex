import type { SupabaseClient } from "@supabase/supabase-js";
import { CHAIN_ID, SATS_PER_BTC } from "./constants";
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
  price_btc: number;
  sats_per_month: number;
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
  reference_btc_usd_30d: number;
  reset_cycle: PricingResetCycle;
  tiers: ComputedPricingTier[];
  upcoming_phase2_tiers: ComputedPricingTier[];
}

export const DEFAULT_REFERENCE_BTC_USD = 49_637;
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

export function usdToLockedSats(usdAnchor: number, avgBtcUsd30d: number): number {
  if (!Number.isFinite(usdAnchor) || usdAnchor <= 0) return 0;
  if (!Number.isFinite(avgBtcUsd30d) || avgBtcUsd30d <= 0) return 0;
  return roundToNearest5k((usdAnchor / avgBtcUsd30d) * SATS_PER_BTC);
}

export function computePricingTiers(
  phase: PricingPhase,
  avgBtcUsd30d: number
): ComputedPricingTier[] {
  const refBtc =
    Number.isFinite(avgBtcUsd30d) && avgBtcUsd30d > 0 ? avgBtcUsd30d : DEFAULT_REFERENCE_BTC_USD;

  return PRICING_ANCHORS[phase].map((anchor) => {
    const priceSats = usdToLockedSats(anchor.usd_anchor, refBtc);
    const priceBtc = Number((priceSats / SATS_PER_BTC).toFixed(8));
    const satsPerMonth = Math.round(priceSats / anchor.months);
    return {
      ...anchor,
      price_sats: priceSats,
      price_btc: priceBtc,
      sats_per_month: satsPerMonth,
    };
  });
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
  avgBtcUsd30d: number;
  phase?: PricingPhase;
  now?: Date;
  sampleCount?: number;
  usedFallbackAllV2?: boolean;
}): PricingPayload {
  const activePhase = params.phase ?? getActivePricingPhase();
  const refBtc =
    Number.isFinite(params.avgBtcUsd30d) && params.avgBtcUsd30d > 0
      ? Number(params.avgBtcUsd30d.toFixed(2))
      : DEFAULT_REFERENCE_BTC_USD;
  const now = params.now ?? new Date();

  return {
    active_phase: activePhase,
    reference_btc_usd_30d: refBtc,
    reset_cycle: computeResetCycle(
      now,
      params.sampleCount ?? 0,
      params.usedFallbackAllV2 ?? false
    ),
    tiers: computePricingTiers(activePhase, refBtc),
    upcoming_phase2_tiers: computePricingTiers("standard", refBtc),
  };
}

interface BtcUsdRow {
  btc_usd: number | string | null;
  snapshot_ts?: string | null;
}

function extractValidBtcPrices(rows: BtcUsdRow[]): {
  avg: number | null;
  count: number;
  spanDays: number;
} {
  let sum = 0;
  let count = 0;
  let minTs = Number.POSITIVE_INFINITY;
  let maxTs = Number.NEGATIVE_INFINITY;

  for (const row of rows) {
    const val = typeof row.btc_usd === "number" ? row.btc_usd : Number(row.btc_usd);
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
    count,
    spanDays,
  };
}

async function querySurveyBtcRows(
  client: SupabaseClient,
  opts: { cutoffIso: string | null; filterV2: boolean }
): Promise<{ rows: BtcUsdRow[]; error: { message: string } | null }> {
  let query = client
    .from("survey_snapshots")
    .select("btc_usd,snapshot_ts")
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
    rows: (data ?? []) as unknown as BtcUsdRow[],
    error: error ? { message: error.message } : null,
  };
}

/**
 * Fetches the trailing 30-day average `btc_usd` from `public.survey_snapshots`
 * (using the public anon client). Falls back to all available `schema_version = 'v2.0'`
 * rows until 30 days of history accumulate, and gracefully handles environments
 * where `schema_version` is not yet granted to `anon` or Supabase is unconfigured.
 */
export async function fetchTrailing30dAvgBtcUsd(
  clientArg?: SupabaseClient,
  now: Date = new Date()
): Promise<{ avgBtcUsd30d: number; sampleCount: number; usedFallbackAllV2: boolean }> {
  if (!clientArg && !isSupabasePublicConfigured()) {
    return {
      avgBtcUsd30d: DEFAULT_REFERENCE_BTC_USD,
      sampleCount: 0,
      usedFallbackAllV2: true,
    };
  }

  const client = clientArg ?? getPublicSupabaseClient();
  const cutoffIso = new Date(now.getTime() - 30 * 86_400_000).toISOString();

  // 1. Primary: trailing 30d of schema_version = 'v2.0'
  let res = await querySurveyBtcRows(client, { cutoffIso, filterV2: true });
  let filterV2Supported = true;

  // If anon role lacks SELECT grant on schema_version, retry without schema_version filter
  if (res.error) {
    filterV2Supported = false;
    res = await querySurveyBtcRows(client, { cutoffIso, filterV2: false });
  }

  if (!res.error) {
    const stats = extractValidBtcPrices(res.rows);
    if (stats.avg !== null) {
      return {
        avgBtcUsd30d: stats.avg,
        sampleCount: stats.count,
        usedFallbackAllV2: stats.spanDays < 29,
      };
    }
  }

  // 2. Fallback: all available schema_version = 'v2.0' rows (or all rows if schema_version unavailable)
  const fallbackRes = await querySurveyBtcRows(client, {
    cutoffIso: null,
    filterV2: filterV2Supported,
  });

  if (!fallbackRes.error) {
    const stats = extractValidBtcPrices(fallbackRes.rows);
    if (stats.avg !== null) {
      return {
        avgBtcUsd30d: stats.avg,
        sampleCount: stats.count,
        usedFallbackAllV2: true,
      };
    }
  }

  return {
    avgBtcUsd30d: DEFAULT_REFERENCE_BTC_USD,
    sampleCount: 0,
    usedFallbackAllV2: true,
  };
}

export async function fetchMonthlyPricing(
  clientArg?: SupabaseClient,
  opts?: { phase?: PricingPhase; now?: Date }
): Promise<PricingPayload> {
  const now = opts?.now ?? new Date();
  const { avgBtcUsd30d, sampleCount, usedFallbackAllV2 } = await fetchTrailing30dAvgBtcUsd(
    clientArg,
    now
  );
  return buildPricingPayload({
    avgBtcUsd30d,
    phase: opts?.phase,
    now,
    sampleCount,
    usedFallbackAllV2,
  });
}
