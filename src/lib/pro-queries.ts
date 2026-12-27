import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHAIN_ID, PRO_PASS_OPTIONS } from "./constants";
import { getServiceRoleSupabaseClient } from "./supabase-admin";
import type {
  ProLiveIndexPayload,
  ProLiveIndexRow,
  ProLockedPayload,
  ProSubscriptionInfo,
  ProSubscriptionRow,
} from "./types";

const XBT_ADDRESS_REGEX = /^[A-Za-z0-9:_-]{8,128}$/;

/**
 * Constant-time verification of a server-side admin secret code (`PRO_ADMIN_SECRET`).
 * Uses SHA-256 digest comparison via `crypto.timingSafeEqual` so length differences
 * never leak timing information. Returns a synthetic admin subscription on match.
 */
export function verifyAdminSecretCode(
  candidate: string | null | undefined
): ProSubscriptionInfo | null {
  const configured = process.env.PRO_ADMIN_SECRET?.trim();
  if (!configured || typeof candidate !== "string") {
    return null;
  }
  const provided = candidate.trim();
  if (!provided) {
    return null;
  }

  const expectedDigest = crypto.createHash("sha256").update(configured, "utf8").digest();
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return null;
  }

  return {
    xbt_address: "ADMIN_ACCESS",
    tier: "admin",
    expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    chain_id: CHAIN_ID,
  };
}

const PRO_LIVE_COLUMNS = [
  "id",
  "tenant_id",
  "chain_id",
  "snapshot_ts",
  "interval_granularity",
  "native_unit",
  "rent_p10",
  "rent_p25",
  "rent_p50_median",
  "rent_p75",
  "rent_p90",
  "rent_mean_unweighted",
  "rent_mean_cap_weighted",
  "rent_all_in_eff_p50",
  "total_listed_th",
  "available_th",
  "rented_th",
  "active_rigs_count",
  "utilization_pct",
  "posted_hash_th",
  "delivered_hash_th",
  "avg_delivery_eff_pct",
  "avg_rpi_score",
  "stale_reject_pct",
  "network_yield_native",
  "raw_premium_pct_p50",
  "arb_spread_pct_p50",
  "max_bid_ceiling",
  "regime_signal",
  "ticker_date",
  "daily_ref_band_label",
  "daily_dod_delta_pct",
  "daily_wow_delta_pct",
  "btc_usd",
  "xbt_usd",
  "xbt_btc_spot",
  "xbt_difficulty",
  "xbt_block_reward",
  "xbt_net_hash_ths",
  "th_per_xbt_day",
  "rent_usd_th_day_p50",
  "breakeven_xbt_btc_p50",
  "breakeven_xbt_usd_p50",
  "provider_count",
  "unique_owners_count",
  "arb_spread_pct_eff_p50",
].join(",");

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function normalizeXbtAddress(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!XBT_ADDRESS_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export type ProVerificationResult =
  | {
      status: "active";
      subscription: ProSubscriptionInfo;
    }
  | {
      status: "expired";
      xbt_address: string;
      expired_at: string;
    }
  | {
      status: "not_found";
      xbt_address: string;
    };

export function buildProLockedPayload(
  result: Exclude<ProVerificationResult, { status: "active" }>
): ProLockedPayload {
  if (result.status === "expired") {
    return {
      authorized: false,
      code: "PRO_SUBSCRIPTION_EXPIRED",
      error: `Pro sat pass for ${result.xbt_address} expired on ${result.expired_at}. Renew with a 1-month, 2-month, or 3-month sat pass to unlock the Pro Calculator.`,
      chain_id: CHAIN_ID,
      xbt_address: result.xbt_address,
      expired_at: result.expired_at,
      pass_options: PRO_PASS_OPTIONS,
    };
  }

  return {
    authorized: false,
    code: "PRO_SUBSCRIPTION_REQUIRED",
    error: `No active Pro sat pass found for ${result.xbt_address}. Activate a 1-month, 2-month, or 3-month XBT sat pass to unlock the Pro Calculator.`,
    chain_id: CHAIN_ID,
    xbt_address: result.xbt_address,
    expired_at: null,
    pass_options: PRO_PASS_OPTIONS,
  };
}

/**
 * Validates a public XBT wallet address against public.pro_subscriptions
 * (is_active = true AND expires_at > now()) using the server-only service_role client.
 */
export async function verifyProSubscription(
  xbtAddress: string,
  clientArg?: SupabaseClient
): Promise<ProVerificationResult> {
  const client = clientArg ?? getServiceRoleSupabaseClient();

  const { data, error } = await client
    .from("pro_subscriptions")
    .select("id,tenant_id,chain_id,xbt_address,tier,expires_at,payment_txid,is_active")
    .eq("xbt_address", xbtAddress)
    .in("chain_id", [CHAIN_ID, "all"])
    .order("expires_at", { ascending: false })
    .limit(5);

  if (error) {
    throw new Error(`Failed to verify Pro subscription: ${error.message}`);
  }

  const rows = (data ?? []) as unknown as ProSubscriptionRow[];
  if (rows.length === 0) {
    return { status: "not_found", xbt_address: xbtAddress };
  }

  const nowMs = Date.now();
  const activeRow = rows.find((row) => {
    if (!row.is_active) return false;
    const expMs = new Date(row.expires_at).getTime();
    return Number.isFinite(expMs) && expMs > nowMs;
  });

  if (activeRow) {
    return {
      status: "active",
      subscription: {
        xbt_address: activeRow.xbt_address,
        tier: activeRow.tier,
        expires_at: new Date(activeRow.expires_at).toISOString(),
        chain_id: activeRow.chain_id,
      },
    };
  }

  const latestRow = rows[0];
  return {
    status: "expired",
    xbt_address: xbtAddress,
    expired_at: new Date(latestRow.expires_at).toISOString(),
  };
}

/**
 * Queries real-time Pro benchmark metrics from public.v_pro_index_live
 * strictly for chain_id = 'xbt_blake2b'. Caller MUST verify subscription first.
 */
export async function fetchLiveProIndex(
  subscription: ProSubscriptionInfo,
  clientArg?: SupabaseClient
): Promise<ProLiveIndexPayload | null> {
  const client = clientArg ?? getServiceRoleSupabaseClient();

  const { data, error } = await client
    .from("v_pro_index_live")
    .select(PRO_LIVE_COLUMNS)
    .eq("chain_id", CHAIN_ID)
    .order("snapshot_ts", { ascending: false })
    .limit(1);

  if (error) {
    throw new Error(`Failed to fetch live Pro index: ${error.message}`);
  }

  const row = (data?.[0] ?? null) as unknown as ProLiveIndexRow | null;
  if (!row) {
    return null;
  }

  return {
    chain_id: CHAIN_ID,
    snapshot_ts: new Date(row.snapshot_ts).toISOString(),
    native_unit: row.native_unit ?? "sats/TH/day",
    rent_p10: num(row.rent_p10),
    rent_p25: num(row.rent_p25),
    rent_p50_median: num(row.rent_p50_median) ?? 0,
    rent_p75: num(row.rent_p75),
    rent_p90: num(row.rent_p90),
    rent_mean_unweighted: num(row.rent_mean_unweighted),
    rent_mean_cap_weighted: num(row.rent_mean_cap_weighted),
    rent_all_in_eff_p50: num(row.rent_all_in_eff_p50),
    total_listed_th: num(row.total_listed_th) ?? 0,
    available_th: num(row.available_th) ?? 0,
    rented_th: num(row.rented_th) ?? 0,
    active_rigs_count: Math.round(num(row.active_rigs_count) ?? 0),
    provider_count: Math.round(num(row.provider_count) ?? 0),
    unique_owners_count:
      num(row.unique_owners_count) !== null ? Math.round(num(row.unique_owners_count)!) : null,
    utilization_pct: num(row.utilization_pct),
    avg_delivery_eff_pct: num(row.avg_delivery_eff_pct),
    avg_rpi_score: num(row.avg_rpi_score),
    stale_reject_pct: num(row.stale_reject_pct),
    network_yield_native: num(row.network_yield_native),
    raw_premium_pct_p50: num(row.raw_premium_pct_p50),
    arb_spread_pct_p50: num(row.arb_spread_pct_p50),
    arb_spread_pct_eff_p50: num(row.arb_spread_pct_eff_p50),
    max_bid_ceiling: num(row.max_bid_ceiling),
    regime_signal: row.regime_signal ?? null,
    btc_usd: num(row.btc_usd),
    xbt_usd: num(row.xbt_usd),
    xbt_btc_spot: num(row.xbt_btc_spot),
    xbt_difficulty: num(row.xbt_difficulty),
    xbt_block_reward: num(row.xbt_block_reward),
    xbt_net_hash_ths: num(row.xbt_net_hash_ths),
    th_per_xbt_day: num(row.th_per_xbt_day),
    rent_usd_th_day_p50: num(row.rent_usd_th_day_p50),
    breakeven_xbt_btc_p50: num(row.breakeven_xbt_btc_p50),
    breakeven_xbt_usd_p50: num(row.breakeven_xbt_usd_p50),
    subscription,
  };
}
