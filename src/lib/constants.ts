export const CHAIN_ID = "xbt_blake2b" as const;
export const SATS_PER_BTC = 100_000_000;
export const MARKETPLACE_FEE_RATE = 0.03;
export const REFERENCE_EFFICIENCY = 0.85;
export const DEFAULT_BLOCKS_PER_DAY = 144;
export const MAX_BID_CEILING_MULTIPLIER = 1.2;

export const DEFAULT_SITE_URL = "https://arcxbt.net";
export const DEFAULT_GOOGLE_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1TrY17XciCSvg02p7depolk0wIBGC4ysA2diZqAPIs6g/edit";

export const VALID_HISTORY_RANGES = ["7d", "30d", "90d", "quarterly", "all"] as const;

export const DEFAULT_INDIFFERENCE_BUFFER_PCT = 15;
export const MIN_EFFICIENCY_PCT = 75;
export const MAX_EFFICIENCY_PCT = 90;

export interface ProPassOption {
  id: "pro_30d" | "pro_90d";
  label: string;
  duration_days: number;
  tier: "pro";
  price_sats: number;
  price_btc: number;
  summary: string;
}

export const PRO_PASS_OPTIONS: readonly ProPassOption[] = [
  {
    id: "pro_30d",
    label: "30-Day XBT Pro Pass",
    duration_days: 30,
    tier: "pro",
    price_sats: 50_000,
    price_btc: 0.0005,
    summary: "Real-time P10–P90 order-book feed, bargain P25 scanner, and live arbitrage spreads for 30 days.",
  },
  {
    id: "pro_90d",
    label: "90-Day XBT Pro Pass",
    duration_days: 90,
    tier: "pro",
    price_sats: 125_000,
    price_btc: 0.00125,
    summary: "Full 90-day quarterly Pro access with 17% sat savings, live delivered efficiency, and API feed.",
  },
] as const;
