import {
  CHAIN_ID,
  MARKETPLACE_FEE_RATE,
  MAX_BID_CEILING_MULTIPLIER,
  REFERENCE_EFFICIENCY,
  SATS_PER_BTC,
} from "./constants";
import { buildSpotPriceSummary } from "./spot-ticker";
import type {
  DailyTickerPayload,
  HistoryPayload,
  HistoryPoint,
  IndexDashboardData,
  LatestIndexPayload,
  MonthlyRollupTeaserRow,
} from "./types";

const PREVIEW_XBT_DIFFICULTY = 2.591703081967648e19;
const PREVIEW_XBT_BLOCK_REWARD = 3.125;
/** Matches migration 010: th_per_xbt_day * rent_btc * (1.03 / 0.75). */
const PREVIEW_TH_PER_XBT_DAY =
  (PREVIEW_XBT_DIFFICULTY * 4_294_967_296) /
  (86_400 * PREVIEW_XBT_BLOCK_REWARD * 1_000_000_000_000);
const EFFECTIVE_DELIVERY_EFFICIENCY = 0.75;

function previewEffBreakeven(rentSats: number, btcUsd: number): {
  eff_breakeven_xbt_btc_p50: number;
  eff_breakeven_xbt_usd_p50: number;
} {
  const rentBtcThDay = rentSats / SATS_PER_BTC;
  const btc =
    PREVIEW_TH_PER_XBT_DAY *
    rentBtcThDay *
    ((1 + MARKETPLACE_FEE_RATE) / EFFECTIVE_DELIVERY_EFFICIENCY);
  return {
    eff_breakeven_xbt_btc_p50: Number(btc.toFixed(8)),
    eff_breakeven_xbt_usd_p50: Number((btc * btcUsd).toFixed(2)),
  };
}

/**
 * Clearly labeled deterministic preview dataset used ONLY in SSR UI fallback
 * when Supabase public env vars are not yet configured or tables are empty.
 * Never returned by API routes.
 */
export function buildPreviewDashboardData(reason: string): IndexDashboardData {
  const anchorMs = Date.UTC(2026, 11, 27, 16, 30, 0);
  const points: HistoryPoint[] = [];

  const btcUsd = 49904;

  for (let day = 29; day >= 0; day -= 1) {
    const ts = new Date(anchorMs - day * 86_400_000).toISOString();
    const wave = Math.sin((29 - day) / 4.2) * 210 + Math.cos((29 - day) / 2.7) * 85;
    const p50 = Math.round(2980 + wave - (29 - day) * 2.1);
    const yieldNative = Math.round(3960 + Math.sin((29 - day) / 6.0) * 180);
    const hpSats = Math.round(yieldNative * 0.985);
    const utilization = Number((44 + Math.sin((29 - day) / 3.5) * 9.5).toFixed(2));
    const pointBtcUsd = day === 0 ? btcUsd : Math.round(btcUsd * (1 - Math.sin(day / 3.4) * 0.014));
    const pointXbtUsd = day === 0 ? 173.73 : Number((173.73 * (1 - Math.cos(day / 2.8) * 0.028)).toFixed(2));
    const effBreakeven = previewEffBreakeven(p50, pointBtcUsd);
    points.push({
      snapshot_ts: ts,
      rent_p50_median: p50,
      rent_btc_th_day_p50: Number((p50 / SATS_PER_BTC).toFixed(8)),
      network_yield_native: yieldNative,
      network_yield_btc_th_day: Number((yieldNative / SATS_PER_BTC).toFixed(8)),
      utilization_pct: utilization,
      max_bid_ceiling: Number((yieldNative * MAX_BID_CEILING_MULTIPLIER).toFixed(2)),
      provider_count: 1,
      unique_owners_count: 299,
      total_listed_th: 37295.88,
      available_th: 21878.57,
      regime_signal: p50 < yieldNative * 0.8 ? "RENT_HASH" : p50 > yieldNative * 1.15 ? "BUY_SPOT" : "NEUTRAL",
      newly_rented_th: Number((180 + Math.abs(Math.sin((29 - day) / 2.3)) * 420).toFixed(1)),
      implied_vol_usd_24h: Math.round(18_500 + Math.abs(Math.cos((29 - day) / 3.1)) * 12_000),
      turnover_rate_pct: Number((2.4 + Math.abs(Math.sin((29 - day) / 2.8)) * 3.1).toFixed(1)),
      btc_usd: pointBtcUsd,
      xbt_usd: pointXbtUsd,
      eff_breakeven_xbt_btc_p50: effBreakeven.eff_breakeven_xbt_btc_p50,
      eff_breakeven_xbt_usd_p50: effBreakeven.eff_breakeven_xbt_usd_p50,
      hashprice_sats_th_day: hpSats,
      hashprice_btc_th_day: Number((hpSats / SATS_PER_BTC).toFixed(8)),
      hashprice_usd_th_day: Number(((hpSats / SATS_PER_BTC) * btcUsd).toFixed(4)),
      hashprice_source: "realized_xbt.live",
      hashprice_source_type: "realized_market",
      hashprice_status: "delayed",
      hashprice_is_stale: false,
      hashprice_observed_at: ts,
      hashprice_fetched_at: ts,
      hashprice_age_seconds: 1800,
    });
  }

  const latestPoint = points[points.length - 1];
  const networkYield = latestPoint.network_yield_native ?? 4031;
  const p50 = latestPoint.rent_p50_median;
  const allIn85 = Number(((p50 * (1 + MARKETPLACE_FEE_RATE)) / REFERENCE_EFFICIENCY).toFixed(2));
  const xbtUsd = 173.73;

  const latest: LatestIndexPayload = {
    chain_id: CHAIN_ID,
    snapshot_ts: latestPoint.snapshot_ts,
    delay_minutes: 30,
    native_unit: "sats/TH/day",
    rent_p50_median: p50,
    rent_btc_th_day_p50: latestPoint.rent_btc_th_day_p50,
    rent_usd_th_day_p50: Number(((p50 / SATS_PER_BTC) * btcUsd).toFixed(4)),
    rent_all_in_85_eff_p50: allIn85,
    rent_all_in_eff_p50: allIn85,
    utilization_pct: latestPoint.utilization_pct,
    network_yield_native: networkYield,
    max_bid_ceiling: latestPoint.max_bid_ceiling,
    arb_spread_pct_p50: 20.43,
    arb_spread_pct_eff_p50: -12.31,
    active_rigs_count: 1008,
    provider_count: 1,
    unique_owners_count: 299,
    total_listed_th: 37295.88,
    available_th: 21878.57,
    btc_usd: btcUsd,
    xbt_usd: xbtUsd,
    xbt_btc_spot: 0.00348129,
    xbt_net_hash_ths: 38863.69,
    xbt_difficulty: 2.591703081967648e19,
    xbt_block_reward: 3.125,
    regime_signal: latestPoint.regime_signal,
    eff_breakeven_xbt_btc_p50: latestPoint.eff_breakeven_xbt_btc_p50 ?? null,
    eff_breakeven_xbt_usd_p50: latestPoint.eff_breakeven_xbt_usd_p50 ?? null,
    network_yield: {
      sats_per_th_day: networkYield,
      usd_per_th_day: Number(((networkYield / SATS_PER_BTC) * btcUsd).toFixed(4)),
      methodology_tag: "100pct_uptime_0pct_pool_fee",
    },
    hashprice: {
      sats_per_th_day: Math.round(networkYield * 0.985),
      usd_per_th_day: Number((((networkYield * 0.985) / SATS_PER_BTC) * btcUsd).toFixed(4)),
      source: "realized_xbt.live",
      source_type: "realized_market",
      age_seconds: 1800,
      methodology_tag: "realized_24h_blocks_plus_fees",
      status: "delayed",
      is_stale: false,
      observed_at: latestPoint.snapshot_ts,
    },
    p50_clearing_rate: {
      sats_per_th_day: p50,
      btc_per_th_day: latestPoint.rent_btc_th_day_p50,
      usd_per_th_day: Number(((p50 / SATS_PER_BTC) * btcUsd).toFixed(4)),
    },
  };

  const ticker: DailyTickerPayload = {
    chain_id: CHAIN_ID,
    ticker_date: "2026-12-26",
    native_unit: "sats/TH/day",
    p50_close: 2955,
    p50_close_btc_th_day: 0.00002955,
    p25_close: 2874,
    p75_close: 3298,
    dod_delta_pct: -2.41,
    wow_delta_pct: 3.18,
    rolling_30d_p25: 2850,
    rolling_30d_p50: 3010,
    rolling_30d_p75: 3240,
    avg_utilization_pct: 41.63,
    network_yield_native: networkYield,
    ref_band_label: "FAIR",
  };

  const monthlyTeasers: MonthlyRollupTeaserRow[] = [
    {
      period_month: "2026-11-01",
      period_type: "monthly",
      native_unit: "sats/TH/day",
      p25_median: 2790,
      p50_median: 3045,
      p75_median: 3310,
      avg_utilization_pct: 46.8,
      avg_delivery_eff_pct: 84.2,
      mom_delta_pct: -3.1,
      is_public_teaser: true,
    },
    {
      period_month: "2026-10-01",
      period_type: "monthly",
      native_unit: "sats/TH/day",
      p25_median: 2880,
      p50_median: 3142,
      p75_median: 3490,
      avg_utilization_pct: 52.4,
      avg_delivery_eff_pct: 83.6,
      mom_delta_pct: 4.5,
      is_public_teaser: true,
    },
  ];

  const history: HistoryPayload = {
    chain_id: CHAIN_ID,
    range: "30d",
    delay_minutes: 30,
    points,
    monthly_teasers: monthlyTeasers,
  };

  return {
    isPreview: true,
    previewReason: reason,
    latest,
    ticker,
    history,
    spotSummary: buildSpotPriceSummary(latest, points),
  };
}
