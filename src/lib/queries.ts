import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CHAIN_ID,
  MARKETPLACE_FEE_RATE,
  MAX_BID_CEILING_MULTIPLIER,
  REFERENCE_EFFICIENCY,
  SATS_PER_BTC,
  VALID_HISTORY_RANGES,
} from "./constants";
import { buildPreviewDashboardData } from "./preview-data";
import { buildSpotPriceSummary } from "./spot-ticker";
import { getPublicSupabaseClient, isSupabasePublicConfigured } from "./supabase";
import type {
  DailyTickerPayload,
  DailyTickerRow,
  HistoryPayload,
  HistoryPoint,
  HistoryRange,
  IndexDashboardData,
  LatestIndexPayload,
  MonthlyRollupTeaserRow,
  PublicIndexDelayedRow,
} from "./types";

const DELAYED_VIEW_COLUMNS = [
  "tenant_id",
  "chain_id",
  "snapshot_ts",
  "interval_granularity",
  "native_unit",
  "rent_p50_median",
  "utilization_pct",
  "network_yield_native",
  "regime_signal",
  "ticker_date",
  "daily_p50_close",
  "daily_p25_close",
  "daily_p75_close",
  "daily_dod_delta_pct",
  "daily_wow_delta_pct",
  "daily_ref_band_label",
  "teaser_period_month",
  "teaser_p25_median",
  "teaser_p50_median",
  "teaser_p75_median",
  "teaser_avg_utilization_pct",
  "has_public_teaser",
  "rent_p25",
  "rent_all_in_eff_p50",
  "active_rigs_count",
  "max_bid_ceiling",
  "arb_spread_pct_p50",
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
  "total_listed_th",
  "available_th",
  "unique_owners_count",
  "arb_spread_pct_eff_p50",
  "eff_breakeven_xbt_btc_p50",
  "eff_breakeven_xbt_usd_p50",
  "hashprice_sats_th_day",
  "hashprice_usd_th_day",
  "hashprice_source",
  "hashprice_source_type",
  "hashprice_methodology_tag",
  "hashprice_status",
  "hashprice_is_stale",
  "hashprice_observed_at",
].join(",");

const DAILY_TICKER_COLUMNS = [
  "id",
  "tenant_id",
  "chain_id",
  "ticker_date",
  "native_unit",
  "p50_close",
  "p25_close",
  "p75_close",
  "avg_utilization_pct",
  "avg_delivery_eff_pct",
  "dod_delta_pct",
  "wow_delta_pct",
  "rolling_30d_p25",
  "rolling_30d_p50",
  "rolling_30d_p75",
  "network_yield_native",
  "ref_band_label",
  "created_at",
  "updated_at",
].join(",");

const TEASER_ROLLUP_COLUMNS = [
  "period_month",
  "period_type",
  "native_unit",
  "p25_median",
  "p50_median",
  "p75_median",
  "avg_utilization_pct",
  "avg_delivery_eff_pct",
  "mom_delta_pct",
  "is_public_teaser",
].join(",");

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function isValidHistoryRange(raw: string | null | undefined): raw is HistoryRange {
  if (!raw) {
    return false;
  }
  return (VALID_HISTORY_RANGES as readonly string[]).includes(raw.toLowerCase());
}

function getRangeCutoffIso(range: HistoryRange): string | null {
  if (range === "all") {
    return null;
  }
  const daysMap: Record<Exclude<HistoryRange, "all">, number> = {
    "1d": 1,
    "7d": 7,
    "30d": 30,
    "90d": 90,
    quarterly: 90,
  };
  const ms = daysMap[range] * 86_400_000;
  return new Date(Date.now() - ms).toISOString();
}

export async function fetchDelayedCsvRows(opts?: {
  limit?: number;
  order?: "asc" | "desc";
  client?: SupabaseClient;
}): Promise<PublicIndexDelayedRow[]> {
  const client = opts?.client ?? getPublicSupabaseClient();
  const limit = Math.min(Math.max(opts?.limit ?? 1344, 1), 1344);
  const ascending = opts?.order === "asc";

  const { data, error } = await client
    .from("v_public_index_delayed")
    .select(DELAYED_VIEW_COLUMNS)
    .eq("chain_id", CHAIN_ID)
    .order("snapshot_ts", { ascending })
    .limit(limit);

  if (error) {
    throw new Error(`Failed to fetch delayed index rows: ${error.message}`);
  }
  return (data ?? []) as unknown as PublicIndexDelayedRow[];
}

export async function fetchLatestDelayedIndex(
  clientArg?: SupabaseClient
): Promise<LatestIndexPayload | null> {
  const client = clientArg ?? getPublicSupabaseClient();

  const { data, error } = await client
    .from("v_public_index_delayed")
    .select(DELAYED_VIEW_COLUMNS)
    .eq("chain_id", CHAIN_ID)
    .order("snapshot_ts", { ascending: false })
    .limit(1);

  if (error) {
    throw new Error(`Failed to fetch latest delayed index: ${error.message}`);
  }

  const row = (data?.[0] ?? null) as unknown as PublicIndexDelayedRow | null;
  if (!row) {
    return null;
  }

  const p50 = num(row.rent_p50_median) ?? 0;
  const yieldNative = num(row.network_yield_native);
  const maxBidCeiling =
    num(row.max_bid_ceiling) ??
    (yieldNative !== null ? yieldNative * MAX_BID_CEILING_MULTIPLIER : null);
  const allIn85 = (p50 * (1 + MARKETPLACE_FEE_RATE)) / REFERENCE_EFFICIENCY;
  const btcUsd = num(row.btc_usd);
  const rentUsdP50 =
    num(row.rent_usd_th_day_p50) ??
    (btcUsd !== null && btcUsd > 0 ? (p50 / SATS_PER_BTC) * btcUsd : null);

  const networkYieldUsd =
    yieldNative !== null && btcUsd !== null && btcUsd > 0
      ? (yieldNative / SATS_PER_BTC) * btcUsd
      : null;

  const hpSats = num(row.hashprice_sats_th_day);
  const hpUsd =
    num(row.hashprice_usd_th_day) ??
    (hpSats !== null && btcUsd !== null && btcUsd > 0 ? (hpSats / SATS_PER_BTC) * btcUsd : null);
  const hpObservedIso = row.hashprice_observed_at
    ? new Date(row.hashprice_observed_at).toISOString()
    : null;
  const hpAgeSeconds = hpObservedIso
    ? Math.max(0, Math.round((Date.now() - new Date(hpObservedIso).getTime()) / 1000))
    : null;

  const hasDedicatedHashprice = hpSats !== null && Boolean(row.hashprice_source);
  const rawSourceType = row.hashprice_source_type;
  const hpSourceType =
    rawSourceType === "external_feed" ||
    rawSourceType === "realized_market" ||
    rawSourceType === "fallback_derived"
      ? rawSourceType
      : "fallback_derived";
  const rawStatus = row.hashprice_status;
  const hpStatus =
    rawStatus === "fallback"
      ? "fallback"
      : hasDedicatedHashprice
        ? "delayed"
        : "fallback";
  const hpIsStale = hasDedicatedHashprice ? Boolean(row.hashprice_is_stale) : true;

  return {
    chain_id: CHAIN_ID,
    snapshot_ts: new Date(row.snapshot_ts).toISOString(),
    delay_minutes: 30,
    native_unit: row.native_unit ?? "sats/TH/day",
    rent_p50_median: p50,
    rent_btc_th_day_p50: p50 / SATS_PER_BTC,
    rent_usd_th_day_p50: rentUsdP50,
    rent_all_in_85_eff_p50: allIn85,
    rent_all_in_eff_p50: num(row.rent_all_in_eff_p50),
    utilization_pct: num(row.utilization_pct),
    network_yield_native: yieldNative,
    max_bid_ceiling: maxBidCeiling,
    arb_spread_pct_p50: num(row.arb_spread_pct_p50),
    arb_spread_pct_eff_p50: num(row.arb_spread_pct_eff_p50),
    active_rigs_count: num(row.active_rigs_count),
    provider_count: num(row.provider_count),
    unique_owners_count: num(row.unique_owners_count),
    total_listed_th: num(row.total_listed_th),
    available_th: num(row.available_th),
    btc_usd: btcUsd,
    xbt_usd: num(row.xbt_usd),
    xbt_btc_spot: num(row.xbt_btc_spot),
    xbt_net_hash_ths: num(row.xbt_net_hash_ths),
    xbt_difficulty: num(row.xbt_difficulty),
    xbt_block_reward: num(row.xbt_block_reward),
    regime_signal: row.regime_signal ?? null,
    eff_breakeven_xbt_btc_p50: num(row.eff_breakeven_xbt_btc_p50),
    eff_breakeven_xbt_usd_p50: num(row.eff_breakeven_xbt_usd_p50),
    network_yield: {
      sats_per_th_day: yieldNative,
      usd_per_th_day: networkYieldUsd,
      methodology_tag: "100pct_uptime_0pct_pool_fee",
    },
    hashprice: hasDedicatedHashprice
      ? {
          sats_per_th_day: hpSats,
          usd_per_th_day: hpUsd,
          source: String(row.hashprice_source),
          source_type: hpSourceType,
          age_seconds: hpAgeSeconds,
          methodology_tag: String(row.hashprice_methodology_tag ?? "external_index_feed"),
          status: hpStatus,
          is_stale: hpIsStale,
          observed_at: hpObservedIso,
        }
      : {
          sats_per_th_day: yieldNative,
          usd_per_th_day: networkYieldUsd,
          source: "fallback_derived",
          source_type: "fallback_derived",
          age_seconds: hpAgeSeconds,
          methodology_tag: "theoretical_network_yield_fallback",
          status: "fallback",
          is_stale: true,
          observed_at: hpObservedIso,
        },
    p50_clearing_rate: {
      sats_per_th_day: p50,
      btc_per_th_day: p50 / SATS_PER_BTC,
      usd_per_th_day: rentUsdP50,
    },
  };
}

export async function fetchLatestDailyTicker(
  clientArg?: SupabaseClient
): Promise<DailyTickerPayload | null> {
  const client = clientArg ?? getPublicSupabaseClient();

  const { data, error } = await client
    .from("daily_tickers")
    .select(DAILY_TICKER_COLUMNS)
    .eq("chain_id", CHAIN_ID)
    .order("ticker_date", { ascending: false })
    .limit(1);

  if (error) {
    throw new Error(`Failed to fetch daily ticker: ${error.message}`);
  }

  const row = (data?.[0] ?? null) as unknown as DailyTickerRow | null;
  if (!row) {
    return null;
  }

  const p50Close = num(row.p50_close) ?? 0;

  return {
    chain_id: CHAIN_ID,
    ticker_date: row.ticker_date,
    native_unit: row.native_unit ?? "sats/TH/day",
    p50_close: p50Close,
    p50_close_btc_th_day: p50Close / SATS_PER_BTC,
    p25_close: num(row.p25_close),
    p75_close: num(row.p75_close),
    dod_delta_pct: num(row.dod_delta_pct),
    wow_delta_pct: num(row.wow_delta_pct),
    rolling_30d_p25: num(row.rolling_30d_p25),
    rolling_30d_p50: num(row.rolling_30d_p50),
    rolling_30d_p75: num(row.rolling_30d_p75),
    avg_utilization_pct: num(row.avg_utilization_pct),
    network_yield_native: num(row.network_yield_native),
    ref_band_label: row.ref_band_label,
  };
}

export async function fetchIndexHistory(
  range: HistoryRange,
  clientArg?: SupabaseClient
): Promise<HistoryPayload> {
  const client = clientArg ?? getPublicSupabaseClient();
  const cutoffIso = getRangeCutoffIso(range);

  let snapQuery = client
    .from("v_public_index_delayed")
    .select(DELAYED_VIEW_COLUMNS)
    .eq("chain_id", CHAIN_ID)
    .order("snapshot_ts", { ascending: true })
    .limit(2000);

  if (cutoffIso) {
    snapQuery = snapQuery.gte("snapshot_ts", cutoffIso);
  }

  let rollupQuery = client
    .from("monthly_rollups")
    .select(TEASER_ROLLUP_COLUMNS)
    .eq("chain_id", CHAIN_ID)
    .eq("is_public_teaser", true)
    .order("period_month", { ascending: false })
    .limit(12);

  if (range === "quarterly") {
    rollupQuery = rollupQuery.eq("period_type", "quarterly");
  }

  // Best-effort non-fatal fetch of v2.0 flow fields from delayed survey_snapshots
  let flowQuery = client
    .from("survey_snapshots")
    .select("snapshot_ts,newly_rented_th,implied_vol_usd_24h,turnover_rate_pct")
    .eq("chain_id", CHAIN_ID)
    .order("snapshot_ts", { ascending: true })
    .limit(2000);

  if (cutoffIso) {
    flowQuery = flowQuery.gte("snapshot_ts", cutoffIso);
  }

  const [snapRes, rollupRes, flowRes] = await Promise.all([
    snapQuery,
    rollupQuery,
    Promise.resolve(flowQuery).catch(() => ({ data: null, error: { message: "unavailable" } })),
  ]);

  if (snapRes.error) {
    throw new Error(`Failed to fetch history snapshots: ${snapRes.error.message}`);
  }
  if (rollupRes.error) {
    throw new Error(`Failed to fetch teaser monthly rollups: ${rollupRes.error.message}`);
  }

  const flowByTs = new Map<
    string,
    {
      newly_rented_th: number | null;
      implied_vol_usd_24h: number | null;
      turnover_rate_pct: number | null;
    }
  >();
  if (!flowRes.error && Array.isArray(flowRes.data)) {
    for (const row of flowRes.data as unknown as Array<Record<string, unknown>>) {
      const rawTs = row.snapshot_ts;
      if (typeof rawTs !== "string") continue;
      const iso = new Date(rawTs).toISOString();
      flowByTs.set(iso, {
        newly_rented_th: num(row.newly_rented_th),
        implied_vol_usd_24h: num(row.implied_vol_usd_24h),
        turnover_rate_pct: num(row.turnover_rate_pct),
      });
    }
  }

  const rows = (snapRes.data ?? []) as unknown as Array<
    PublicIndexDelayedRow & {
      newly_rented_th?: number | null;
      implied_vol_usd_24h?: number | null;
      turnover_rate_pct?: number | null;
    }
  >;
  const nowMs = Date.now();
  const points: HistoryPoint[] = rows.map((row) => {
    const p50 = num(row.rent_p50_median) ?? 0;
    const yieldNative = num(row.network_yield_native);
    const btcUsd = num(row.btc_usd);
    const isoTs = new Date(row.snapshot_ts).toISOString();
    const flow = flowByTs.get(isoTs);

    const hpSatsRaw = num(row.hashprice_sats_th_day);
    const hasDedicatedHashprice = hpSatsRaw !== null && Boolean(row.hashprice_source);
    const hpSats = hasDedicatedHashprice ? hpSatsRaw : yieldNative;
    const hpUsd = hasDedicatedHashprice
      ? (num(row.hashprice_usd_th_day) ??
          (hpSats !== null && btcUsd !== null && btcUsd > 0 ? (hpSats / SATS_PER_BTC) * btcUsd : null))
      : (hpSats !== null && btcUsd !== null && btcUsd > 0 ? (hpSats / SATS_PER_BTC) * btcUsd : null);
    const hpObservedIso = row.hashprice_observed_at
      ? new Date(row.hashprice_observed_at).toISOString()
      : null;
    const hpAgeSeconds = hpObservedIso
      ? Math.max(0, Math.round((nowMs - new Date(hpObservedIso).getTime()) / 1000))
      : null;
    const rawSourceType = row.hashprice_source_type;
    const hpSourceType =
      rawSourceType === "external_feed" ||
      rawSourceType === "realized_market" ||
      rawSourceType === "fallback_derived"
        ? rawSourceType
        : "fallback_derived";
    const rawStatus = row.hashprice_status;
    const hpStatus =
      rawStatus === "live" || rawStatus === "delayed" || rawStatus === "fallback"
        ? rawStatus
        : hasDedicatedHashprice
          ? "delayed"
          : "fallback";
    const hpIsStale = hasDedicatedHashprice ? Boolean(row.hashprice_is_stale) : true;

    return {
      snapshot_ts: isoTs,
      rent_p50_median: p50,
      rent_btc_th_day_p50: p50 / SATS_PER_BTC,
      network_yield_native: yieldNative,
      network_yield_btc_th_day: yieldNative !== null ? yieldNative / SATS_PER_BTC : null,
      utilization_pct: num(row.utilization_pct),
      max_bid_ceiling:
        num(row.max_bid_ceiling) ??
        (yieldNative !== null ? yieldNative * MAX_BID_CEILING_MULTIPLIER : null),
      provider_count: num(row.provider_count),
      unique_owners_count: num(row.unique_owners_count),
      total_listed_th: num(row.total_listed_th),
      available_th: num(row.available_th),
      regime_signal: row.regime_signal ?? null,
      newly_rented_th: flow?.newly_rented_th ?? num(row.newly_rented_th),
      implied_vol_usd_24h: flow?.implied_vol_usd_24h ?? num(row.implied_vol_usd_24h),
      turnover_rate_pct: flow?.turnover_rate_pct ?? num(row.turnover_rate_pct),
      btc_usd: btcUsd,
      xbt_usd: num(row.xbt_usd),
      eff_breakeven_xbt_btc_p50: num(row.eff_breakeven_xbt_btc_p50),
      eff_breakeven_xbt_usd_p50: num(row.eff_breakeven_xbt_usd_p50),
      hashprice_sats_th_day: hpSats,
      hashprice_btc_th_day: hpSats !== null ? hpSats / SATS_PER_BTC : null,
      hashprice_usd_th_day: hpUsd,
      hashprice_source: hasDedicatedHashprice ? String(row.hashprice_source) : "fallback_derived",
      hashprice_source_type: hasDedicatedHashprice ? hpSourceType : "fallback_derived",
      hashprice_status: hpStatus,
      hashprice_is_stale: hpIsStale,
      hashprice_observed_at: hpObservedIso,
      hashprice_fetched_at: isoTs,
      hashprice_age_seconds: hpAgeSeconds,
    };
  });

  const teasers = ((rollupRes.data ?? []) as unknown as MonthlyRollupTeaserRow[]).map((r) => ({
    ...r,
    p25_median: num(r.p25_median),
    p50_median: num(r.p50_median) ?? 0,
    p75_median: num(r.p75_median),
    avg_utilization_pct: num(r.avg_utilization_pct),
    avg_delivery_eff_pct: num(r.avg_delivery_eff_pct),
    mom_delta_pct: num(r.mom_delta_pct),
  }));

  return {
    chain_id: CHAIN_ID,
    range,
    delay_minutes: 30,
    points,
    monthly_teasers: teasers,
  };
}

/**
 * Loads dashboard SSR data from Supabase public views. Falls back gracefully
 * to a clearly labeled deterministic preview dataset when Supabase public env
 * vars are not yet set or the database has no delayed snapshots yet.
 */
export async function fetchDashboardData(): Promise<IndexDashboardData> {
  if (!isSupabasePublicConfigured()) {
    return buildPreviewDashboardData(
      "Preview mode: configure SUPABASE_URL and SUPABASE_ANON_KEY in .env.local to stream live delayed xbt_blake2b snapshots."
    );
  }

  try {
    const [latest, ticker, initialHistory] = await Promise.all([
      fetchLatestDelayedIndex(),
      fetchLatestDailyTicker(),
      fetchIndexHistory("1d"),
    ]);

    if (!latest) {
      return buildPreviewDashboardData(
        "Preview mode: connected to Supabase, awaiting the first delayed xbt_blake2b snapshot (30-min publication delay)."
      );
    }

    const rawHistory =
      initialHistory.points.length > 0 ? initialHistory : await fetchIndexHistory("30d");
    const latestMs = new Date(latest.snapshot_ts).getTime();
    const history = {
      ...rawHistory,
      points: Number.isFinite(latestMs)
        ? rawHistory.points.filter((pt) => new Date(pt.snapshot_ts).getTime() <= latestMs)
        : rawHistory.points,
    };

    const fallback = buildPreviewDashboardData("");
    return {
      isPreview: false,
      previewReason: null,
      latest,
      ticker: ticker ?? {
        ...fallback.ticker,
        ticker_date: latest.snapshot_ts.slice(0, 10),
        p50_close: latest.rent_p50_median,
        p50_close_btc_th_day: latest.rent_btc_th_day_p50,
        dod_delta_pct: null,
        wow_delta_pct: null,
        rolling_30d_p25: null,
        rolling_30d_p50: null,
        rolling_30d_p75: null,
        avg_utilization_pct: latest.utilization_pct,
        network_yield_native: latest.network_yield_native,
        ref_band_label: "FAIR",
      },
      history,
      spotSummary: buildSpotPriceSummary(latest, history.points),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown database error";
    return buildPreviewDashboardData(`Preview mode: unable to read delayed index (${message}).`);
  }
}
