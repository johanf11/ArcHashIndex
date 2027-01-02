import type { VALID_HISTORY_RANGES } from "./constants";

export type RegimeSignal = "BUY_SPOT" | "NEUTRAL" | "RENT_HASH";
export type RefBandLabel = "LOW" | "FAIR" | "HIGH";
export type HistoryRange = (typeof VALID_HISTORY_RANGES)[number];

export type HashpriceSourceType = "external_feed" | "realized_market" | "fallback_derived";
export type HashpriceStatus = "live" | "delayed" | "fallback";

export interface HashpriceSeriesPayload {
  sats_per_th_day: number | null;
  usd_per_th_day: number | null;
  source: string;
  source_type: HashpriceSourceType;
  age_seconds: number | null;
  methodology_tag: string;
  status: HashpriceStatus;
  is_stale: boolean;
  observed_at: string | null;
}

export interface NetworkYieldPayload {
  sats_per_th_day: number | null;
  usd_per_th_day: number | null;
  methodology_tag: string;
}

export interface ClearingRatePayload {
  sats_per_th_day: number;
  btc_per_th_day: number;
  usd_per_th_day: number | null;
}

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
  // Appended in migration 003
  provider_count: number | null;
  total_listed_th: number | null;
  available_th: number | null;
  // Appended in migration 004
  unique_owners_count: number | null;
  // Appended in migration 005
  arb_spread_pct_eff_p50: number | null;
  // Appended in migration 010 (generated effective break-even; null when inputs are absent)
  eff_breakeven_xbt_btc_p50?: number | null;
  eff_breakeven_xbt_usd_p50?: number | null;
  // Appended in migration 009
  hashprice_sats_th_day?: number | null;
  hashprice_usd_th_day?: number | null;
  hashprice_source?: string | null;
  hashprice_source_type?: string | null;
  hashprice_methodology_tag?: string | null;
  hashprice_status?: string | null;
  hashprice_is_stale?: boolean | null;
  hashprice_observed_at?: string | null;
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
  arb_spread_pct_eff_p50: number | null;
  active_rigs_count: number | null;
  provider_count: number | null;
  unique_owners_count: number | null;
  total_listed_th: number | null;
  available_th: number | null;
  btc_usd: number | null;
  xbt_usd: number | null;
  xbt_btc_spot: number | null;
  xbt_net_hash_ths: number | null;
  xbt_difficulty: number | null;
  xbt_block_reward: number | null;
  regime_signal: RegimeSignal | null;
  eff_breakeven_xbt_btc_p50: number | null;
  eff_breakeven_xbt_usd_p50: number | null;
  network_yield: NetworkYieldPayload;
  hashprice: HashpriceSeriesPayload;
  p50_clearing_rate: ClearingRatePayload;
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
  provider_count: number | null;
  unique_owners_count: number | null;
  total_listed_th: number | null;
  available_th: number | null;
  regime_signal: RegimeSignal | null;
  newly_rented_th?: number | null;
  implied_vol_usd_24h?: number | null;
  turnover_rate_pct?: number | null;
  btc_usd?: number | null;
  xbt_usd?: number | null;
  eff_breakeven_xbt_btc_p50?: number | null;
  eff_breakeven_xbt_usd_p50?: number | null;
  hashprice_sats_th_day?: number | null;
  hashprice_btc_th_day?: number | null;
  hashprice_usd_th_day?: number | null;
  hashprice_source?: string | null;
  hashprice_source_type?: HashpriceSourceType | null;
  hashprice_status?: HashpriceStatus | null;
  hashprice_is_stale?: boolean | null;
  hashprice_observed_at?: string | null;
  hashprice_fetched_at?: string | null;
  hashprice_age_seconds?: number | null;
}

export interface HistoryPayload {
  chain_id: "xbt_blake2b";
  range: HistoryRange;
  delay_minutes: number;
  points: HistoryPoint[];
  monthly_teasers: MonthlyRollupTeaserRow[];
}

export interface SpotPriceSummary {
  xbt_usd: number | null;
  btc_usd: number | null;
  xbt_usd_24h_pct: number | null;
  btc_usd_24h_pct: number | null;
  xbt_usd_24h_baseline: number | null;
  btc_usd_24h_baseline: number | null;
  xbt_net_hash_ths: number | null;
  delay_minutes: number;
  is_live: boolean;
  snapshot_ts: string;
}

export interface IndexDashboardData {
  isPreview: boolean;
  previewReason: string | null;
  latest: LatestIndexPayload;
  ticker: DailyTickerPayload;
  history: HistoryPayload;
  spotSummary: SpotPriceSummary;
}

export interface ProSubscriptionRow {
  id: number;
  tenant_id: string;
  chain_id: string;
  xbt_address: string;
  tier: string;
  expires_at: string;
  payment_txid: string;
  payment_asset?: "XBT" | "BTC" | null;
  payment_amount_sats?: number | null;
  is_active: boolean;
}

export interface ProSubscriptionInfo {
  xbt_address: string;
  tier: string;
  expires_at: string;
  chain_id: string;
  payment_asset?: "XBT" | "BTC" | null;
  payment_amount_sats?: number | null;
}

export interface ProLiveIndexRow {
  id: number;
  tenant_id: string;
  chain_id: string;
  snapshot_ts: string;
  interval_granularity: string;
  native_unit: string | null;
  rent_p10: number | null;
  rent_p25: number | null;
  rent_p50_median: number;
  rent_p75: number | null;
  rent_p90: number | null;
  rent_mean_unweighted: number | null;
  rent_mean_cap_weighted: number | null;
  rent_all_in_eff_p50: number | null;
  total_listed_th: number;
  available_th: number;
  rented_th: number;
  active_rigs_count: number;
  provider_count: number;
  unique_owners_count: number | null;
  utilization_pct: number | null;
  posted_hash_th: number | null;
  delivered_hash_th: number | null;
  avg_delivery_eff_pct: number | null;
  avg_rpi_score: number | null;
  stale_reject_pct: number | null;
  network_yield_native: number | null;
  raw_premium_pct_p50: number | null;
  arb_spread_pct_p50: number | null;
  arb_spread_pct_eff_p50: number | null;
  max_bid_ceiling: number | null;
  regime_signal: RegimeSignal | null;
  ticker_date: string | null;
  daily_ref_band_label: RefBandLabel | null;
  daily_dod_delta_pct: number | null;
  daily_wow_delta_pct: number | null;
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

export interface ProLiveIndexPayload {
  chain_id: "xbt_blake2b";
  snapshot_ts: string;
  native_unit: string;
  rent_p10: number | null;
  rent_p25: number | null;
  rent_p50_median: number;
  rent_p75: number | null;
  rent_p90: number | null;
  rent_mean_unweighted: number | null;
  rent_mean_cap_weighted: number | null;
  rent_all_in_eff_p50: number | null;
  total_listed_th: number;
  available_th: number;
  rented_th: number;
  active_rigs_count: number;
  provider_count: number;
  unique_owners_count: number | null;
  utilization_pct: number | null;
  avg_delivery_eff_pct: number | null;
  avg_rpi_score: number | null;
  stale_reject_pct: number | null;
  network_yield_native: number | null;
  raw_premium_pct_p50: number | null;
  arb_spread_pct_p50: number | null;
  arb_spread_pct_eff_p50: number | null;
  max_bid_ceiling: number | null;
  regime_signal: RegimeSignal | null;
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
  subscription: ProSubscriptionInfo;
}

export interface ProLockedPayload {
  authorized: false;
  code: "PRO_SUBSCRIPTION_REQUIRED" | "PRO_SUBSCRIPTION_EXPIRED";
  error: string;
  chain_id: "xbt_blake2b";
  xbt_address: string | null;
  expired_at: string | null;
  pass_options: readonly import("./constants").ProPassOption[];
}

export interface ProVerifySuccessPayload {
  authorized: true;
  chain_id: "xbt_blake2b";
  subscription: ProSubscriptionInfo;
  live: ProLiveIndexPayload | null;
}

export type ProListingsStatusFilter = "available" | "all";

export interface ProRawListingRow {
  source: string;
  rig_id: string;
  ask_native_day: number;
  posted_hash_th: number;
  delivered_hash_th: number | null;
  rpi_score: number | null;
  status: string;
  snapshot_ts: string;
  raw_payload: Record<string, unknown> | null;
}

export interface TideHashRowBookContext {
  state: "running" | "queued" | "bid_too_low" | "available" | "pinned" | string;
  price_usd_th_day: number | null;
  base_price_usd_th_day: number | null;
  available_ths: number | null;
  capacity_ths: number | null;
  sold_out: boolean;
}

export interface ProListingDto {
  source: string;
  rig_id: string;
  ask_sats_th_day: number;
  posted_hash_th: number;
  delivered_hash_th: number | null;
  delivered_eff_pct: number | null;
  rpi_score: number | null;
  status: string;
  region: string | null;
  min_hours: number | null;
  max_hours: number | null;
  deep_link: string;
  tidehash_context?: TideHashRowBookContext;
}

export interface ProListingsSummary {
  matching_rigs: number;
  matching_available_th: number;
  cheapest_sats: number | null;
}

export interface TideHashLastClearedDto {
  last_cleared_usd_th_day: number | null;
  last_cleared_sats_th_day: number | null;
  last_cleared_ts: string | null;
  last_cleared_state: string | null;
  available_ths: number | null;
  capacity_ths: number | null;
  base_price_usd_th_day?: number | null;
  queued_bids_count?: number | null;
  deep_link: string;
}

export interface ProListingsPayload {
  chain_id: "xbt_blake2b";
  snapshot_ts: string;
  price_freshness?: "live_mrr" | "snapshot_15m";
  max_sats: number | null;
  status_filter: ProListingsStatusFilter;
  summary: ProListingsSummary;
  listings: ProListingDto[];
  tidehash_ticker?: TideHashLastClearedDto | null;
}

export type TideHashPartnerOrderState =
  | "running"
  | "queued"
  | "bid_too_low"
  | "paused"
  | "finished"
  | "cancelled"
  | string;

export interface PartnerBalanceSummary {
  balance_usd: number | null;
  currency: string;
  daily_cap_usd: number;
  daily_spent_usd: number | null;
  daily_remaining_usd: number | null;
  cap_resets_at: string;
  updated_at: string | null;
}

export interface PartnerOrderSummary {
  id: string;
  state: TideHashPartnerOrderState;
  price_usd_th_day: number | null;
  speed_ths: number | null;
  current_ths: number | null;
  remaining_th_days: number | null;
  paid_th_days: number | null;
  total_cost_usd: number | null;
  eta_hours: number | null;
  queue_position: number | null;
  status_reason: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface PartnerCancelPreview {
  order_id: string;
  dry_run: boolean;
  refundable_usd: number | null;
  delivered_th_days: number | null;
  remaining_th_days: number | null;
  fee_usd: number | null;
  state: TideHashPartnerOrderState | null;
  cancelled_at: string | null;
}

export interface PartnerLedgerEntry {
  id: string;
  type: string;
  kind?: string | null;
  amount_usd: number | null;
  amount_cents?: number | null;
  balance_after_usd: number | null;
  order_id: string | null;
  ref_type?: string | null;
  ref_id?: string | null;
  reference: string | null;
  created_at: string | null;
}

export interface PartnerReferralsSummary {
  code: string;
  referral_url: string;
  clicks: number | null;
  signups: number | null;
  orders_count: number | null;
  referred_volume_usd: number | null;
  commission_earned_usd: number | null;
  pending_usd: number | null;
  paid_usd: number | null;
  commission_rate_pct: number | null;
  updated_at: string | null;
}

export interface PartnerMarketSnapshot {
  base_price_usd_th_day: number | null;
  available_ths: number | null;
  capacity_ths: number | null;
  allocated_ths: number | null;
  running_bids: number | null;
  queued_bids: number | null;
  bid_too_low_bids: number | null;
  orders_open: boolean | null;
  min_order_usd: number | null;
  btc_usd: number | null;
  updated_at: string | null;
}

export interface PartnerDeskOverviewPayload {
  configured: boolean;
  fetched_at: string;
  market: PartnerMarketSnapshot | null;
  balance: PartnerBalanceSummary | null;
  orders: PartnerOrderSummary[] | null;
  referrals: PartnerReferralsSummary | null;
  errors: Record<string, string | null>;
}

export type WalletDepositAsset = "BTC" | "XBT" | "USDC";
export type ProPaymentMode = "pay_per_order" | "prepaid_balance";
export type ProDepositStatus = "pending" | "credited" | "rejected";
export type ProOrderInvoiceStatus =
  | "awaiting_payment"
  | "payment_submitted"
  | "dispatched"
  | "cancelled"
  | "rejected"
  | "refunded";

export interface ProExecutionDepositRecord {
  id: string;
  xbt_address: string;
  asset: WalletDepositAsset;
  network: string | null;
  deposit_address: string;
  quoted_usd: number;
  expected_asset_amount: number;
  spot_rate_usd: number;
  txid: string;
  status: ProDepositStatus;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface ProOrderInvoiceRecord {
  id: string;
  xbt_address: string;
  payment_mode: ProPaymentMode;
  fill_mode: "one_click" | "custom";
  price_usd_th_day: number;
  speed_ths: number;
  duration_hours: number;
  pool_url: string;
  worker: string;
  total_usd: number;
  asset: WalletDepositAsset | null;
  network: string | null;
  deposit_address: string | null;
  expected_asset_amount: number | null;
  spot_rate_usd: number | null;
  txid: string | null;
  status: ProOrderInvoiceStatus;
  tidehash_order_id: string | null;
  refund_owed_usd: number;
  review_note: string | null;
  reviewed_at: string | null;
  dispatched_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProExecutionAccountSummary {
  xbt_address: string;
  balance_usd: number;
  max_balance_usd: number;
  remaining_prefund_room_usd: number;
  pending_deposits_usd: number;
  pending_deposits_count: number;
  daily_cap_usd: number;
  daily_used_usd: number;
  daily_remaining_usd: number;
  awaiting_payment_count: number;
  pending_verification_count: number;
  dispatched_count: number;
  refund_owed_usd: number;
  default_pool_url: string;
  default_worker: string;
  updated_at: string;
}

export interface ProExecutionOverviewPayload {
  configured: boolean;
  schema_ready: boolean;
  fetched_at: string;
  account: ProExecutionAccountSummary;
  invoices: ProOrderInvoiceRecord[];
  orders: PartnerOrderSummary[];
  deposits: ProExecutionDepositRecord[];
  ledger: PartnerLedgerEntry[];
  market: PartnerMarketSnapshot | null;
  deposit_addresses: {
    BTC: string | null;
    XBT: string | null;
    USDC: string | null;
    USDC_NETWORK: string;
  };
  warnings: string[];
}

export type TideHashTopupPayMethod = "BTC" | "BTC-CHAIN" | "XBT" | "XBT-CHAIN";

export interface TideHashTopupInvoice {
  id: string | null;
  invoice_id?: string | null;
  amount_cents?: number | null;
  amount_usd: number | null;
  pay_method?: string | null;
  currency: string | null;
  network?: string | null;
  status: string | null;
  payment_address: string | null;
  payment_amount: number | null;
  payment_url: string | null;
  checkout_url?: string | null;
  checkout_url_suppressed?: boolean;
  suppressed_checkout_host?: string | null;
  warning?: string | null;
  expires_at: string | null;
  expires_at_estimated?: boolean;
  created_at: string;
}

export interface TideHashTopupSettlementStatus {
  invoice_id: string;
  settled: boolean;
  entry: PartnerLedgerEntry | null;
}

export interface OneClickFillAssessment {
  available: boolean;
  eligibleAtOrBelowMrrMedian: boolean;
  tidehashFillUsdThDay: number | null;
  mrrP50UsdThDay: number | null;
  spreadVsMrrPct: number | null;
  recommendedBidUsdThDay: number | null;
  speedThs: number;
  durationHours: number;
  estimatedCostUsd: number | null;
  maxOrderUsd: number;
  exceedsMaxOrderCap: boolean;
  cappedSpeedThs: number | null;
  cappedEstimatedCostUsd: number | null;
  canPayFromPrepaidBalance: boolean;
  prepaidShortfallUsd: number;
}
