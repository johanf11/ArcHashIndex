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
