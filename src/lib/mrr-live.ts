import { SATS_PER_BTC } from "./constants";
import { buildMrrRigUrl } from "./mrr-links";
import type {
  ProListingDto,
  ProListingsPayload,
  ProListingsStatusFilter,
} from "./types";

const MRR_API_BASE = "https://www.miningrigrentals.com/api/v2";
const LIVE_MRR_CACHE_TTL_MS = 15_000;
const LIVE_MRR_TIMEOUT_MS = 3_500;
const MIN_RIG_HASH_TH = 0.1;

const HASH_UNIT_TO_H: Record<string, number> = {
  h: 1,
  hash: 1,
  kh: 1e3,
  mh: 1e6,
  gh: 1e9,
  th: 1e12,
  ph: 1e15,
  eh: 1e18,
};

const OFFLINE_STATUSES = new Set(["offline", "disabled", "dead", "inactive"]);

interface LiveMrrCacheEntry {
  fetchedAtMs: number;
  listings: ProListingDto[];
}

const liveMrrCache = new Map<ProListingsStatusFilter, LiveMrrCacheEntry>();

function safeFloat(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === "boolean" || value === "") {
    return null;
  }
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function unitScaleH(rawUnit: unknown): number | null {
  if (typeof rawUnit !== "string") return null;
  let unit = rawUnit.trim().toLowerCase();
  if (unit.endsWith("/s")) unit = unit.slice(0, -2);
  if (unit === "h" || unit === "hash") return 1;
  if (unit.length === 1 && ["k", "m", "g", "t", "p", "e"].includes(unit)) {
    unit = `${unit}h`;
  }
  return HASH_UNIT_TO_H[unit] ?? null;
}

function normalizeHashrateToTh(value: number, unit: unknown): number | null {
  const scale = unitScaleH(unit);
  if (!scale || !Number.isFinite(value)) return null;
  return value * (scale / 1e12);
}

function extractDeliveredHashTh(hashrateObj: Record<string, unknown>): number | null {
  for (const key of ["last_15min", "last_30min", "last_5min"]) {
    const win = hashrateObj[key];
    if (!win || typeof win !== "object" || Array.isArray(win)) continue;
    const rec = win as Record<string, unknown>;
    const rawVal = safeFloat(rec.hash);
    if (rawVal === null || rawVal <= 0) continue;
    const converted = normalizeHashrateToTh(rawVal, rec.type);
    if (converted !== null && converted > 0) {
      return converted;
    }
  }
  return null;
}

function extractAskBtcThDay(
  record: Record<string, unknown>,
  postedHashRaw: number,
  postedUnit: string
): number | null {
  const priceObj =
    record.price && typeof record.price === "object" && !Array.isArray(record.price)
      ? (record.price as Record<string, unknown>)
      : null;
  if (!priceObj) return null;

  const btcObj =
    priceObj.BTC && typeof priceObj.BTC === "object" && !Array.isArray(priceObj.BTC)
      ? (priceObj.BTC as Record<string, unknown>)
      : null;
  if (!btcObj || btcObj.enabled !== true) return null;

  const priceUnit = typeof priceObj.type === "string" && priceObj.type.trim() ? priceObj.type : postedUnit;
  const dayPrice = safeFloat(btcObj.price);
  if (dayPrice !== null && dayPrice > 0) {
    const sourceScale = unitScaleH(priceUnit);
    if (!sourceScale) return null;
    return dayPrice * (1e12 / sourceScale);
  }

  const postedTh = normalizeHashrateToTh(postedHashRaw, postedUnit);
  if (!postedTh || postedTh <= 0) return null;

  const hourTotal = safeFloat(btcObj.hour);
  if (hourTotal !== null && hourTotal > 0) {
    return (hourTotal / postedTh) * 24;
  }

  const minhrsTotal = safeFloat(btcObj.minhrs);
  const minHours = safeFloat(record.minhours);
  if (minhrsTotal !== null && minhrsTotal > 0 && minHours !== null && minHours > 0) {
    return (minhrsTotal / postedTh) * (24 / minHours);
  }

  return null;
}

/**
 * Parses a single live MiningRigRentals API v2 `/rig` record into our canonical `ProListingDto`.
 * Uses exact `price.BTC.price` normalized to sats/TH/day so the scanner matches MRR checkout pages 1:1.
 */
export function parseMrrLiveRigRecord(
  raw: unknown,
  referralCode: string | null = null
): ProListingDto | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const rawId = record.id;
  if (rawId === null || rawId === undefined || String(rawId).trim() === "") {
    return null;
  }
  const rigId = String(rawId).trim();

  if (typeof record.type === "string" && record.type.trim().toLowerCase() !== "blake2b") {
    return null;
  }

  const statusObj =
    record.status && typeof record.status === "object" && !Array.isArray(record.status)
      ? (record.status as Record<string, unknown>)
      : {};
  const isOnline = record.online !== false && statusObj.online !== false;
  const isRented =
    Boolean(statusObj.rented) ||
    String(statusObj.status ?? "").trim().toLowerCase() === "rented";
  const rawStatus = String(
    statusObj.status ?? (isRented ? "rented" : "available")
  )
    .trim()
    .toLowerCase();

  const status = isRented ? "rented" : !isOnline ? "offline" : rawStatus;
  if (!isOnline || OFFLINE_STATUSES.has(status)) {
    return null;
  }

  const hashrateObj =
    record.hashrate && typeof record.hashrate === "object" && !Array.isArray(record.hashrate)
      ? (record.hashrate as Record<string, unknown>)
      : {};
  const advObj =
    hashrateObj.advertised &&
    typeof hashrateObj.advertised === "object" &&
    !Array.isArray(hashrateObj.advertised)
      ? (hashrateObj.advertised as Record<string, unknown>)
      : {};

  const postedHashRaw = safeFloat(advObj.hash);
  const postedUnit = typeof advObj.type === "string" && advObj.type.trim() ? advObj.type : "th";
  if (postedHashRaw === null || postedHashRaw <= 0) {
    return null;
  }
  const postedTh = normalizeHashrateToTh(postedHashRaw, postedUnit);
  if (postedTh === null || postedTh < MIN_RIG_HASH_TH) {
    return null;
  }

  const askBtcThDay = extractAskBtcThDay(record, postedHashRaw, postedUnit);
  if (askBtcThDay === null || askBtcThDay <= 0) {
    return null;
  }
  const askSats = Number((askBtcThDay * SATS_PER_BTC).toFixed(2));

  const deliveredTh = extractDeliveredHashTh(hashrateObj);
  const deliveredEffPct =
    deliveredTh !== null && postedTh > 0
      ? Number(((deliveredTh / postedTh) * 100).toFixed(2))
      : null;

  const rawRpi = safeFloat(record.rpi);
  const rpiScore =
    rawRpi !== null ? Number(Math.min(100, Math.max(0, rawRpi)).toFixed(2)) : null;

  const region =
    typeof record.region === "string" && record.region.trim().length > 0
      ? record.region.trim()
      : null;
  const minHours = safeFloat(record.minhours);
  const maxHours = safeFloat(record.maxhours);

  return {
    source: "mrr",
    rig_id: rigId,
    ask_sats_th_day: askSats,
    posted_hash_th: Number(postedTh.toFixed(4)),
    delivered_hash_th: deliveredTh !== null ? Number(deliveredTh.toFixed(4)) : null,
    delivered_eff_pct: deliveredEffPct,
    rpi_score: rpiScore,
    status,
    region,
    min_hours: minHours,
    max_hours: maxHours,
    deep_link: buildMrrRigUrl(rigId, referralCode),
  };
}

export function clearLiveMrrCache(): void {
  liveMrrCache.clear();
}

/**
 * Fetches live MRR Blake2b rig listings sorted ascending by ask price directly from MRR's public v2 API.
 * Uses a 15-second in-memory cache (bypassed on explicit Refresh) and fails gracefully to `null`.
 */
export async function fetchLiveMrrBlake2bListings(options: {
  status: ProListingsStatusFilter;
  referralCode?: string | null;
  bypassCache?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<ProListingDto[] | null> {
  const status = options.status === "all" ? "all" : "available";
  const now = Date.now();
  const cached = liveMrrCache.get(status);
  if (!options.bypassCache && cached && now - cached.fetchedAtMs < LIVE_MRR_CACHE_TTL_MS) {
    return cached.listings;
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const params = new URLSearchParams({
    type: "blake2b",
    orderby: "price",
    orderdir: "asc",
    count: "100",
    rented: status === "all" ? "true" : "false",
  });

  try {
    const response = await fetchFn(`${MRR_API_BASE}/rig?${params.toString()}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(LIVE_MRR_TIMEOUT_MS),
    });
    if (!response.ok) {
      return null;
    }
    const json = (await response.json()) as {
      success?: boolean;
      data?: { records?: unknown[] };
    };
    if (!json || json.success !== true || !Array.isArray(json.data?.records)) {
      return null;
    }

    const parsed: ProListingDto[] = [];
    for (const rec of json.data.records) {
      const dto = parseMrrLiveRigRecord(rec, options.referralCode ?? null);
      if (!dto) continue;
      if (status === "available" && dto.status !== "available") continue;
      parsed.push(dto);
    }

    parsed.sort((a, b) => {
      if (a.ask_sats_th_day !== b.ask_sats_th_day) {
        return a.ask_sats_th_day - b.ask_sats_th_day;
      }
      return b.posted_hash_th - a.posted_hash_th;
    });

    liveMrrCache.set(status, { fetchedAtMs: now, listings: parsed });
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Replaces stale 15-minute MRR snapshot rows with live MRR listings while preserving
 * TideHash rows and TideHash ticker telemetry from the Supabase snapshot.
 */
export function mergeLiveMrrIntoListingsPayload(
  snapshot: ProListingsPayload,
  liveMrrListings: ProListingDto[],
  options: {
    maxSats: number | null;
    status: ProListingsStatusFilter;
    limit: number;
  }
): ProListingsPayload {
  const nonMrrRows = snapshot.listings.filter(
    (item) => item.source.toLowerCase() !== "mrr"
  );

  const filteredLiveMrr = liveMrrListings.filter((item) => {
    if (options.status === "available" && item.status !== "available") {
      return false;
    }
    if (options.maxSats !== null && item.ask_sats_th_day > options.maxSats) {
      return false;
    }
    return true;
  });

  const combined = [...filteredLiveMrr, ...nonMrrRows].sort((a, b) => {
    if (a.ask_sats_th_day !== b.ask_sats_th_day) {
      return a.ask_sats_th_day - b.ask_sats_th_day;
    }
    return b.posted_hash_th - a.posted_hash_th;
  });

  let matchingAvailableTh = 0;
  for (const item of combined) {
    if (item.status === "available") {
      matchingAvailableTh += item.posted_hash_th;
    }
  }

  return {
    ...snapshot,
    snapshot_ts: new Date().toISOString(),
    price_freshness: "live_mrr",
    summary: {
      matching_rigs: combined.length,
      matching_available_th: Number(matchingAvailableTh.toFixed(2)),
      cheapest_sats: combined.length > 0 ? combined[0].ask_sats_th_day : null,
    },
    listings: combined.slice(0, options.limit),
  };
}
