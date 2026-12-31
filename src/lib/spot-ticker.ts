import type {
  HistoryPoint,
  LatestIndexPayload,
  ProLiveIndexPayload,
  SpotPriceSummary,
} from "./types";

const MS_PER_HOUR = 3_600_000;
const TARGET_LOOKBACK_MS = 24 * MS_PER_HOUR;
const MAX_LOOKBACK_MS = 36 * MS_PER_HOUR;

function positiveFinite(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}

/**
 * Computes the percentage change from a 24h baseline price to the current price.
 * Returns null when either price is missing or non-positive.
 */
export function computeSpot24hPct(
  current: number | null | undefined,
  baseline: number | null | undefined
): number | null {
  const curr = positiveFinite(current);
  const base = positiveFinite(baseline);
  if (curr === null || base === null) {
    return null;
  }
  return ((curr - base) / base) * 100;
}

function find24hBaseline(
  latestMs: number,
  points: ReadonlyArray<Pick<HistoryPoint, "snapshot_ts" | "xbt_usd" | "btc_usd">>,
  field: "xbt_usd" | "btc_usd"
): number | null {
  if (!Number.isFinite(latestMs) || points.length === 0) {
    return null;
  }

  const targetMs = latestMs - TARGET_LOOKBACK_MS;
  const earliestAllowedMs = latestMs - MAX_LOOKBACK_MS;

  let bestValue: number | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const pt of points) {
    const val = positiveFinite(pt[field]);
    if (val === null) continue;
    const ptMs = new Date(pt.snapshot_ts).getTime();
    if (!Number.isFinite(ptMs) || ptMs >= latestMs || ptMs < earliestAllowedMs) {
      continue;
    }
    const distance = Math.abs(ptMs - targetMs);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestValue = val;
    }
  }

  return bestValue;
}

/**
 * Derives a compact spot price summary (XBT/USD, BTC/USD, and trailing 24h % changes)
 * directly from the latest delayed benchmark snapshot and the already-fetched 1D history.
 */
export function buildSpotPriceSummary(
  latest: Pick<
    LatestIndexPayload,
    "xbt_usd" | "btc_usd" | "xbt_net_hash_ths" | "delay_minutes" | "snapshot_ts"
  >,
  historyPoints: ReadonlyArray<Pick<HistoryPoint, "snapshot_ts" | "xbt_usd" | "btc_usd">>
): SpotPriceSummary {
  const latestMs = new Date(latest.snapshot_ts).getTime();
  const xbtBaseline = find24hBaseline(latestMs, historyPoints, "xbt_usd");
  const btcBaseline = find24hBaseline(latestMs, historyPoints, "btc_usd");

  return {
    xbt_usd: positiveFinite(latest.xbt_usd),
    btc_usd: positiveFinite(latest.btc_usd),
    xbt_usd_24h_pct: computeSpot24hPct(latest.xbt_usd, xbtBaseline),
    btc_usd_24h_pct: computeSpot24hPct(latest.btc_usd, btcBaseline),
    xbt_usd_24h_baseline: xbtBaseline,
    btc_usd_24h_baseline: btcBaseline,
    xbt_net_hash_ths: positiveFinite(latest.xbt_net_hash_ths),
    delay_minutes: latest.delay_minutes,
    is_live: false,
    snapshot_ts: latest.snapshot_ts,
  };
}

/**
 * Upgrades a delayed SpotPriceSummary with live Pro snapshot spot prices while preserving
 * the trailing 24h baseline for consistent 24h percentage deltas.
 */
export function withLiveProSpotPrices(
  base: SpotPriceSummary,
  proLive: Pick<ProLiveIndexPayload, "xbt_usd" | "btc_usd" | "xbt_net_hash_ths" | "snapshot_ts">
): SpotPriceSummary {
  const liveXbt = positiveFinite(proLive.xbt_usd) ?? base.xbt_usd;
  const liveBtc = positiveFinite(proLive.btc_usd) ?? base.btc_usd;
  const liveNetHash = positiveFinite(proLive.xbt_net_hash_ths) ?? base.xbt_net_hash_ths;

  return {
    ...base,
    xbt_usd: liveXbt,
    btc_usd: liveBtc,
    xbt_usd_24h_pct: computeSpot24hPct(liveXbt, base.xbt_usd_24h_baseline),
    btc_usd_24h_pct: computeSpot24hPct(liveBtc, base.btc_usd_24h_baseline),
    xbt_net_hash_ths: liveNetHash,
    delay_minutes: 0,
    is_live: true,
    snapshot_ts: proLive.snapshot_ts,
  };
}
