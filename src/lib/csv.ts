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
  "raw_breakeven_xbt_btc_p50",
  "raw_breakeven_xbt_usd_p50",
  "raw_arb_spread_pct_p50",
  "eff_breakeven_xbt_btc_p50",
  "eff_breakeven_xbt_usd_p50",
  "eff_arb_spread_pct_p50",
  "regime_signal",
  "active_rigs_count",
  "provider_count",
  "total_listed_th",
  "available_th",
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

function deriveEffectiveBreakevenXbtBtc(
  thPerXbtDay: number | null,
  rentBtcThDayP50: number | null
): number | null {
  if (thPerXbtDay === null || rentBtcThDayP50 === null) {
    return null;
  }
  return thPerXbtDay * rentBtcThDayP50 * ((1 + MARKETPLACE_FEE_RATE) / 0.75);
}

function deriveEffectiveBreakevenXbtUsd(
  effBreakevenXbtBtcP50: number | null,
  btcUsd: number | null
): number | null {
  if (effBreakevenXbtBtcP50 === null || btcUsd === null || btcUsd <= 0) {
    return null;
  }
  return effBreakevenXbtBtcP50 * btcUsd;
}

function deriveRegimeFromEffSpread(effSpreadPct: number | null): string {
  if (effSpreadPct === null || !Number.isFinite(effSpreadPct)) {
    return "";
  }
  if (effSpreadPct < -15) return "BUY_SPOT";
  if (effSpreadPct > 15) return "RENT_HASH";
  return "NEUTRAL";
}

/**
 * Formats one delayed index row into the 22-column (A–V) CSV contract
 * for Google Sheets `=IMPORTDATA(...)`:
 * - Cols H: difficulty-based `th_per_xbt_day` = (diff * 2^32) / (86,400 * reward * 1e12)
 * - Cols L–N: Raw break-even & spread (0% fee, 100% eff — Simple Calculator)
 * - Cols O–Q: Effective break-even & spread (3% fee, 75% eff, 1.03 / 0.75 — Advanced Calculator)
 * - Col R: `regime_signal` derived from `eff_arb_spread_pct_p50` vs. ±15% buffer
 * - Cols S–V: marketplace capacity & liquidity (`active_rigs_count`, `provider_count`, `total_listed_th`, `available_th`)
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

  const p50Sats = toFiniteNumber(row.rent_p50_median);
  const p25Sats = toFiniteNumber(row.rent_p25) ?? toFiniteNumber(row.daily_p25_close);

  const rentBtcThDayP25 = p25Sats !== null ? p25Sats / SATS_PER_BTC : null;
  const rentBtcThDayP50 = p50Sats !== null ? p50Sats / SATS_PER_BTC : null;

  let xbtBtcSpot = toFiniteNumber(row.xbt_btc_spot);
  if (xbtBtcSpot === null && xbtUsd !== null && btcUsd !== null && btcUsd > 0) {
    xbtBtcSpot = xbtUsd / btcUsd;
  }

  // Always prefer difficulty-derived th_per_xbt_day when standard difficulty is available
  // so legacy pre-migration-005 rows reconcile with the exact same ~95.9890 TH/s base.
  let thPerXbtDay: number | null = null;
  if (xbtDifficulty !== null && xbtDifficulty > 0 && xbtBlockReward !== null && xbtBlockReward > 0) {
    thPerXbtDay = (xbtDifficulty * 4_294_967_296) / (86_400 * xbtBlockReward * 1_000_000_000_000);
  } else {
    thPerXbtDay = toFiniteNumber(row.th_per_xbt_day);
    if (
      thPerXbtDay === null &&
      xbtNetHashThs !== null &&
      xbtNetHashThs > 0 &&
      xbtBlockReward !== null &&
      xbtBlockReward > 0
    ) {
      thPerXbtDay = xbtNetHashThs / (xbtBlockReward * DEFAULT_BLOCKS_PER_DAY);
    }
  }

  let rentUsdThDayP50 = toFiniteNumber(row.rent_usd_th_day_p50);
  if (rentUsdThDayP50 === null && rentBtcThDayP50 !== null && btcUsd !== null && btcUsd > 0) {
    rentUsdThDayP50 = rentBtcThDayP50 * btcUsd;
  }

  // Cols L–N: Raw break-even & spread (0% fee, 100% efficiency)
  const rawBreakevenXbtBtcP50 =
    thPerXbtDay !== null && rentBtcThDayP50 !== null ? thPerXbtDay * rentBtcThDayP50 : null;
  const rawBreakevenXbtUsdP50 =
    rawBreakevenXbtBtcP50 !== null && btcUsd !== null && btcUsd > 0
      ? rawBreakevenXbtBtcP50 * btcUsd
      : null;

  const hasStoredEffSpread = toFiniteNumber(row.arb_spread_pct_eff_p50) !== null;
  let rawArbSpreadPctP50 = hasStoredEffSpread ? toFiniteNumber(row.arb_spread_pct_p50) : null;
  if (
    rawArbSpreadPctP50 === null &&
    xbtBtcSpot !== null &&
    rawBreakevenXbtBtcP50 !== null &&
    rawBreakevenXbtBtcP50 > 0
  ) {
    rawArbSpreadPctP50 = ((xbtBtcSpot - rawBreakevenXbtBtcP50) / rawBreakevenXbtBtcP50) * 100;
  }

  // Cols O–P: prefer generated view columns. Derive only when that value is absent.
  // A stored 0 stays 0; missing inputs stay blank rather than coercing to 0.
  const effBreakevenXbtBtcP50 =
    toFiniteNumber(row.eff_breakeven_xbt_btc_p50) ??
    deriveEffectiveBreakevenXbtBtc(thPerXbtDay, rentBtcThDayP50);
  const effBreakevenXbtUsdP50 =
    toFiniteNumber(row.eff_breakeven_xbt_usd_p50) ??
    deriveEffectiveBreakevenXbtUsd(effBreakevenXbtBtcP50, btcUsd);
  let effArbSpreadPctP50 = toFiniteNumber(row.arb_spread_pct_eff_p50);
  if (
    effArbSpreadPctP50 === null &&
    xbtBtcSpot !== null &&
    effBreakevenXbtBtcP50 !== null &&
    effBreakevenXbtBtcP50 > 0
  ) {
    effArbSpreadPctP50 = ((xbtBtcSpot - effBreakevenXbtBtcP50) / effBreakevenXbtBtcP50) * 100;
  }

  const regimeSignal = hasStoredEffSpread
    ? (row.regime_signal ?? deriveRegimeFromEffSpread(effArbSpreadPctP50))
    : deriveRegimeFromEffSpread(effArbSpreadPctP50) || (row.regime_signal ?? "");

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
    fmtNum(rawBreakevenXbtBtcP50, 8),
    fmtNum(rawBreakevenXbtUsdP50, 2),
    fmtNum(rawArbSpreadPctP50, 2),
    fmtNum(effBreakevenXbtBtcP50, 8),
    fmtNum(effBreakevenXbtUsdP50, 2),
    fmtNum(effArbSpreadPctP50, 2),
    regimeSignal,
    fmtInt(activeRigsCount),
    fmtInt(providerCount),
    fmtNum(totalListedTh, 2),
    fmtNum(availableTh, 2),
  ];
}

export function serializeIndexToCsv(rows: readonly PublicIndexDelayedRow[]): string {
  const lines: string[] = [CSV_HEADERS.join(",")];
  for (const row of rows) {
    lines.push(formatCsvRow(row).map(escapeCsvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}
