import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHAIN_ID, PRO_PASS_OPTIONS } from "./constants";
import {
  buildMrrMarketplaceUrl,
  buildMrrRigUrl,
  buildTideHashMarketplaceUrl,
  MRR_MARKETPLACE_URL,
  NICEHASH_MARKETPLACE_URL,
  TIDEHASH_MARKETPLACE_URL,
  TIDEHASH_REFERRAL_CODE,
} from "./mrr-links";
import { getServiceRoleSupabaseClient } from "./supabase-admin";
import type {
  ProListingDto,
  ProListingsPayload,
  ProListingsStatusFilter,
  ProLiveIndexPayload,
  ProLiveIndexRow,
  ProLockedPayload,
  ProRawListingRow,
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

/**
 * Returns the dedicated public XBT address bound to the Test Customer unlock code
 * (`PRO_TEST_CUSTOMER_CODE`). Derived deterministically via SHA-256 from the secret
 * unless `PRO_TEST_CUSTOMER_ADDRESS` is explicitly configured, so it is unguessable
 * without knowing `PRO_TEST_CUSTOMER_CODE`.
 */
export function getTestCustomerAddress(): string | null {
  const configured = process.env.PRO_TEST_CUSTOMER_CODE?.trim();
  if (!configured) {
    return null;
  }
  const explicit = normalizeXbtAddress(process.env.PRO_TEST_CUSTOMER_ADDRESS);
  if (explicit) {
    return explicit;
  }
  const hashHex = crypto
    .createHash("sha256")
    .update(`arc-test-customer-addr:${configured}`, "utf8")
    .digest("hex")
    .slice(0, 34);
  return `bc1qtest${hashHex}`;
}

function buildTestCustomerSubscription(address: string): ProSubscriptionInfo {
  return {
    xbt_address: address,
    tier: "pro",
    expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    chain_id: CHAIN_ID,
  };
}

/**
 * Constant-time verification of a server-side Test Customer unlock code (`PRO_TEST_CUSTOMER_CODE`).
 * Always returns a standard `tier: "pro"` subscription (never `"admin"`), bound to the
 * dedicated test customer XBT address so operators can test the real customer experience.
 */
export function verifyTestCustomerCode(
  candidate: string | null | undefined
): ProSubscriptionInfo | null {
  const configured = process.env.PRO_TEST_CUSTOMER_CODE?.trim();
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

  const testAddress = getTestCustomerAddress();
  if (!testAddress) {
    return null;
  }
  return buildTestCustomerSubscription(testAddress);
}

/**
 * Constant-time check whether an XBT address is the configured Test Customer address.
 */
export function isTestCustomerAddress(candidate: string | null | undefined): boolean {
  const expected = getTestCustomerAddress();
  if (!expected || typeof candidate !== "string") {
    return false;
  }
  const provided = candidate.trim();
  if (!provided) {
    return false;
  }
  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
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
  if (isTestCustomerAddress(xbtAddress)) {
    const testAddress = getTestCustomerAddress();
    if (testAddress) {
      return {
        status: "active",
        subscription: buildTestCustomerSubscription(testAddress),
      };
    }
  }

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

const RAW_LISTING_COLUMNS = [
  "source",
  "rig_id",
  "ask_native_day",
  "posted_hash_th",
  "delivered_hash_th",
  "rpi_score",
  "status",
  "snapshot_ts",
  "raw_payload",
].join(",");

export { MRR_MARKETPLACE_URL, NICEHASH_MARKETPLACE_URL, TIDEHASH_MARKETPLACE_URL };

export function getConfiguredMrrReferral(): string | null {
  return (
    process.env.MRR_REFERRAL_CODE?.trim() ||
    process.env.NEXT_PUBLIC_MRR_REFERRAL_PARAM?.trim() ||
    null
  );
}

export function getConfiguredTideHashReferral(): string {
  return process.env.TIDEHASH_REFERRAL_CODE?.trim() || TIDEHASH_REFERRAL_CODE;
}

export function buildListingDeepLink(
  source: string,
  rigId: string,
  referralCode: string | null | undefined = getConfiguredMrrReferral()
): string {
  const normalized = source.trim().toLowerCase();
  if (normalized === "mrr") {
    return buildMrrRigUrl(rigId, referralCode);
  }
  if (normalized === "nicehash") {
    return NICEHASH_MARKETPLACE_URL;
  }
  if (normalized === "tidehash") {
    return buildTideHashMarketplaceUrl(getConfiguredTideHashReferral());
  }
  return buildMrrMarketplaceUrl(referralCode);
}

function extractRawPayloadFields(rawPayload: unknown): {
  region: string | null;
  min_hours: number | null;
  max_hours: number | null;
} {
  if (!rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload)) {
    return { region: null, min_hours: null, max_hours: null };
  }
  const record = rawPayload as Record<string, unknown>;
  const rawRegion = record.region;
  const region =
    typeof rawRegion === "string" && rawRegion.trim().length > 0 ? rawRegion.trim() : null;
  const min_hours = num(record.minhours);
  const max_hours = num(record.maxhours);
  return { region, min_hours, max_hours };
}

function mapRawListingToDto(row: ProRawListingRow): ProListingDto {
  const askSats = num(row.ask_native_day) ?? 0;
  const postedTh = num(row.posted_hash_th) ?? 0;
  const deliveredTh = num(row.delivered_hash_th);
  const deliveredEffPct =
    deliveredTh !== null && postedTh > 0
      ? Number(((deliveredTh / postedTh) * 100).toFixed(2))
      : null;
  const rpiScore = num(row.rpi_score);
  const { region, min_hours, max_hours } = extractRawPayloadFields(row.raw_payload);
  const source = String(row.source ?? "").trim();
  const rigId = String(row.rig_id ?? "").trim();
  const status = String(row.status ?? "").trim().toLowerCase();

  const dto: ProListingDto = {
    source,
    rig_id: rigId,
    ask_sats_th_day: Number(askSats.toFixed(2)),
    posted_hash_th: Number(postedTh.toFixed(4)),
    delivered_hash_th: deliveredTh !== null ? Number(deliveredTh.toFixed(4)) : null,
    delivered_eff_pct: deliveredEffPct,
    rpi_score: rpiScore !== null ? Number(rpiScore.toFixed(2)) : null,
    status,
    region,
    min_hours,
    max_hours,
    deep_link: buildListingDeepLink(source, rigId),
  };

  if (source.toLowerCase() === "tidehash") {
    const rawPayloadObj =
      row.raw_payload && typeof row.raw_payload === "object" && !Array.isArray(row.raw_payload)
        ? (row.raw_payload as Record<string, unknown>)
        : {};
    const bookMeta =
      rawPayloadObj.book_telemetry &&
      typeof rawPayloadObj.book_telemetry === "object" &&
      !Array.isArray(rawPayloadObj.book_telemetry)
        ? (rawPayloadObj.book_telemetry as Record<string, unknown>)
        : {};
    const thState =
      typeof rawPayloadObj.state === "string" && rawPayloadObj.state.trim()
        ? rawPayloadObj.state.trim().toLowerCase()
        : status;
    const availableThs = num(bookMeta.available_ths);
    const capacityThs = num(bookMeta.capacity_ths);
    const basePriceUsd = num(bookMeta.base_price_usd_th_day);
    const priceUsd = num(rawPayloadObj.price_usd_th_day);
    const lastClearedState =
      typeof bookMeta.last_cleared_state === "string"
        ? bookMeta.last_cleared_state.trim().toLowerCase()
        : null;

    dto.tidehash_context = {
      state: thState,
      price_usd_th_day: priceUsd,
      base_price_usd_th_day: basePriceUsd,
      available_ths: availableThs,
      capacity_ths: capacityThs,
      sold_out: availableThs !== null ? availableThs <= 0 : lastClearedState === "pinned",
    };
  }

  return dto;
}

export interface FetchProListingsOptions {
  maxSats?: number | null;
  status?: ProListingsStatusFilter;
  limit?: number;
}

/**
 * Queries latest 15-minute raw marketplace listings from public.raw_listings
 * strictly for chain_id = 'xbt_blake2b' and is_outlier_filtered = false.
 * Caller MUST verify Pro subscription or admin secret first.
 */
export async function fetchProRawListings(
  options: FetchProListingsOptions = {},
  clientArg?: SupabaseClient
): Promise<ProListingsPayload | null> {
  const client = clientArg ?? getServiceRoleSupabaseClient();
  const maxSats =
    options.maxSats !== undefined && options.maxSats !== null && Number.isFinite(options.maxSats)
      ? options.maxSats
      : null;
  const statusFilter: ProListingsStatusFilter = options.status === "all" ? "all" : "available";
  const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 50)));

  const { data: latestData, error: latestError } = await client
    .from("raw_listings")
    .select("snapshot_ts")
    .eq("chain_id", CHAIN_ID)
    .eq("is_outlier_filtered", false)
    .order("snapshot_ts", { ascending: false })
    .limit(1);

  if (latestError) {
    throw new Error(`Failed to fetch latest raw listings timestamp: ${latestError.message}`);
  }

  const latestRow = (latestData?.[0] ?? null) as { snapshot_ts?: string } | null;
  if (!latestRow?.snapshot_ts) {
    return null;
  }

  const latestSnapshotTs = latestRow.snapshot_ts;

  let query = client
    .from("raw_listings")
    .select(RAW_LISTING_COLUMNS)
    .eq("chain_id", CHAIN_ID)
    .eq("is_outlier_filtered", false)
    .eq("snapshot_ts", latestSnapshotTs);

  if (statusFilter === "available") {
    query = query.eq("status", "available");
  }
  if (maxSats !== null) {
    query = query.lte("ask_native_day", maxSats);
  }

  const { data, error } = await query
    .order("ask_native_day", { ascending: true })
    .order("posted_hash_th", { ascending: false })
    .limit(1000);

  if (error) {
    throw new Error(`Failed to fetch Pro raw listings: ${error.message}`);
  }

  const rows = (data ?? []) as unknown as ProRawListingRow[];
  const mapped = rows
    .filter((row) => {
      if (statusFilter === "available" && String(row.status ?? "").toLowerCase() !== "available") {
        return false;
      }
      if (maxSats !== null) {
        const ask = num(row.ask_native_day);
        if (ask === null || ask > maxSats) return false;
      }
      return true;
    })
    .map(mapRawListingToDto)
    .sort((a, b) => {
      if (a.ask_sats_th_day !== b.ask_sats_th_day) {
        return a.ask_sats_th_day - b.ask_sats_th_day;
      }
      return b.posted_hash_th - a.posted_hash_th;
    });

  let matchingAvailableTh = 0;
  for (const item of mapped) {
    if (item.status === "available") {
      matchingAvailableTh += item.posted_hash_th;
    }
  }

  const cheapestSats = mapped.length > 0 ? mapped[0].ask_sats_th_day : null;

  const extractTideHashTicker = (sourceRows: ProRawListingRow[]) => {
    const thRows = sourceRows.filter((r) => String(r.source ?? "").trim().toLowerCase() === "tidehash");
    if (thRows.length === 0) return null;

    const deepLink = buildTideHashMarketplaceUrl(getConfiguredTideHashReferral());

    for (const r of thRows) {
      const payload = r.raw_payload;
      if (payload && typeof payload === "object" && !Array.isArray(payload)) {
        const meta = (payload as Record<string, unknown>).book_telemetry;
        if (meta && typeof meta === "object" && !Array.isArray(meta)) {
          const m = meta as Record<string, unknown>;
          return {
            last_cleared_usd_th_day: num(m.last_cleared_usd_th_day),
            last_cleared_sats_th_day: num(m.last_cleared_sats_th_day),
            last_cleared_ts:
              typeof m.last_cleared_ts === "string" && m.last_cleared_ts.trim()
                ? m.last_cleared_ts.trim()
                : null,
            last_cleared_state:
              typeof m.last_cleared_state === "string" && m.last_cleared_state.trim()
                ? m.last_cleared_state.trim()
                : null,
            available_ths: num(m.available_ths),
            capacity_ths: num(m.capacity_ths),
            base_price_usd_th_day: num(m.base_price_usd_th_day),
            queued_bids_count:
              num(m.queued_bids_count) !== null ? Math.round(num(m.queued_bids_count)!) : null,
            deep_link: deepLink,
          };
        }
      }
    }

    // Fallback from raw TideHash rows if book_telemetry metadata wasn't attached yet
    const running = thRows
      .filter((r) => String(r.status ?? "").toLowerCase() === "rented")
      .sort((a, b) => (num(b.ask_native_day) ?? 0) - (num(a.ask_native_day) ?? 0));
    const top = running[0] ?? thRows[0];
    const topPayload =
      top.raw_payload && typeof top.raw_payload === "object" && !Array.isArray(top.raw_payload)
        ? (top.raw_payload as Record<string, unknown>)
        : {};
    const baseAvailRow = thRows.find(
      (r) => String(r.rig_id ?? "").trim() === "tidehash-base-avail"
    );
    const basePayload =
      baseAvailRow?.raw_payload &&
      typeof baseAvailRow.raw_payload === "object" &&
      !Array.isArray(baseAvailRow.raw_payload)
        ? (baseAvailRow.raw_payload as Record<string, unknown>)
        : {};
    const queuedCount = thRows.filter((r) => {
      const p =
        r.raw_payload && typeof r.raw_payload === "object" && !Array.isArray(r.raw_payload)
          ? (r.raw_payload as Record<string, unknown>)
          : {};
      return String(p.state ?? r.status ?? "").toLowerCase() === "queued";
    }).length;
    const availTh = thRows
      .filter((r) => String(r.status ?? "").toLowerCase() === "available")
      .reduce((acc, r) => acc + (num(r.posted_hash_th) ?? 0), 0);

    return {
      last_cleared_usd_th_day: num(topPayload.price_usd_th_day),
      last_cleared_sats_th_day: num(top.ask_native_day),
      last_cleared_ts: null,
      last_cleared_state: running.length > 0 ? (availTh === 0 ? "pinned" : "running") : "empty",
      available_ths: Number(availTh.toFixed(2)),
      capacity_ths: null,
      base_price_usd_th_day: num(basePayload.price_usd_th_day),
      queued_bids_count: queuedCount,
      deep_link: deepLink,
    };
  };

  let tidehashTicker = extractTideHashTicker(rows);
  if (!tidehashTicker && statusFilter === "available") {
    try {
      const { data: thData } = await client
        .from("raw_listings")
        .select(RAW_LISTING_COLUMNS)
        .eq("chain_id", CHAIN_ID)
        .eq("source", "tidehash")
        .eq("is_outlier_filtered", false)
        .eq("snapshot_ts", latestSnapshotTs)
        .limit(50);
      if (Array.isArray(thData) && thData.length > 0) {
        tidehashTicker = extractTideHashTicker(thData as unknown as ProRawListingRow[]);
      }
    } catch {
      // Non-blocking: ignore if secondary TideHash ticker lookup fails
    }
  }

  return {
    chain_id: CHAIN_ID,
    snapshot_ts: new Date(latestSnapshotTs).toISOString(),
    max_sats: maxSats,
    status_filter: statusFilter,
    summary: {
      matching_rigs: mapped.length,
      matching_available_th: Number(matchingAvailableTh.toFixed(2)),
      cheapest_sats: cheapestSats,
    },
    listings: mapped.slice(0, limit),
    tidehash_ticker: tidehashTicker,
  };
}

