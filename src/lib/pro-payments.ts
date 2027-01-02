import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CHAIN_ID,
  DEFAULT_BTC_EXPLORER_API_BASE,
  DEFAULT_XBT_EXPLORER_API_BASE,
  isPlaceholderPaymentValue,
  resolvePassTierForSats,
  type ProPassOption,
  type SatPassPaymentAsset,
} from "./constants";
import { getServiceRoleSupabaseClient } from "./supabase-admin";
import type { ProSubscriptionInfo, ProSubscriptionRow } from "./types";

const TXID_REGEX = /^[a-fA-F0-9]{64}$/;

export class PaymentConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentConflictError";
  }
}

export function normalizeTxid(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim().toLowerCase();
  if (!TXID_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function normalizeSatPassPaymentAsset(raw: unknown): SatPassPaymentAsset | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  if (upper === "XBT" || upper === "BTC") {
    return upper;
  }
  return null;
}

export interface EsploraTxVout {
  scriptpubkey_address?: string | null;
  value?: number | null;
}

export interface EsploraTxPayload {
  txid?: string;
  vout?: EsploraTxVout[];
  status?: {
    confirmed?: boolean;
    block_height?: number;
    block_time?: number;
  };
}

/**
 * Sums all outputs (in sats) sent to `treasuryAddress` in an Esplora/Mempool tx payload.
 */
export function extractPaidSatsToAddress(
  txPayload: EsploraTxPayload | null | undefined,
  treasuryAddress: string
): number {
  if (!txPayload || !Array.isArray(txPayload.vout)) {
    return 0;
  }
  const target = treasuryAddress.trim();
  let totalSats = 0;
  for (const out of txPayload.vout) {
    if (!out || typeof out.scriptpubkey_address !== "string") continue;
    if (out.scriptpubkey_address.trim() !== target) continue;
    const val = typeof out.value === "number" ? out.value : Number(out.value);
    if (Number.isFinite(val) && val > 0) {
      totalSats += Math.round(val);
    }
  }
  return totalSats;
}

export function getConfiguredXbtTreasuryAddress(): string | null {
  const candidate =
    process.env.PRO_PAYMENT_XBT_ADDRESS ?? process.env.NEXT_PUBLIC_PRO_PAYMENT_XBT_ADDRESS ?? "";
  if (isPlaceholderPaymentValue(candidate)) {
    return null;
  }
  return candidate.trim();
}

export function getConfiguredBtcTreasuryAddress(): string | null {
  const candidate =
    process.env.PRO_PAYMENT_BTC_ADDRESS ??
    process.env.NEXT_PUBLIC_PRO_PAYMENT_BTC_ADDRESS ??
    process.env.NEXT_PUBLIC_DEPOSIT_BTC_ADDRESS ??
    "";
  if (isPlaceholderPaymentValue(candidate)) {
    return null;
  }
  const trimmed = candidate.trim();
  const xbt = getConfiguredXbtTreasuryAddress();
  if (xbt && trimmed.toLowerCase() === xbt.toLowerCase()) {
    return null;
  }
  return trimmed;
}

export function hasSharedTreasuryAddressConflict(): boolean {
  const xbt = getConfiguredXbtTreasuryAddress();
  const rawBtc =
    process.env.PRO_PAYMENT_BTC_ADDRESS ??
    process.env.NEXT_PUBLIC_PRO_PAYMENT_BTC_ADDRESS ??
    process.env.NEXT_PUBLIC_DEPOSIT_BTC_ADDRESS ??
    "";
  if (!xbt || isPlaceholderPaymentValue(rawBtc)) {
    return false;
  }
  return rawBtc.trim().toLowerCase() === xbt.toLowerCase();
}

export function getConfiguredTreasuryAddressForAsset(asset: SatPassPaymentAsset): string | null {
  return asset === "BTC"
    ? getConfiguredBtcTreasuryAddress()
    : getConfiguredXbtTreasuryAddress();
}

export function getXbtExplorerApiBase(): string {
  const raw = process.env.XBT_EXPLORER_API_BASE?.trim() || DEFAULT_XBT_EXPLORER_API_BASE;
  return raw.replace(/\/+$/, "");
}

export function getBtcExplorerApiBase(): string {
  const raw = process.env.BTC_EXPLORER_API_BASE?.trim() || DEFAULT_BTC_EXPLORER_API_BASE;
  return raw.replace(/\/+$/, "");
}

async function fetchEsploraTransaction(
  baseUrl: string,
  txid: string,
  chainLabel: string,
  fetchImpl: typeof fetch = fetch
): Promise<EsploraTxPayload | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetchImpl(`${baseUrl}/tx/${encodeURIComponent(txid)}`, {
      cache: "no-store",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`${chainLabel} explorer returned HTTP ${res.status}`);
    }
    return (await res.json()) as EsploraTxPayload;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchXbtTransaction(
  txid: string,
  fetchImpl: typeof fetch = fetch
): Promise<EsploraTxPayload | null> {
  return fetchEsploraTransaction(getXbtExplorerApiBase(), txid, "XBT", fetchImpl);
}

export async function fetchBtcTransaction(
  txid: string,
  fetchImpl: typeof fetch = fetch
): Promise<EsploraTxPayload | null> {
  return fetchEsploraTransaction(getBtcExplorerApiBase(), txid, "BTC", fetchImpl);
}

export async function fetchTransactionForAsset(
  asset: SatPassPaymentAsset,
  txid: string,
  fetchImpl: typeof fetch = fetch
): Promise<EsploraTxPayload | null> {
  return asset === "BTC"
    ? fetchBtcTransaction(txid, fetchImpl)
    : fetchXbtTransaction(txid, fetchImpl);
}

export interface GrantSubscriptionResult {
  subscription: ProSubscriptionInfo;
  alreadyClaimed: boolean;
}

/**
 * Idempotently inserts a Pro subscription into `public.pro_subscriptions` keyed by
 * unique `payment_txid`. If `xbtAddress` already has an active pass, extends from
 * its current `expires_at` so renewals stack cleanly.
 */
export async function grantOrExtendProSubscription(params: {
  xbtAddress: string;
  paymentTxid: string;
  paymentAsset?: SatPassPaymentAsset;
  paidSats?: number;
  pass: ProPassOption;
  clientArg?: SupabaseClient;
}): Promise<GrantSubscriptionResult> {
  const {
    xbtAddress,
    paymentTxid,
    paymentAsset = "XBT",
    paidSats,
    pass,
    clientArg,
  } = params;
  const client = clientArg ?? getServiceRoleSupabaseClient();

  // 1. Check idempotency by unique payment_txid
  const { data: existingByTx, error: txLookupErr } = await client
    .from("pro_subscriptions")
    .select(
      "id,tenant_id,chain_id,xbt_address,tier,expires_at,payment_txid,payment_asset,payment_amount_sats,is_active"
    )
    .eq("payment_txid", paymentTxid)
    .limit(1);

  if (txLookupErr) {
    throw new Error(`Failed to check payment_txid: ${txLookupErr.message}`);
  }

  const existingTxRow = ((existingByTx ?? []) as unknown as ProSubscriptionRow[])[0];
  if (existingTxRow) {
    if (existingTxRow.xbt_address !== xbtAddress) {
      throw new PaymentConflictError(
        "This transaction ID has already been claimed by another wallet address."
      );
    }
    if (existingTxRow.payment_asset && existingTxRow.payment_asset !== paymentAsset) {
      throw new PaymentConflictError(
        `This transaction ID was already claimed on the ${existingTxRow.payment_asset} rail.`
      );
    }
    return {
      alreadyClaimed: true,
      subscription: {
        xbt_address: existingTxRow.xbt_address,
        tier: existingTxRow.tier,
        expires_at: new Date(existingTxRow.expires_at).toISOString(),
        chain_id: existingTxRow.chain_id,
        payment_asset: existingTxRow.payment_asset ?? paymentAsset,
        payment_amount_sats: existingTxRow.payment_amount_sats ?? paidSats ?? null,
      },
    };
  }

  // 2. Check if wallet already has an active pass so we stack duration onto expires_at
  const { data: existingByWallet, error: walletLookupErr } = await client
    .from("pro_subscriptions")
    .select("id,tenant_id,chain_id,xbt_address,tier,expires_at,payment_txid,is_active")
    .eq("xbt_address", xbtAddress)
    .in("chain_id", [CHAIN_ID, "all"])
    .order("expires_at", { ascending: false })
    .limit(3);

  if (walletLookupErr) {
    throw new Error(`Failed to inspect existing wallet pass: ${walletLookupErr.message}`);
  }

  const nowMs = Date.now();
  let baseMs = nowMs;
  for (const row of (existingByWallet ?? []) as unknown as ProSubscriptionRow[]) {
    if (!row.is_active) continue;
    const expMs = new Date(row.expires_at).getTime();
    if (Number.isFinite(expMs) && expMs > baseMs) {
      baseMs = expMs;
    }
  }

  const expiresAtIso = new Date(baseMs + pass.duration_days * 86_400_000).toISOString();

  // 3. Insert new subscription entitlement
  const { data: inserted, error: insertErr } = await client
    .from("pro_subscriptions")
    .insert({
      chain_id: CHAIN_ID,
      xbt_address: xbtAddress,
      tier: pass.tier,
      expires_at: expiresAtIso,
      payment_txid: paymentTxid,
      payment_asset: paymentAsset,
      payment_amount_sats: paidSats ?? pass.price_sats,
      is_active: true,
    })
    .select(
      "id,tenant_id,chain_id,xbt_address,tier,expires_at,payment_txid,payment_asset,payment_amount_sats,is_active"
    )
    .limit(1);

  if (insertErr) {
    throw new Error(`Failed to activate Pro pass: ${insertErr.message}`);
  }

  const saved = ((inserted ?? []) as unknown as ProSubscriptionRow[])[0];
  return {
    alreadyClaimed: false,
    subscription: {
      xbt_address: saved?.xbt_address ?? xbtAddress,
      tier: saved?.tier ?? pass.tier,
      expires_at: saved ? new Date(saved.expires_at).toISOString() : expiresAtIso,
      chain_id: saved?.chain_id ?? CHAIN_ID,
      payment_asset: saved?.payment_asset ?? paymentAsset,
      payment_amount_sats: saved?.payment_amount_sats ?? paidSats ?? pass.price_sats,
    },
  };
}

export { resolvePassTierForSats };
