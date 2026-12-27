import {
  DEFAULT_BLOCKS_PER_DAY,
  MARKETPLACE_FEE_RATE,
  SATS_PER_BTC,
} from "./constants";
import type { PublicIndexDelayedRow } from "./types";

export const CSV_HEADERS = [
  "timestamp_utc",
  "btc_usd",
  "xbt_usd",
  "xbt_btc_spot",
  "xbt_difficulty",
  "xbt_block_reward",
  "xbt_net_hash_ths",
  "th_per_xbt_day",
  "rent_btc_th_day_p25",
  "rent_btc_th_day_p50",
  "rent_usd_th_day_p50",
  "breakeven_xbt_btc_p50",
  "breakeven_xbt_usd_p50",
  "arb_spread_pct_p50",
  "active_rigs_count",
  "regime_signal",
  "provider_count",
  "total_listed_th",
  "available_th",
  "arb_spread_pct_eff_p50",
  "unique_owners_count",
] as const;

export function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function fmtNum(value: number | null, decimals: number): string {
  if (value === null || !Number.isFinite(value)) {
    return "";
  }
  return value.toFixed(decimals);
}

function fmtInt(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "";
  }
  return String(Math.round(value));
}

function fmtDifficulty(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "";
  }
  // Preserve full integer/decimal precision without ugly trailing float noise
  return Number.isInteger(value) ? value.toFixed(0) : value.toFixed(2);
}

function normalizeUtcIso(raw: string): string {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    return raw;
  }
  return d.toISOString();
}

/**
 * Formats one delayed index row into the 21-column CSV contract
 * for Google Sheets `=IMPORTDATA(...)` (columns A–S unchanged, T = Effective Spread,
 * U = unique_owners_count), computing safe fallbacks when any derived column is null.
 */
export function formatCsvRow(row: PublicIndexDelayedRow): string[] {
  const btcUsd = toFiniteNumber(row.btc_usd);
  const xbtUsd = toFiniteNumber(row.xbt_usd);
  const xbtDifficulty = toFiniteNumber(row.xbt_difficulty);
  const xbtBlockReward = toFiniteNumber(row.xbt_block_reward);
  const xbtNetHashThs = toFiniteNumber(row.xbt_net_hash_ths);
  const activeRigsCount = toFiniteNumber(row.active_rigs_count);
  const providerCount = toFiniteNumber(row.provider_count);
  const totalListedTh = toFiniteNumber(row.total_listed_th);
  const availableTh = toFiniteNumber(row.available_th);
  const uniqueOwnersCount = toFiniteNumber(row.unique_owners_count);

  const p50Sats = toFiniteNumber(row.rent_p50_median);
  const p25Sats = toFiniteNumber(row.rent_p25) ?? toFiniteNumber(row.daily_p25_close);

  const rentBtcThDayP25 = p25Sats !== null ? p25Sats / SATS_PER_BTC : null;
  const rentBtcThDayP50 = p50Sats !== null ? p50Sats / SATS_PER_BTC : null;

  let xbtBtcSpot = toFiniteNumber(row.xbt_btc_spot);
  if (xbtBtcSpot === null && xbtUsd !== null && btcUsd !== null && btcUsd > 0) {
    xbtBtcSpot = xbtUsd / btcUsd;
  }

  let thPerXbtDay = toFiniteNumber(row.th_per_xbt_day);
  if (thPerXbtDay === null && xbtBlockReward !== null && xbtBlockReward > 0) {
    if (xbtDifficulty !== null && xbtDifficulty > 0) {
      thPerXbtDay = (xbtDifficulty * 4_294_967_296) / (86_400 * xbtBlockReward * 1_000_000_000_000);
    } else if (xbtNetHashThs !== null && xbtNetHashThs > 0) {
      thPerXbtDay = xbtNetHashThs / (xbtBlockReward * DEFAULT_BLOCKS_PER_DAY);
    }
  }

  let rentUsdThDayP50 = toFiniteNumber(row.rent_usd_th_day_p50);
  if (rentUsdThDayP50 === null && rentBtcThDayP50 !== null && btcUsd !== null && btcUsd > 0) {
    rentUsdThDayP50 = rentBtcThDayP50 * btcUsd;
  }

  // Raw break-even (0% fee, 100% eff -> Simple Calculator) vs.
  // Effective break-even (3.00% fee & 75.00% delivered efficiency, 1.03 / 0.75 -> Advanced Calculator).
  const rawBeXbtBtc =
    rentBtcThDayP50 !== null && thPerXbtDay !== null ? thPerXbtDay * rentBtcThDayP50 : null;
  const effectiveRentBtcThDayP50 =
    rentBtcThDayP50 !== null ? rentBtcThDayP50 * ((1 + MARKETPLACE_FEE_RATE) / 0.75) : null;

  let breakevenXbtBtcP50 = toFiniteNumber(row.breakeven_xbt_btc_p50);
  if (breakevenXbtBtcP50 === null && effectiveRentBtcThDayP50 !== null && thPerXbtDay !== null) {
    breakevenXbtBtcP50 = thPerXbtDay * effectiveRentBtcThDayP50;
  }

  let breakevenXbtUsdP50 = toFiniteNumber(row.breakeven_xbt_usd_p50);
  if (breakevenXbtUsdP50 === null && breakevenXbtBtcP50 !== null && btcUsd !== null && btcUsd > 0) {
    breakevenXbtUsdP50 = breakevenXbtBtcP50 * btcUsd;
  }

  // Col N: Raw Spread (0% fee, 100% eff -> Simple Calculator)
  let arbSpreadPctP50 = toFiniteNumber(row.arb_spread_pct_p50);
  if (arbSpreadPctP50 === null && xbtBtcSpot !== null && rawBeXbtBtc !== null && rawBeXbtBtc > 0) {
    arbSpreadPctP50 = ((xbtBtcSpot - rawBeXbtBtc) / rawBeXbtBtc) * 100;
  }

  // Col T: Effective Spread (3% fee, 75% eff -> Advanced Calculator)
  let arbSpreadPctEffP50 = toFiniteNumber(row.arb_spread_pct_eff_p50);
  if (
    arbSpreadPctEffP50 === null &&
    xbtBtcSpot !== null &&
    breakevenXbtBtcP50 !== null &&
    breakevenXbtBtcP50 > 0
  ) {
    arbSpreadPctEffP50 = ((xbtBtcSpot - breakevenXbtBtcP50) / breakevenXbtBtcP50) * 100;
  }

  return [
    normalizeUtcIso(row.snapshot_ts),
    fmtNum(btcUsd, 2),
    fmtNum(xbtUsd, 2),
    fmtNum(xbtBtcSpot, 8),
    fmtDifficulty(xbtDifficulty),
    fmtNum(xbtBlockReward, 4),
    fmtNum(xbtNetHashThs, 2),
    fmtNum(thPerXbtDay, 4),
    fmtNum(rentBtcThDayP25, 8),
    fmtNum(rentBtcThDayP50, 8),
    fmtNum(rentUsdThDayP50, 4),
    fmtNum(breakevenXbtBtcP50, 8),
    fmtNum(breakevenXbtUsdP50, 2),
    fmtNum(arbSpreadPctP50, 2),
    fmtInt(activeRigsCount),
    row.regime_signal ?? "",
    fmtInt(providerCount),
    fmtNum(totalListedTh, 2),
    fmtNum(availableTh, 2),
    fmtNum(arbSpreadPctEffP50, 2),
    fmtInt(uniqueOwnersCount),
  ];
}

export function serializeIndexToCsv(rows: readonly PublicIndexDelayedRow[]): string {
  const lines: string[] = [CSV_HEADERS.join(",")];
  for (const row of rows) {
    lines.push(formatCsvRow(row).map(escapeCsvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}
