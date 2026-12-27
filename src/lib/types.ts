import type { VALID_HISTORY_RANGES } from "./constants";

export type RegimeSignal = "BUY_SPOT" | "NEUTRAL" | "RENT_HASH";
export type RefBandLabel = "LOW" | "FAIR" | "HIGH";
export type HistoryRange = (typeof VALID_HISTORY_RANGES)[number];

/** Row shape returned by public.v_public_index_delayed (post migration 002). */
export interface PublicIndexDelayedRow {
  tenant_id: string;
  chain_id: string;
  snapshot_ts: string;
  interval_granularity: string;
  native_unit: string | null;
  rent_p50_median: number;
  utilization_pct: number | null;
  network_yield_native: number | null;
  regime_signal: RegimeSignal | null;
  ticker_date: string | null;
  daily_p50_close: number | null;
  daily_p25_close: number | null;
  daily_p75_close: number | null;
  daily_dod_delta_pct: number | null;
  daily_wow_delta_pct: number | null;
  daily_ref_band_label: RefBandLabel | null;
  teaser_period_month: string | null;
  teaser_p25_median: number | null;
  teaser_p50_median: number | null;
  teaser_p75_median: number | null;
  teaser_avg_utilization_pct: number | null;
  has_public_teaser: boolean;
  // Appended in migration 002
  rent_p25: number | null;
  rent_all_in_eff_p50: number | null;
  active_rigs_count: number | null;
  max_bid_ceiling: number | null;
  arb_spread_pct_p50: number | null;
  btc_usd: number | null;
  xbt_usd: number | null;
  xbt_btc_spot: number | null;
  xbt_difficulty: number | null;
  xbt_block_reward: number | null;
  xbt_net_hash_ths: number | null;
  th_per_xbt_day: number | null;
  rent_usd_th_day_p50: number | null;
  breakeven_xbt_btc_p50: number | null;
  breakeven_xbt_usd_p50: number | null;
}

/** Row shape returned by public.daily_tickers. */
export interface DailyTickerRow {
  id: number;
  tenant_id: string;
  chain_id: string;
  ticker_date: string;
  native_unit: string | null;
  p50_close: number;
  p25_close: number | null;
  p75_close: number | null;
  avg_utilization_pct: number | null;
  avg_delivery_eff_pct: number | null;
  dod_delta_pct: number | null;
  wow_delta_pct: number | null;
  rolling_30d_p25: number | null;
  rolling_30d_p50: number | null;
  rolling_30d_p75: number | null;
  network_yield_native: number | null;
  ref_band_label: RefBandLabel;
  created_at: string;
  updated_at: string;
}

/** Row shape returned by public.monthly_rollups where is_public_teaser = true. */
export interface MonthlyRollupTeaserRow {
  period_month: string;
  period_type: "monthly" | "quarterly";
  native_unit: string | null;
  p25_median: number | null;
  p50_median: number;
  p75_median: number | null;
  avg_utilization_pct: number | null;
  avg_delivery_eff_pct: number | null;
  mom_delta_pct: number | null;
  is_public_teaser: boolean;
}

export interface LatestIndexPayload {
  chain_id: "xbt_blake2b";
  snapshot_ts: string;
  delay_minutes: number;
  native_unit: string;
  rent_p50_median: number;
  rent_btc_th_day_p50: number;
  rent_usd_th_day_p50: number | null;
  rent_all_in_85_eff_p50: number;
  rent_all_in_eff_p50: number | null;
  utilization_pct: number | null;
  network_yield_native: number | null;
  max_bid_ceiling: number | null;
  arb_spread_pct_p50: number | null;
  active_rigs_count: number | null;
  btc_usd: number | null;
  xbt_usd: number | null;
  xbt_btc_spot: number | null;
  xbt_net_hash_ths: number | null;
  xbt_difficulty: number | null;
  xbt_block_reward: number | null;
  regime_signal: RegimeSignal | null;
}

export interface DailyTickerPayload {
  chain_id: "xbt_blake2b";
  ticker_date: string;
  native_unit: string;
  p50_close: number;
  p50_close_btc_th_day: number;
  p25_close: number | null;
  p75_close: number | null;
  dod_delta_pct: number | null;
  wow_delta_pct: number | null;
  rolling_30d_p25: number | null;
  rolling_30d_p50: number | null;
  rolling_30d_p75: number | null;
  avg_utilization_pct: number | null;
  network_yield_native: number | null;
  ref_band_label: RefBandLabel;
}

export interface HistoryPoint {
  snapshot_ts: string;
  rent_p50_median: number;
  rent_btc_th_day_p50: number;
  network_yield_native: number | null;
  network_yield_btc_th_day: number | null;
  utilization_pct: number | null;
  max_bid_ceiling: number | null;
  regime_signal: RegimeSignal | null;
}

export interface HistoryPayload {
  chain_id: "xbt_blake2b";
  range: HistoryRange;
  delay_minutes: number;
  points: HistoryPoint[];
  monthly_teasers: MonthlyRollupTeaserRow[];
}

export interface IndexDashboardData {
  isPreview: boolean;
  previewReason: string | null;
  latest: LatestIndexPayload;
  ticker: DailyTickerPayload;
  history: HistoryPayload;
}
