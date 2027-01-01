import { isPlaceholderPaymentValue } from "./constants";
import type { OneClickFillAssessment, WalletDepositAsset } from "./types";

export const MAX_PREPAID_BALANCE_USD = 500;
export const MAX_ORDER_USD = 500;
export const MAX_USER_DAILY_USD = 500;
export const WALLET_DEPOSIT_PRESETS_USD = [50, 100, 250, 500] as const;
export const OPERATOR_TOPUP_PRESETS_USD = [50, 100, 250, 500] as const;
export const DEFAULT_ONE_CLICK_DURATION_HOURS = 24;

/**
 * Estimates exact total USD order cost: bid ($/TH/d) * speed (TH/s) * (durationHours / 24).
 */
export function computeOrderEstimatedCostUsd(
  priceUsdThDay: number,
  speedThs: number,
  durationHours: number = DEFAULT_ONE_CLICK_DURATION_HOURS
): number | null {
  if (
    !Number.isFinite(priceUsdThDay) ||
    priceUsdThDay <= 0 ||
    !Number.isFinite(speedThs) ||
    speedThs <= 0 ||
    !Number.isFinite(durationHours) ||
    durationHours <= 0
  ) {
    return null;
  }
  const total = priceUsdThDay * speedThs * (durationHours / 24);
  return Number(total.toFixed(2));
}

/**
 * Computes the maximum whole TH/s that fits within a USD budget at a given bid and duration.
 */
export function computeMaxSpeedForBudget(
  priceUsdThDay: number,
  durationHours: number = DEFAULT_ONE_CLICK_DURATION_HOURS,
  maxUsd: number = MAX_ORDER_USD
): number | null {
  if (
    !Number.isFinite(priceUsdThDay) ||
    priceUsdThDay <= 0 ||
    !Number.isFinite(durationHours) ||
    durationHours <= 0 ||
    !Number.isFinite(maxUsd) ||
    maxUsd <= 0
  ) {
    return null;
  }
  const costPerTh = priceUsdThDay * (durationHours / 24);
  if (costPerTh <= 0) return null;
  const maxSpeed = Math.floor(maxUsd / costPerTh);
  return maxSpeed >= 1 ? maxSpeed : null;
}

/**
 * Computes remaining headroom under the strict $500 max prepaid balance cap.
 */
export function computeRemainingPrefundRoomUsd(
  currentBalanceUsd: number,
  pendingDepositsUsd: number = 0
): number {
  const bal = Number.isFinite(currentBalanceUsd) ? Math.max(0, currentBalanceUsd) : 0;
  const pending = Number.isFinite(pendingDepositsUsd) ? Math.max(0, pendingDepositsUsd) : 0;
  return Math.max(0, Number((MAX_PREPAID_BALANCE_USD - bal - pending).toFixed(2)));
}

/**
 * Converts a target USD deposit or order invoice total into the exact BTC, XBT, or USDC amount.
 */
export function computeDepositAssetAmount(params: {
  amountUsd: number;
  asset: WalletDepositAsset;
  btcUsd: number | null;
  xbtUsd: number | null;
}): { assetAmount: number; spotRateUsd: number; decimals: number } | null {
  const { amountUsd, asset, btcUsd, xbtUsd } = params;
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
    return null;
  }
  if (asset === "USDC") {
    return {
      assetAmount: Number(amountUsd.toFixed(2)),
      spotRateUsd: 1,
      decimals: 2,
    };
  }
  if (asset === "BTC") {
    if (!btcUsd || !Number.isFinite(btcUsd) || btcUsd <= 0) {
      return null;
    }
    return {
      assetAmount: Number((amountUsd / btcUsd).toFixed(8)),
      spotRateUsd: btcUsd,
      decimals: 8,
    };
  }
  if (!xbtUsd || !Number.isFinite(xbtUsd) || xbtUsd <= 0) {
    return null;
  }
  return {
    assetAmount: Number((amountUsd / xbtUsd).toFixed(4)),
    spotRateUsd: xbtUsd,
    decimals: 4,
  };
}

/**
 * Evaluates TideHash's live clearing / base fill price against the MRR P50 median,
 * checks the $500 max order/24h cap, AND checks whether the user's capped prepaid balance
 * can fund instant execution (vs. Pay-Per-Order invoice).
 */
export function assessOneClickTideHashFill(params: {
  tidehashFillUsdThDay: number | null;
  mrrP50UsdThDay: number | null;
  requiredHashrateThs: number;
  durationHours?: number;
  remainingCapUsd?: number | null;
  prepaidBalanceUsd?: number | null;
}): OneClickFillAssessment {
  const durationHours =
    params.durationHours && Number.isFinite(params.durationHours) && params.durationHours > 0
      ? params.durationHours
      : DEFAULT_ONE_CLICK_DURATION_HOURS;

  const speedThs =
    Number.isFinite(params.requiredHashrateThs) && params.requiredHashrateThs > 0
      ? Math.max(1, Math.round(params.requiredHashrateThs))
      : 10;

  const thPrice =
    params.tidehashFillUsdThDay !== null &&
    Number.isFinite(params.tidehashFillUsdThDay) &&
    params.tidehashFillUsdThDay > 0
      ? Number(params.tidehashFillUsdThDay.toFixed(2))
      : null;

  const mrrMedian =
    params.mrrP50UsdThDay !== null &&
    Number.isFinite(params.mrrP50UsdThDay) &&
    params.mrrP50UsdThDay > 0
      ? Number(params.mrrP50UsdThDay.toFixed(2))
      : null;

  const maxOrderUsd =
    params.remainingCapUsd !== undefined &&
    params.remainingCapUsd !== null &&
    Number.isFinite(params.remainingCapUsd)
      ? Math.max(0, Math.min(MAX_ORDER_USD, Number(params.remainingCapUsd.toFixed(2))))
      : MAX_ORDER_USD;

  const available = thPrice !== null;
  const spreadVsMrrPct =
    thPrice !== null && mrrMedian !== null
      ? Number((((thPrice - mrrMedian) / mrrMedian) * 100).toFixed(1))
      : null;

  const eligibleAtOrBelowMrrMedian =
    thPrice !== null && (mrrMedian === null || thPrice <= mrrMedian);

  const recommendedBidUsdThDay = eligibleAtOrBelowMrrMedian
    ? thPrice
    : mrrMedian ?? thPrice;

  const estimatedCostUsd =
    recommendedBidUsdThDay !== null
      ? computeOrderEstimatedCostUsd(recommendedBidUsdThDay, speedThs, durationHours)
      : null;

  const exceedsMaxOrderCap =
    estimatedCostUsd !== null && estimatedCostUsd > maxOrderUsd;

  const cappedSpeedThs =
    exceedsMaxOrderCap && recommendedBidUsdThDay !== null && maxOrderUsd > 0
      ? computeMaxSpeedForBudget(recommendedBidUsdThDay, durationHours, maxOrderUsd)
      : null;

  const cappedEstimatedCostUsd =
    cappedSpeedThs !== null && recommendedBidUsdThDay !== null
      ? computeOrderEstimatedCostUsd(recommendedBidUsdThDay, cappedSpeedThs, durationHours)
      : null;

  const effectiveTargetCost = exceedsMaxOrderCap ? cappedEstimatedCostUsd : estimatedCostUsd;
  const prepaidBal =
    params.prepaidBalanceUsd !== undefined &&
    params.prepaidBalanceUsd !== null &&
    Number.isFinite(params.prepaidBalanceUsd)
      ? Math.max(0, params.prepaidBalanceUsd)
      : 0;

  const canPayFromPrepaidBalance =
    effectiveTargetCost !== null && effectiveTargetCost > 0 && prepaidBal >= effectiveTargetCost;

  const prepaidShortfallUsd =
    effectiveTargetCost !== null && effectiveTargetCost > prepaidBal
      ? Number((effectiveTargetCost - prepaidBal).toFixed(2))
      : 0;

  return {
    available,
    eligibleAtOrBelowMrrMedian,
    tidehashFillUsdThDay: thPrice,
    mrrP50UsdThDay: mrrMedian,
    spreadVsMrrPct,
    recommendedBidUsdThDay,
    speedThs,
    durationHours,
    estimatedCostUsd,
    maxOrderUsd,
    exceedsMaxOrderCap,
    cappedSpeedThs,
    cappedEstimatedCostUsd,
    canPayFromPrepaidBalance,
    prepaidShortfallUsd,
  };
}

export const DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS = [
  "tidehash.com",
  "www.tidehash.com",
  "pay.tidehash.com",
] as const;

export const BLOCKED_CHECKOUT_HOSTS = [
  "infinity-hash.io",
  "pay.infinity-hash.io",
] as const;

export interface CheckoutUrlValidationResult {
  safeUrl: string | null;
  blocked: boolean;
  rejectedHost: string | null;
  reason:
    | "empty"
    | "invalid_url"
    | "non_https"
    | "credentials_not_allowed"
    | "blocked_host"
    | "host_not_allowlisted"
    | null;
}

function isBlockedCheckoutHost(host: string): boolean {
  return BLOCKED_CHECKOUT_HOSTS.some(
    (blocked) => host === blocked || host.endsWith(`.${blocked}`)
  );
}

/**
 * Parses a comma-separated list of allowed hostnames, rejecting wildcards, empty entries,
 * and any host matching the permanently blocked Infinity Hash domain.
 */
export function parseAllowedHosts(
  raw: string | undefined,
  fallback: readonly string[]
): string[] {
  const source = raw !== undefined && raw.trim().length > 0 ? raw.split(",") : fallback;
  const seen = new Set<string>();
  for (const item of source) {
    const normalized = item.trim().toLowerCase().replace(/\.+$/, "");
    if (!normalized || normalized.includes("*")) {
      continue;
    }
    if (isBlockedCheckoutHost(normalized)) {
      continue;
    }
    seen.add(normalized);
  }
  return Array.from(seen);
}

/**
 * Returns the allowlisted checkout hostnames for TideHash top-up invoices.
 */
export function getAllowedTideHashCheckoutHosts(
  env?: Record<string, string | undefined>
): string[] {
  const raw = env
    ? env.TIDEHASH_ALLOWED_CHECKOUT_HOSTS?.trim() ||
      env.NEXT_PUBLIC_TIDEHASH_ALLOWED_CHECKOUT_HOSTS?.trim() ||
      undefined
    : process.env.TIDEHASH_ALLOWED_CHECKOUT_HOSTS?.trim() ||
      process.env.NEXT_PUBLIC_TIDEHASH_ALLOWED_CHECKOUT_HOSTS?.trim() ||
      undefined;
  return parseAllowedHosts(raw, DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS);
}

function extractHostFromUrlOrHost(raw: string | undefined): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (trimmed.includes("://")) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:") {
        return undefined;
      }
      return parsed.hostname;
    } catch {
      return undefined;
    }
  }
  const hostOnly = trimmed.split("/")[0]?.split(":")[0]?.trim();
  return hostOnly || undefined;
}

/**
 * Returns the allowlisted checkout hostnames for self-hosted BTCPay Server, or empty when unset.
 */
export function getAllowedBtcPayCheckoutHosts(
  env?: Record<string, string | undefined>
): string[] {
  const rawUrl = env ? env.BTCPAY_SERVER_URL : process.env.BTCPAY_SERVER_URL;
  const rawPublicHost = env
    ? env.NEXT_PUBLIC_BTCPAY_CHECKOUT_HOST
    : process.env.NEXT_PUBLIC_BTCPAY_CHECKOUT_HOST;

  const extracted: string[] = [];
  for (const source of [rawUrl, rawPublicHost]) {
    if (!source || !source.trim()) continue;
    for (const part of source.split(",")) {
      const host = extractHostFromUrlOrHost(part);
      if (host) {
        extracted.push(host);
      }
    }
  }
  return extracted.length > 0 ? parseAllowedHosts(extracted.join(","), []) : [];
}

/**
 * Strictly validates an external checkout URL against HTTPS, no embedded credentials,
 * permanent domain blocklist, and exact host allowlist membership.
 */
export function validateCheckoutUrl(
  raw: string | null | undefined,
  allowedHosts: readonly string[]
): CheckoutUrlValidationResult {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return {
      safeUrl: null,
      blocked: false,
      rejectedHost: null,
      reason: "empty",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return {
      safeUrl: null,
      blocked: true,
      rejectedHost: null,
      reason: "invalid_url",
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      safeUrl: null,
      blocked: true,
      rejectedHost: parsed.hostname || null,
      reason: "non_https",
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");

  if (parsed.username || parsed.password) {
    return {
      safeUrl: null,
      blocked: true,
      rejectedHost: host || null,
      reason: "credentials_not_allowed",
    };
  }

  if (isBlockedCheckoutHost(host)) {
    return {
      safeUrl: null,
      blocked: true,
      rejectedHost: host,
      reason: "blocked_host",
    };
  }

  const normalizedAllowed = new Set<string>();
  for (const entry of allowedHosts) {
    const cleaned = entry.trim().toLowerCase().replace(/\.+$/, "");
    if (!cleaned || cleaned.includes("*") || isBlockedCheckoutHost(cleaned)) {
      continue;
    }
    normalizedAllowed.add(cleaned);
  }

  if (!normalizedAllowed.has(host)) {
    return {
      safeUrl: null,
      blocked: true,
      rejectedHost: host || null,
      reason: "host_not_allowlisted",
    };
  }

  return {
    safeUrl: parsed.toString(),
    blocked: false,
    rejectedHost: null,
    reason: null,
  };
}

export function isApprovedTideHashCheckoutUrl(
  raw: string | null | undefined,
  allowedHosts: readonly string[] = getAllowedTideHashCheckoutHosts()
): boolean {
  return validateCheckoutUrl(raw, allowedHosts).safeUrl !== null;
}

export function isApprovedBtcPayCheckoutUrl(
  raw: string | null | undefined,
  allowedHosts: readonly string[] = getAllowedBtcPayCheckoutHosts()
): boolean {
  return validateCheckoutUrl(raw, allowedHosts).safeUrl !== null;
}

/**
 * Reads configured public ArcXBT treasury deposit addresses (BTC, XBT, USDC) from env.
 * Falls back for XBT to NEXT_PUBLIC_PRO_PAYMENT_XBT_ADDRESS when set to a non-placeholder address.
 */
export function getConfiguredDepositAddresses(
  env: Record<string, string | undefined> = process.env
): {
  BTC: string | null;
  XBT: string | null;
  USDC: string | null;
  USDC_NETWORK: string;
} {
  const btcRaw = env.NEXT_PUBLIC_DEPOSIT_BTC_ADDRESS?.trim() || null;
  const xbtRaw =
    env.NEXT_PUBLIC_DEPOSIT_XBT_ADDRESS?.trim() ||
    env.NEXT_PUBLIC_PRO_PAYMENT_XBT_ADDRESS?.trim() ||
    null;
  const usdcRaw = env.NEXT_PUBLIC_DEPOSIT_USDC_ADDRESS?.trim() || null;
  const usdcNetwork =
    env.NEXT_PUBLIC_DEPOSIT_USDC_NETWORK?.trim() || "Base / Ethereum / Solana";

  return {
    BTC: btcRaw && !isPlaceholderPaymentValue(btcRaw) ? btcRaw : null,
    XBT: xbtRaw && !isPlaceholderPaymentValue(xbtRaw) ? xbtRaw : null,
    USDC: usdcRaw && !isPlaceholderPaymentValue(usdcRaw) ? usdcRaw : null,
    USDC_NETWORK: usdcNetwork,
  };
}
