export const CHAIN_ID = "xbt_blake2b" as const;
export const SATS_PER_BTC = 100_000_000;
export const MARKETPLACE_FEE_RATE = 0.03;
export const REFERENCE_EFFICIENCY = 0.85;
export const DEFAULT_BLOCKS_PER_DAY = 144;
export const MAX_BID_CEILING_MULTIPLIER = 1.2;

export const DEFAULT_SITE_URL = "https://index.arcxbt.com";
export const DEFAULT_FREE_GOOGLE_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1LcBFJthmhRmd21Pge77RY6oYI9aFUSI2tGskTF7I7HM/edit";
export const DEFAULT_PRO_GOOGLE_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1TrY17XciCSvg02p7depolk0wIBGC4ysA2diZqAPIs6g/edit";
export const DEFAULT_GOOGLE_SHEET_URL = DEFAULT_FREE_GOOGLE_SHEET_URL;

export type SatPassPaymentAsset = "XBT" | "BTC";

// Payment rails (override via NEXT_PUBLIC_PRO_PAYMENT_XBT_ADDRESS / NEXT_PUBLIC_PRO_PAYMENT_BTC_ADDRESS)
export const PLACEHOLDER_XBT_PAYMENT_ADDRESS =
  "xbt1q_PLACEHOLDER_SET_NEXT_PUBLIC_PRO_PAYMENT_XBT_ADDRESS";
export const PLACEHOLDER_BTC_PAYMENT_ADDRESS =
  "bc1q_PLACEHOLDER_SET_NEXT_PUBLIC_PRO_PAYMENT_BTC_ADDRESS";
export const DEFAULT_XBT_EXPLORER_API_BASE = "https://mempool.kilombino.com/api";
export const DEFAULT_BTC_EXPLORER_API_BASE = "https://mempool.space/api";

export const VALID_HISTORY_RANGES = ["1d", "7d", "30d", "90d", "quarterly", "all"] as const;

export const DEFAULT_INDIFFERENCE_BUFFER_PCT = 15;
export const MIN_EFFICIENCY_PCT = 75;
export const MAX_EFFICIENCY_PCT = 95;

export interface ProPassOption {
  id: "pro_30d" | "pro_60d" | "pro_90d";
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
    label: "1-Month Pass (30 Days)",
    duration_days: 30,
    tier: "pro",
    price_sats: 50_000,
    price_btc: 0.0005,
    summary: "Real-time P10–P90 order-book feed, bargain P25 scanner, and Pro arbitrage calculator for 30 days.",
  },
  {
    id: "pro_60d",
    label: "2-Month Pass (60 Days)",
    duration_days: 60,
    tier: "pro",
    price_sats: 90_000,
    price_btc: 0.0009,
    summary: "60-day Pro access with 10% sat savings, live delivered efficiency, and full spreadsheet export.",
  },
  {
    id: "pro_90d",
    label: "3-Month Pass (90 Days)",
    duration_days: 90,
    tier: "pro",
    price_sats: 125_000,
    price_btc: 0.00125,
    summary: "Full 90-day quarterly Pro access with 17% sat savings, live P10–P90 matrix, and API feed.",
  },
] as const;

/**
 * Resolves the highest qualifying sat pass tier for an incoming payment amount (in sats).
 * Returns null if the payment is below the minimum 1-month pass threshold (50,000 sats).
 */
export function resolvePassTierForSats(paidSats: number): ProPassOption | null {
  if (!Number.isFinite(paidSats) || paidSats <= 0) {
    return null;
  }
  const sortedDesc = [...PRO_PASS_OPTIONS].sort((a, b) => b.price_sats - a.price_sats);
  return sortedDesc.find((opt) => paidSats >= opt.price_sats) ?? null;
}

export function isPlaceholderPaymentValue(value: string | null | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  return !trimmed || trimmed.toLowerCase().includes("placeholder");
}
