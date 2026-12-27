export const MRR_MARKETPLACE_URL = "https://www.miningrigrentals.com/rigs/blake2b";
export const NICEHASH_MARKETPLACE_URL = "https://www.nicehash.com/my/marketplace/BLAKE2B_SIA";

/**
 * Appends an optional MiningRigRentals referral query parameter to an MRR URL.
 * Supports either a bare referral code (`"123456"` -> `?ref=123456`) or an explicit
 * `key=value` pair (`"ref=123456"` -> `?ref=123456`). Returns `baseUrl` unchanged
 * when no referral value is configured.
 */
export function appendMrrReferral(baseUrl: string, referral?: string | null): string {
  const trimmed = typeof referral === "string" ? referral.trim() : "";
  if (!trimmed) {
    return baseUrl;
  }

  const normalized = trimmed.replace(/^\?+/, "");
  if (!normalized) {
    return baseUrl;
  }

  const url = new URL(baseUrl);
  const eqIdx = normalized.indexOf("=");
  if (eqIdx > 0) {
    const key = normalized.slice(0, eqIdx).trim();
    const val = normalized.slice(eqIdx + 1).trim();
    if (key && val) {
      url.searchParams.set(key, val);
    }
  } else {
    url.searchParams.set("ref", normalized);
  }
  return url.toString();
}

export function buildMrrRigUrl(rigId: string, referral?: string | null): string {
  return appendMrrReferral(
    `https://www.miningrigrentals.com/rigs/${encodeURIComponent(rigId.trim())}`,
    referral
  );
}

export function buildMrrMarketplaceUrl(referral?: string | null): string {
  return appendMrrReferral(MRR_MARKETPLACE_URL, referral);
}
