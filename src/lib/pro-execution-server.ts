import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  computeOrderEstimatedCostUsd,
  computeRemainingPrefundRoomUsd,
  getConfiguredDepositAddresses,
  MAX_ORDER_USD,
  MAX_PREPAID_BALANCE_USD,
  MAX_USER_DAILY_USD,
} from "./execution-wallet";
import { ARC_POOL_CONFIG } from "./pool-config";
import { normalizeXbtAddress, verifyProSubscription } from "./pro-queries";
import { getServiceRoleSupabaseClient } from "./supabase-admin";
import {
  buildMarketSnapshot,
  getTideHashPartnerClient,
  isTideHashPartnerConfigured,
  TideHashPartnerConfigError,
  TideHashPartnerError,
  TideHashValidationError,
} from "./tidehash-partner";
import type {
  PartnerCancelPreview,
  PartnerLedgerEntry,
  PartnerOrderSummary,
  ProDepositStatus,
  ProExecutionAccountSummary,
  ProExecutionDepositRecord,
  ProExecutionOverviewPayload,
  ProOrderInvoiceRecord,
  ProOrderInvoiceStatus,
  ProPaymentMode,
  WalletDepositAsset,
} from "./types";

const EXECUTION_TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const TXID_REGEX = /^[A-Za-z0-9:_-]{8,140}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Ephemeral in-memory signing secret fallback when PRO_EXECUTION_TOKEN_SECRET is unset.
let fallbackSessionSecret: Buffer | null = null;

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error(
      "SECURITY VIOLATION: pro-execution-server.ts must never be executed in a browser bundle."
    );
  }
}

function getTokenSigningKey(): Buffer {
  const envKey = process.env.PRO_EXECUTION_TOKEN_SECRET?.trim();
  if (envKey) {
    return crypto.createHash("sha256").update(`arc-exec:${envKey}`, "utf8").digest();
  }
  if (!fallbackSessionSecret) {
    fallbackSessionSecret = crypto.randomBytes(32);
  }
  return fallbackSessionSecret;
}

export class ExecutionAuthError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ExecutionAuthError";
    this.status = status;
    this.code = code;
  }
}

export class ExecutionSchemaNotReadyError extends Error {
  readonly status = 503;
  readonly code = "EXECUTION_SCHEMA_NOT_READY";

  constructor(
    message = "Execution tables are not migrated yet. Apply Supabase migration 011_pro_execution_wallet.sql."
  ) {
    super(message);
    this.name = "ExecutionSchemaNotReadyError";
  }
}

export function isSubLedgerSchemaMissingError(error: unknown): boolean {
  if (!error) return false;
  const msg =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message?: unknown }).message ?? "")
      : String(error);
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    (/(pro_partner_(accounts|deposits|ledger)|pro_order_invoices)/i.test(msg) &&
      /(does not exist|could not find the table|schema cache)/i.test(msg))
  );
}

/**
 * Hashes a user-chosen Execution Passphrase using salted scrypt.
 */
export function hashExecutionPassphrase(passphrase: string): string {
  assertServerOnly();
  const normalized = passphrase.trim();
  if (normalized.length < 6 || normalized.length > 128) {
    throw new TideHashValidationError("Execution passphrase must be between 6 and 128 characters.");
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(normalized, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

/**
 * Constant-time verification of a passphrase against a stored scrypt hash.
 */
export function verifyExecutionPassphrase(passphrase: string, storedHash: string): boolean {
  assertServerOnly();
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(passphrase.trim(), salt, 64);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Issues a short-lived HMAC-SHA256 Bearer session token bound to an XBT address.
 */
export function issueExecutionSessionToken(xbtAddress: string, ttlMs = EXECUTION_TOKEN_TTL_MS): {
  token: string;
  expiresAt: string;
} {
  assertServerOnly();
  const exp = Date.now() + ttlMs;
  const payload = Buffer.from(JSON.stringify({ sub: xbtAddress, exp }), "utf8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", getTokenSigningKey())
    .update(payload)
    .digest("base64url");
  return {
    token: `${payload}.${sig}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

/**
 * Verifies an HMAC-SHA256 Bearer token and returns the authenticated XBT address or null.
 */
export function verifyExecutionSessionToken(rawToken: string | null | undefined): string | null {
  assertServerOnly();
  if (!rawToken || typeof rawToken !== "string") return null;
  const cleaned = rawToken.replace(/^Bearer\s+/i, "").trim();
  const dotIdx = cleaned.indexOf(".");
  if (dotIdx <= 0 || dotIdx === cleaned.length - 1) return null;

  const payload = cleaned.slice(0, dotIdx);
  const providedSig = cleaned.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac("sha256", getTokenSigningKey())
    .update(payload)
    .digest("base64url");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sub?: unknown;
      exp?: unknown;
    };
    if (typeof parsed.sub !== "string" || typeof parsed.exp !== "number") return null;
    if (Date.now() > parsed.exp) return null;
    return parsed.sub;
  } catch {
    return null;
  }
}

function getAdminClientOrThrow(): SupabaseClient {
  assertServerOnly();
  const client = getServiceRoleSupabaseClient();
  if (!client) {
    throw new ExecutionAuthError(
      503,
      "SUPABASE_NOT_CONFIGURED",
      "Supabase service role is not configured on the server."
    );
  }
  return client;
}

export async function requireActiveProForExecution(rawAddress: string): Promise<string> {
  const normalized = normalizeXbtAddress(rawAddress);
  if (!normalized) {
    throw new ExecutionAuthError(400, "INVALID_ADDRESS", "Valid public XBT address is required.");
  }
  const sub = await verifyProSubscription(normalized);
  if (sub.status !== "active") {
    throw new ExecutionAuthError(
      403,
      sub.status === "expired" ? "SUBSCRIPTION_EXPIRED" : "SUBSCRIPTION_NOT_FOUND",
      "Active Pro sat pass is required for direct TideHash execution."
    );
  }
  return sub.subscription.xbt_address;
}

function toNumber(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function normalizeDepositRow(row: Record<string, unknown>): ProExecutionDepositRecord {
  const rawAsset = String(row.asset ?? "USDC").toUpperCase();
  const asset: WalletDepositAsset =
    rawAsset === "BTC" || rawAsset === "XBT" ? rawAsset : "USDC";
  return {
    id: String(row.id ?? ""),
    xbt_address: String(row.xbt_address ?? ""),
    asset,
    network: typeof row.network === "string" ? row.network : null,
    deposit_address: String(row.deposit_address ?? ""),
    quoted_usd: toNumber(row.quoted_usd, 0),
    expected_asset_amount: toNumber(row.expected_asset_amount, 0),
    spot_rate_usd: toNumber(row.spot_rate_usd, 1),
    txid: String(row.txid ?? ""),
    status: (typeof row.status === "string" ? row.status : "pending") as ProDepositStatus,
    review_note: typeof row.review_note === "string" ? row.review_note : null,
    reviewed_at: typeof row.reviewed_at === "string" ? row.reviewed_at : null,
    created_at: String(row.created_at ?? new Date().toISOString()),
  };
}

function normalizeInvoiceRow(row: Record<string, unknown>): ProOrderInvoiceRecord {
  const rawAsset = typeof row.asset === "string" ? row.asset.toUpperCase() : null;
  const asset: WalletDepositAsset | null =
    rawAsset === "BTC" || rawAsset === "XBT" || rawAsset === "USDC" ? rawAsset : null;
  const paymentMode: ProPaymentMode =
    row.payment_mode === "prepaid_balance" ? "prepaid_balance" : "pay_per_order";

  return {
    id: String(row.id ?? ""),
    xbt_address: String(row.xbt_address ?? ""),
    payment_mode: paymentMode,
    fill_mode: row.fill_mode === "one_click" ? "one_click" : "custom",
    price_usd_th_day: toNumber(row.price_usd_th_day, 0),
    speed_ths: toNumber(row.speed_ths, 0),
    duration_hours: Math.max(1, Math.round(toNumber(row.duration_hours, 24))),
    pool_url: String(row.pool_url ?? ARC_POOL_CONFIG.DATUM_STRATUM_URL),
    worker: String(row.worker ?? ""),
    total_usd: toNumber(row.total_usd, 0),
    asset,
    network: typeof row.network === "string" ? row.network : null,
    deposit_address: typeof row.deposit_address === "string" ? row.deposit_address : null,
    expected_asset_amount: toNullableNumber(row.expected_asset_amount),
    spot_rate_usd: toNullableNumber(row.spot_rate_usd),
    txid: typeof row.txid === "string" ? row.txid : null,
    status: (typeof row.status === "string"
      ? row.status
      : "awaiting_payment") as ProOrderInvoiceStatus,
    tidehash_order_id: typeof row.tidehash_order_id === "string" ? row.tidehash_order_id : null,
    refund_owed_usd: toNumber(row.refund_owed_usd, 0),
    review_note: typeof row.review_note === "string" ? row.review_note : null,
    reviewed_at: typeof row.reviewed_at === "string" ? row.reviewed_at : null,
    dispatched_at: typeof row.dispatched_at === "string" ? row.dispatched_at : null,
    created_at: String(row.created_at ?? new Date().toISOString()),
    updated_at: String(row.updated_at ?? new Date().toISOString()),
  };
}

function normalizeLedgerRow(row: Record<string, unknown>): PartnerLedgerEntry {
  return {
    id: String(row.id ?? ""),
    type: String(row.entry_type ?? "entry"),
    amount_usd: toNullableNumber(row.amount_usd),
    balance_after_usd: toNullableNumber(row.balance_after_usd),
    order_id: typeof row.order_id === "string" ? row.order_id : null,
    reference: typeof row.reference === "string" ? row.reference : null,
    created_at: typeof row.created_at === "string" ? row.created_at : null,
  };
}

/**
 * Checks whether an active Pro user has created an Execution Passphrase yet.
 */
export async function getProExecutionAccountStatus(rawAddress: string): Promise<{
  xbt_address: string;
  has_account: boolean;
  schema_ready: boolean;
  tidehash_configured: boolean;
  deposit_addresses: ReturnType<typeof getConfiguredDepositAddresses>;
}> {
  const xbtAddress = await requireActiveProForExecution(rawAddress);
  const supabase = getAdminClientOrThrow();

  const { data, error } = await supabase
    .from("pro_partner_accounts")
    .select("xbt_address")
    .eq("xbt_address", xbtAddress)
    .maybeSingle();

  if (error) {
    if (isSubLedgerSchemaMissingError(error)) {
      return {
        xbt_address: xbtAddress,
        has_account: false,
        schema_ready: false,
        tidehash_configured: isTideHashPartnerConfigured(),
        deposit_addresses: getConfiguredDepositAddresses(),
      };
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", error.message);
  }

  return {
    xbt_address: xbtAddress,
    has_account: Boolean(data),
    schema_ready: true,
    tidehash_configured: isTideHashPartnerConfigured(),
    deposit_addresses: getConfiguredDepositAddresses(),
  };
}

/**
 * Sets up a first-time Execution Passphrase or unlocks an existing account, returning a Bearer token.
 */
export async function setupOrUnlockProExecutionAccount(params: {
  xbtAddress: string;
  passphrase: string;
  mode: "setup" | "unlock";
}): Promise<{
  token: string;
  expires_at: string;
  xbt_address: string;
  created: boolean;
}> {
  const xbtAddress = await requireActiveProForExecution(params.xbtAddress);
  const passphrase = params.passphrase?.trim() ?? "";
  if (passphrase.length < 6) {
    throw new TideHashValidationError("Execution passphrase must be at least 6 characters.");
  }

  const supabase = getAdminClientOrThrow();
  const { data: existing, error: fetchErr } = await supabase
    .from("pro_partner_accounts")
    .select("xbt_address, passphrase_hash")
    .eq("xbt_address", xbtAddress)
    .maybeSingle();

  if (fetchErr) {
    if (isSubLedgerSchemaMissingError(fetchErr)) {
      throw new ExecutionSchemaNotReadyError();
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", fetchErr.message);
  }

  if (existing) {
    const valid = verifyExecutionPassphrase(passphrase, String(existing.passphrase_hash ?? ""));
    if (!valid) {
      throw new ExecutionAuthError(
        401,
        "INVALID_PASSPHRASE",
        "Incorrect execution passphrase for this XBT wallet."
      );
    }
    const session = issueExecutionSessionToken(xbtAddress);
    return {
      token: session.token,
      expires_at: session.expiresAt,
      xbt_address: xbtAddress,
      created: false,
    };
  }

  const passphraseHash = hashExecutionPassphrase(passphrase);
  const { error: insertErr } = await supabase.from("pro_partner_accounts").insert({
    xbt_address: xbtAddress,
    passphrase_hash: passphraseHash,
    balance_usd: 0,
    default_pool_url: ARC_POOL_CONFIG.DATUM_STRATUM_URL,
    default_worker: `${xbtAddress.slice(0, 12)}.rig1`,
  });

  if (insertErr) {
    if (isSubLedgerSchemaMissingError(insertErr)) {
      throw new ExecutionSchemaNotReadyError();
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", insertErr.message);
  }

  const session = issueExecutionSessionToken(xbtAddress);
  return {
    token: session.token,
    expires_at: session.expiresAt,
    xbt_address: xbtAddress,
    created: true,
  };
}

/**
 * Updates default Stratum pool URL and worker name for 1-click orders.
 */
export async function updateProExecutionDefaults(params: {
  xbtAddress: string;
  defaultPoolUrl: string;
  defaultWorker: string;
}): Promise<{ default_pool_url: string; default_worker: string }> {
  const supabase = getAdminClientOrThrow();
  const poolUrl = params.defaultPoolUrl.trim() || ARC_POOL_CONFIG.DATUM_STRATUM_URL;
  const worker = params.defaultWorker.trim().slice(0, 160);

  if (poolUrl.length > 240) {
    throw new TideHashValidationError("Pool Stratum URL is too long.");
  }

  const { error } = await supabase
    .from("pro_partner_accounts")
    .update({
      default_pool_url: poolUrl,
      default_worker: worker,
      updated_at: new Date().toISOString(),
    })
    .eq("xbt_address", params.xbtAddress);

  if (error) {
    if (isSubLedgerSchemaMissingError(error)) {
      throw new ExecutionSchemaNotReadyError();
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", error.message);
  }

  return { default_pool_url: poolUrl, default_worker: worker };
}

/**
 * Sums total USD across a user's invoices from the last 24 hours that count toward their $500 cap.
 */
async function computeUser24hCommittedUsd(
  supabase: SupabaseClient,
  xbtAddress: string
): Promise<number> {
  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("pro_order_invoices")
    .select("total_usd, status")
    .eq("xbt_address", xbtAddress)
    .gte("created_at", sinceIso)
    .in("status", ["awaiting_payment", "payment_submitted", "dispatched"]);

  if (error) {
    if (isSubLedgerSchemaMissingError(error)) {
      throw new ExecutionSchemaNotReadyError();
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", error.message);
  }

  const sum = (data ?? []).reduce((acc, row) => acc + toNumber(row.total_usd, 0), 0);
  return Number(sum.toFixed(2));
}

/**
 * Fetches an authenticated Pro user's dual-mode overview (Capped Prepaid Balance + Pay-Per-Order Invoices).
 */
export async function getProExecutionOverview(
  xbtAddress: string
): Promise<ProExecutionOverviewPayload> {
  const supabase = getAdminClientOrThrow();
  const warnings: string[] = [];

  const [acctRes, invoicesRes, depositsRes, ledgerRes] = await Promise.all([
    supabase
      .from("pro_partner_accounts")
      .select("xbt_address, balance_usd, default_pool_url, default_worker, updated_at")
      .eq("xbt_address", xbtAddress)
      .maybeSingle(),
    supabase
      .from("pro_order_invoices")
      .select("*")
      .eq("xbt_address", xbtAddress)
      .order("created_at", { ascending: false })
      .limit(40),
    supabase
      .from("pro_partner_deposits")
      .select("*")
      .eq("xbt_address", xbtAddress)
      .order("created_at", { ascending: false })
      .limit(25),
    supabase
      .from("pro_partner_ledger")
      .select("*")
      .eq("xbt_address", xbtAddress)
      .order("created_at", { ascending: false })
      .limit(30),
  ]);

  for (const res of [acctRes, invoicesRes, depositsRes, ledgerRes]) {
    if (res.error) {
      if (isSubLedgerSchemaMissingError(res.error)) {
        throw new ExecutionSchemaNotReadyError();
      }
      throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", res.error.message);
    }
  }

  if (!acctRes.data) {
    throw new ExecutionAuthError(
      404,
      "ACCOUNT_NOT_FOUND",
      "Execution account not initialized yet."
    );
  }

  const balanceUsd = Number(toNumber(acctRes.data.balance_usd, 0).toFixed(2));
  const invoices = (invoicesRes.data ?? []).map((r) =>
    normalizeInvoiceRow(r as Record<string, unknown>)
  );
  const deposits = (depositsRes.data ?? []).map((r) =>
    normalizeDepositRow(r as Record<string, unknown>)
  );
  const ledger = (ledgerRes.data ?? []).map((r) =>
    normalizeLedgerRow(r as Record<string, unknown>)
  );

  const pendingDeposits = deposits.filter((d) => d.status === "pending");
  const pendingDepositsUsd = Number(
    pendingDeposits.reduce((acc, d) => acc + d.quoted_usd, 0).toFixed(2)
  );
  const remainingPrefundRoomUsd = computeRemainingPrefundRoomUsd(balanceUsd, pendingDepositsUsd);

  const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
  const dailyUsedUsd = Number(
    invoices
      .filter(
        (inv) =>
          (inv.status === "awaiting_payment" ||
            inv.status === "payment_submitted" ||
            inv.status === "dispatched") &&
          new Date(inv.created_at).getTime() >= cutoffMs
      )
      .reduce((acc, inv) => acc + inv.total_usd, 0)
      .toFixed(2)
  );
  const dailyRemainingUsd = Math.max(0, Number((MAX_USER_DAILY_USD - dailyUsedUsd).toFixed(2)));

  const awaitingPaymentCount = invoices.filter((i) => i.status === "awaiting_payment").length;
  const pendingVerificationCount = invoices.filter((i) => i.status === "payment_submitted").length;
  const dispatchedInvoices = invoices.filter(
    (i) => i.status === "dispatched" && i.tidehash_order_id
  );
  const refundOwedUsd = Number(
    invoices
      .filter((i) => i.status === "cancelled" && i.refund_owed_usd > 0)
      .reduce((acc, i) => acc + i.refund_owed_usd, 0)
      .toFixed(2)
  );

  const configured = isTideHashPartnerConfigured();
  let market: ProExecutionOverviewPayload["market"] = null;
  let liveOrdersById = new Map<string, PartnerOrderSummary>();

  if (configured) {
    try {
      const client = getTideHashPartnerClient();
      const [pricingResult, ordersResult] = await Promise.allSettled([
        client.getPricing(),
        dispatchedInvoices.length > 0 ? client.listOrders() : Promise.resolve([]),
      ]);

      if (pricingResult.status === "fulfilled") {
        market = buildMarketSnapshot(null, null, pricingResult.value);
      } else {
        warnings.push("Unable to refresh live TideHash market pricing.");
      }

      if (ordersResult.status === "fulfilled") {
        liveOrdersById = new Map(ordersResult.value.map((o) => [o.id, o]));
      } else if (dispatchedInvoices.length > 0) {
        warnings.push("Live order status temporarily unavailable; showing cached dispatched orders.");
      }
    } catch (err) {
      if (!(err instanceof TideHashPartnerConfigError)) {
        warnings.push(err instanceof Error ? err.message : "TideHash telemetry warning.");
      }
    }
  }

  const orders: PartnerOrderSummary[] = invoices
    .filter((inv) => inv.tidehash_order_id !== null)
    .map((inv) => {
      const thId = inv.tidehash_order_id!;
      const live = liveOrdersById.get(thId);
      if (live) return live;
      return {
        id: thId,
        state: inv.status === "cancelled" || inv.status === "refunded" ? "cancelled" : "dispatched",
        price_usd_th_day: inv.price_usd_th_day,
        speed_ths: inv.speed_ths,
        current_ths: null,
        remaining_th_days: null,
        paid_th_days: null,
        total_cost_usd: inv.total_usd,
        eta_hours: inv.duration_hours,
        queue_position: null,
        status_reason:
          inv.status === "cancelled" && inv.refund_owed_usd > 0
            ? `Direct refund owed: $${inv.refund_owed_usd.toFixed(2)}`
            : null,
        created_at: inv.dispatched_at ?? inv.created_at,
        updated_at: inv.updated_at,
      };
    });

  const account: ProExecutionAccountSummary = {
    xbt_address: xbtAddress,
    balance_usd: balanceUsd,
    max_balance_usd: MAX_PREPAID_BALANCE_USD,
    remaining_prefund_room_usd: remainingPrefundRoomUsd,
    pending_deposits_usd: pendingDepositsUsd,
    pending_deposits_count: pendingDeposits.length,
    daily_cap_usd: MAX_USER_DAILY_USD,
    daily_used_usd: dailyUsedUsd,
    daily_remaining_usd: dailyRemainingUsd,
    awaiting_payment_count: awaitingPaymentCount,
    pending_verification_count: pendingVerificationCount,
    dispatched_count: dispatchedInvoices.length,
    refund_owed_usd: refundOwedUsd,
    default_pool_url: String(acctRes.data.default_pool_url ?? ARC_POOL_CONFIG.DATUM_STRATUM_URL),
    default_worker: String(acctRes.data.default_worker ?? ""),
    updated_at: String(acctRes.data.updated_at ?? new Date().toISOString()),
  };

  return {
    configured,
    schema_ready: true,
    fetched_at: new Date().toISOString(),
    account,
    invoices,
    orders,
    deposits,
    ledger,
    market,
    deposit_addresses: getConfiguredDepositAddresses(),
    warnings,
  };
}

/**
 * Submits a BTC / XBT / USDC pre-fund deposit toward the user's capped ($500 max) prepaid balance.
 * Strictly blocks any deposit that would push (current balance + pending deposits + new deposit) over $500.
 */
export async function submitProPrepaidDeposit(params: {
  xbtAddress: string;
  asset: WalletDepositAsset;
  quotedUsd: number;
  expectedAssetAmount: number;
  spotRateUsd: number;
  txid: string;
}): Promise<ProExecutionDepositRecord> {
  const supabase = getAdminClientOrThrow();

  if (!["BTC", "XBT", "USDC"].includes(params.asset)) {
    throw new TideHashValidationError("Deposit asset must be BTC, XBT, or USDC.");
  }
  const txid = params.txid.trim();
  if (!TXID_REGEX.test(txid)) {
    throw new TideHashValidationError("Enter a valid transaction ID (TXID / hash).");
  }
  if (!Number.isFinite(params.quotedUsd) || params.quotedUsd <= 0) {
    throw new TideHashValidationError("Deposit amount (USD) must be positive.");
  }
  if (params.quotedUsd > MAX_PREPAID_BALANCE_USD) {
    throw new ExecutionAuthError(
      400,
      "PREPAID_CAP_EXCEEDED",
      `Single pre-fund deposit cannot exceed the $${MAX_PREPAID_BALANCE_USD} maximum prepaid balance.`
    );
  }
  if (!Number.isFinite(params.expectedAssetAmount) || params.expectedAssetAmount <= 0) {
    throw new TideHashValidationError("Converted asset amount must be positive.");
  }

  const configuredAddresses = getConfiguredDepositAddresses();
  const depositAddress = configuredAddresses[params.asset];
  if (!depositAddress) {
    throw new ExecutionAuthError(
      503,
      "DEPOSIT_ADDRESS_NOT_CONFIGURED",
      `ArcXBT ${params.asset} receiving address is not configured yet.`
    );
  }

  const [acctRes, pendingRes] = await Promise.all([
    supabase
      .from("pro_partner_accounts")
      .select("balance_usd")
      .eq("xbt_address", params.xbtAddress)
      .maybeSingle(),
    supabase
      .from("pro_partner_deposits")
      .select("quoted_usd")
      .eq("xbt_address", params.xbtAddress)
      .eq("status", "pending"),
  ]);

  if (acctRes.error) {
    if (isSubLedgerSchemaMissingError(acctRes.error)) {
      throw new ExecutionSchemaNotReadyError();
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", acctRes.error.message);
  }
  if (!acctRes.data) {
    throw new ExecutionAuthError(404, "ACCOUNT_NOT_FOUND", "Execution wallet not initialized.");
  }
  if (pendingRes.error) {
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", pendingRes.error.message);
  }

  const currentBal = toNumber(acctRes.data.balance_usd, 0);
  const pendingUsd = (pendingRes.data ?? []).reduce((acc, r) => acc + toNumber(r.quoted_usd, 0), 0);
  const remainingRoom = computeRemainingPrefundRoomUsd(currentBal, pendingUsd);

  if (params.quotedUsd > remainingRoom) {
    throw new ExecutionAuthError(
      400,
      "PREPAID_CAP_EXCEEDED",
      `Prepaid balance is strictly capped at $${MAX_PREPAID_BALANCE_USD}. You can add up to $${remainingRoom.toFixed(2)} right now.`
    );
  }

  const network =
    params.asset === "USDC"
      ? configuredAddresses.USDC_NETWORK
      : params.asset === "XBT"
        ? "Bitcoin XBT (Blake2b)"
        : "Bitcoin (BTC)";

  const { data: inserted, error: insertErr } = await supabase
    .from("pro_partner_deposits")
    .insert({
      xbt_address: params.xbtAddress,
      asset: params.asset,
      network,
      deposit_address: depositAddress,
      quoted_usd: Number(params.quotedUsd.toFixed(2)),
      expected_asset_amount: Number(params.expectedAssetAmount.toFixed(8)),
      spot_rate_usd: Number((params.spotRateUsd || 1).toFixed(4)),
      txid,
      status: "pending",
    })
    .select("*")
    .single();

  if (insertErr) {
    if (insertErr.code === "23505") {
      throw new ExecutionAuthError(
        409,
        "TXID_ALREADY_SUBMITTED",
        "This transaction ID has already been submitted."
      );
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", insertErr.message);
  }

  return normalizeDepositRow(inserted as Record<string, unknown>);
}

/**
 * Dual-mode order submission for Pro users:
 * - payment_mode = 'pay_per_order': locks an exact invoice (<= $500) without calling TideHash until paid.
 * - payment_mode = 'prepaid_balance': atomically debits user's capped prepaid balance (<= $500) and dispatches immediately to TideHash (rolling back balance on error).
 */
export async function placeOrInvoiceProOrder(params: {
  xbtAddress: string;
  paymentMode: ProPaymentMode;
  priceUsdThDay: number;
  speedThs: number;
  durationHours: number;
  poolUrl?: string;
  worker?: string;
  fillMode: "one_click" | "custom";
  idempotencyKey?: string;
}): Promise<{
  invoice: ProOrderInvoiceRecord;
  dispatched_order?: PartnerOrderSummary;
  balance_usd: number;
  daily_remaining_usd: number;
}> {
  const supabase = getAdminClientOrThrow();

  if (!Number.isFinite(params.priceUsdThDay) || params.priceUsdThDay <= 0) {
    throw new TideHashValidationError("Bid price ($/TH/d) must be a positive number.");
  }
  if (!Number.isFinite(params.speedThs) || params.speedThs <= 0) {
    throw new TideHashValidationError("Hashrate speed (TH/s) must be a positive number.");
  }
  const durationHours =
    Number.isFinite(params.durationHours) && params.durationHours >= 1
      ? Math.min(720, Math.round(params.durationHours))
      : 24;

  const totalUsd = computeOrderEstimatedCostUsd(
    params.priceUsdThDay,
    params.speedThs,
    durationHours
  );
  if (totalUsd === null || totalUsd <= 0) {
    throw new TideHashValidationError("Unable to compute positive order total.");
  }
  if (totalUsd > MAX_ORDER_USD) {
    throw new ExecutionAuthError(
      400,
      "ORDER_CAP_EXCEEDED",
      `Single order total ($${totalUsd.toFixed(2)}) exceeds the $${MAX_ORDER_USD} maximum per order.`
    );
  }

  const { data: acct, error: acctErr } = await supabase
    .from("pro_partner_accounts")
    .select("xbt_address, balance_usd, default_pool_url, default_worker")
    .eq("xbt_address", params.xbtAddress)
    .maybeSingle();

  if (acctErr) {
    if (isSubLedgerSchemaMissingError(acctErr)) {
      throw new ExecutionSchemaNotReadyError();
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", acctErr.message);
  }
  if (!acct) {
    throw new ExecutionAuthError(404, "ACCOUNT_NOT_FOUND", "Execution account not initialized.");
  }

  const currentBalance = Number(toNumber(acct.balance_usd, 0).toFixed(2));
  const used24h = await computeUser24hCommittedUsd(supabase, params.xbtAddress);
  const remainingBefore = Math.max(0, Number((MAX_USER_DAILY_USD - used24h).toFixed(2)));
  if (totalUsd > remainingBefore) {
    throw new ExecutionAuthError(
      403,
      "USER_DAILY_CAP_EXCEEDED",
      `Order total ($${totalUsd.toFixed(2)}) exceeds your remaining 24h cap ($${remainingBefore.toFixed(2)} of $${MAX_USER_DAILY_USD}).`
    );
  }

  const poolUrl =
    params.poolUrl?.trim() || String(acct.default_pool_url ?? ARC_POOL_CONFIG.DATUM_STRATUM_URL);
  const worker = (params.worker?.trim() ?? String(acct.default_worker ?? "")).slice(0, 160);
  const dispatchIdempotencyKey =
    params.idempotencyKey?.trim().slice(0, 120) || `inv_${crypto.randomUUID()}`;

  // PATH A: Pay-Per-Order Invoice (no balance debit, no TideHash call yet)
  if (params.paymentMode === "pay_per_order") {
    const { data: inserted, error: insertErr } = await supabase
      .from("pro_order_invoices")
      .insert({
        xbt_address: params.xbtAddress,
        payment_mode: "pay_per_order",
        fill_mode: params.fillMode,
        price_usd_th_day: Number(params.priceUsdThDay.toFixed(4)),
        speed_ths: Number(params.speedThs.toFixed(4)),
        duration_hours: durationHours,
        pool_url: poolUrl,
        worker,
        total_usd: totalUsd,
        status: "awaiting_payment",
        dispatch_idempotency_key: dispatchIdempotencyKey,
      })
      .select("*")
      .single();

    if (insertErr) {
      if (isSubLedgerSchemaMissingError(insertErr)) {
        throw new ExecutionSchemaNotReadyError();
      }
      throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", insertErr.message);
    }

    return {
      invoice: normalizeInvoiceRow(inserted as Record<string, unknown>),
      balance_usd: currentBalance,
      daily_remaining_usd: Math.max(0, Number((remainingBefore - totalUsd).toFixed(2))),
    };
  }

  // PATH B: Instant Execution from Capped Prepaid Balance ($500 max)
  if (currentBalance < totalUsd) {
    throw new ExecutionAuthError(
      402,
      "INSUFFICIENT_BALANCE",
      `Prepaid balance ($${currentBalance.toFixed(2)}) is below the $${totalUsd.toFixed(2)} order total. Pre-fund your wallet or switch to Pay-Per-Order.`
    );
  }

  const client = getTideHashPartnerClient();
  const nextBalance = Number((currentBalance - totalUsd).toFixed(2));
  const nowIso = new Date().toISOString();

  // Optimistic atomic debit: only succeeds if balance_usd still equals currentBalance
  const { data: debited, error: debitErr } = await supabase
    .from("pro_partner_accounts")
    .update({ balance_usd: nextBalance, updated_at: nowIso })
    .eq("xbt_address", params.xbtAddress)
    .eq("balance_usd", currentBalance)
    .select("balance_usd")
    .maybeSingle();

  if (debitErr) {
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", debitErr.message);
  }
  if (!debited) {
    throw new ExecutionAuthError(
      409,
      "BALANCE_CONFLICT",
      "Your prepaid balance changed concurrently. Refresh and retry."
    );
  }

  let dispatchedOrder: PartnerOrderSummary;
  try {
    dispatchedOrder = await client.createOrder(
      {
        price_usd_th_day: Number(params.priceUsdThDay.toFixed(4)),
        speed_ths: Number(params.speedThs.toFixed(4)),
        duration_hours: durationHours,
        pool_url: poolUrl,
        ...(worker ? { worker } : {}),
      },
      { idempotencyKey: dispatchIdempotencyKey }
    );
  } catch (err) {
    // Automatic rollback on TideHash error so user never loses prepaid credit
    await supabase
      .from("pro_partner_accounts")
      .update({ balance_usd: currentBalance, updated_at: new Date().toISOString() })
      .eq("xbt_address", params.xbtAddress)
      .eq("balance_usd", nextBalance);

    if (err instanceof TideHashPartnerError || err instanceof TideHashPartnerConfigError) {
      throw err;
    }
    throw new ExecutionAuthError(
      502,
      "TIDEHASH_DISPATCH_FAILED",
      err instanceof Error ? err.message : "Failed to dispatch instant order to TideHash."
    );
  }

  const [invRes] = await Promise.all([
    supabase
      .from("pro_order_invoices")
      .insert({
        xbt_address: params.xbtAddress,
        payment_mode: "prepaid_balance",
        fill_mode: params.fillMode,
        price_usd_th_day: Number(params.priceUsdThDay.toFixed(4)),
        speed_ths: Number(params.speedThs.toFixed(4)),
        duration_hours: durationHours,
        pool_url: poolUrl,
        worker,
        total_usd: totalUsd,
        status: "dispatched",
        tidehash_order_id: dispatchedOrder.id,
        dispatch_idempotency_key: dispatchIdempotencyKey,
        dispatched_at: nowIso,
      })
      .select("*")
      .single(),
    supabase.from("pro_partner_ledger").insert({
      xbt_address: params.xbtAddress,
      entry_type: "order_debit",
      amount_usd: -totalUsd,
      balance_after_usd: nextBalance,
      order_id: dispatchedOrder.id,
      reference: `${params.fillMode} · ${params.speedThs} TH/s @ $${params.priceUsdThDay.toFixed(2)}`,
    }),
  ]);

  if (invRes.error) {
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", invRes.error.message);
  }

  return {
    invoice: normalizeInvoiceRow(invRes.data as Record<string, unknown>),
    dispatched_order: dispatchedOrder,
    balance_usd: nextBalance,
    daily_remaining_usd: Math.max(0, Number((remainingBefore - totalUsd).toFixed(2))),
  };
}

/**
 * Attaches a BTC, XBT, or USDC payment TXID to a specific unpaid pay-per-order invoice.
 */
export async function submitProOrderInvoicePayment(params: {
  xbtAddress: string;
  invoiceId: string;
  asset: WalletDepositAsset;
  expectedAssetAmount: number;
  spotRateUsd: number;
  txid: string;
}): Promise<ProOrderInvoiceRecord> {
  const supabase = getAdminClientOrThrow();

  if (!UUID_REGEX.test(params.invoiceId)) {
    throw new TideHashValidationError("Invalid order invoice ID.");
  }
  if (!["BTC", "XBT", "USDC"].includes(params.asset)) {
    throw new TideHashValidationError("Payment asset must be BTC, XBT, or USDC.");
  }
  const txid = params.txid.trim();
  if (!TXID_REGEX.test(txid)) {
    throw new TideHashValidationError("Enter a valid transaction ID (TXID / hash).");
  }
  if (!Number.isFinite(params.expectedAssetAmount) || params.expectedAssetAmount <= 0) {
    throw new TideHashValidationError("Converted asset amount must be positive.");
  }

  const configuredAddresses = getConfiguredDepositAddresses();
  const depositAddress = configuredAddresses[params.asset];
  if (!depositAddress) {
    throw new ExecutionAuthError(
      503,
      "DEPOSIT_ADDRESS_NOT_CONFIGURED",
      `ArcXBT ${params.asset} receiving address is not configured yet.`
    );
  }

  const { data: existing, error: fetchErr } = await supabase
    .from("pro_order_invoices")
    .select("*")
    .eq("id", params.invoiceId)
    .eq("xbt_address", params.xbtAddress)
    .maybeSingle();

  if (fetchErr) {
    if (isSubLedgerSchemaMissingError(fetchErr)) {
      throw new ExecutionSchemaNotReadyError();
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", fetchErr.message);
  }
  if (!existing) {
    throw new ExecutionAuthError(
      404,
      "INVOICE_NOT_FOUND",
      "Order invoice not found for your wallet."
    );
  }
  if (existing.status !== "awaiting_payment") {
    throw new ExecutionAuthError(
      409,
      "INVOICE_NOT_PAYABLE",
      `Invoice is already in state '${existing.status}'.`
    );
  }

  const network =
    params.asset === "USDC"
      ? configuredAddresses.USDC_NETWORK
      : params.asset === "XBT"
        ? "Bitcoin XBT (Blake2b)"
        : "Bitcoin (BTC)";

  const { data: updated, error: updateErr } = await supabase
    .from("pro_order_invoices")
    .update({
      asset: params.asset,
      network,
      deposit_address: depositAddress,
      expected_asset_amount: Number(params.expectedAssetAmount.toFixed(8)),
      spot_rate_usd: Number((params.spotRateUsd || 1).toFixed(4)),
      txid,
      status: "payment_submitted",
      updated_at: new Date().toISOString(),
    })
    .eq("id", params.invoiceId)
    .eq("xbt_address", params.xbtAddress)
    .eq("status", "awaiting_payment")
    .select("*")
    .single();

  if (updateErr) {
    if (updateErr.code === "23505") {
      throw new ExecutionAuthError(
        409,
        "TXID_ALREADY_SUBMITTED",
        "This transaction ID has already been attached to an order invoice."
      );
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", updateErr.message);
  }

  return normalizeInvoiceRow(updated as Record<string, unknown>);
}

/**
 * Cancels either an unpaid invoice locally OR a dispatched TideHash order (dry_run=1 preview or live cancel).
 * - If paid via prepaid_balance: credits refund back into prepaid balance (up to $500 max; any remainder goes to refund_owed_usd).
 * - If paid via pay_per_order: records refund_owed_usd for direct on-chain refund (zero stored balance).
 */
export async function cancelProExecutionOrder(params: {
  xbtAddress: string;
  orderOrInvoiceId: string;
  dryRun: boolean;
  reason?: string;
  idempotencyKey?: string;
}): Promise<
  PartnerCancelPreview & {
    refund_owed_usd?: number;
    credited_to_balance_usd?: number;
    invoice_cancelled?: boolean;
  }
> {
  const supabase = getAdminClientOrThrow();

  const isUuid = UUID_REGEX.test(params.orderOrInvoiceId);
  const query = supabase
    .from("pro_order_invoices")
    .select("*")
    .eq("xbt_address", params.xbtAddress);

  const { data: owned, error: ownErr } = await (isUuid
    ? query.eq("id", params.orderOrInvoiceId).maybeSingle()
    : query.eq("tidehash_order_id", params.orderOrInvoiceId).maybeSingle());

  if (ownErr) {
    if (isSubLedgerSchemaMissingError(ownErr)) {
      throw new ExecutionSchemaNotReadyError();
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", ownErr.message);
  }

  if (!owned) {
    throw new ExecutionAuthError(
      404,
      "ORDER_NOT_FOUND",
      "Order or invoice not found for your wallet."
    );
  }

  const inv = normalizeInvoiceRow(owned as Record<string, unknown>);

  if (inv.status === "awaiting_payment" && !inv.tidehash_order_id) {
    if (params.dryRun) {
      return {
        order_id: inv.id,
        dry_run: true,
        refundable_usd: 0,
        delivered_th_days: 0,
        remaining_th_days: 0,
        fee_usd: 0,
        state: "cancelled",
        cancelled_at: null,
        invoice_cancelled: false,
      };
    }
    await supabase
      .from("pro_order_invoices")
      .update({
        status: "cancelled",
        review_note: params.reason?.trim() || "Cancelled by user prior to payment",
        updated_at: new Date().toISOString(),
      })
      .eq("id", inv.id)
      .eq("xbt_address", params.xbtAddress);

    return {
      order_id: inv.id,
      dry_run: false,
      refundable_usd: 0,
      delivered_th_days: 0,
      remaining_th_days: 0,
      fee_usd: 0,
      state: "cancelled",
      cancelled_at: new Date().toISOString(),
      invoice_cancelled: true,
    };
  }

  if (!inv.tidehash_order_id) {
    throw new ExecutionAuthError(
      409,
      "ORDER_NOT_CANCELLABLE",
      `Invoice in status '${inv.status}' cannot be cancelled directly.`
    );
  }

  const client = getTideHashPartnerClient();
  const result = await client.cancelOrder(inv.tidehash_order_id, {
    dryRun: params.dryRun,
    reason: params.reason ?? "user_cancelled",
    idempotencyKey: params.idempotencyKey,
  });

  if (!params.dryRun) {
    const refundUsd =
      result.refundable_usd !== null && result.refundable_usd > 0
        ? Number(result.refundable_usd.toFixed(2))
        : 0;

    let creditedToBalance = 0;
    let directRefundOwed = refundUsd;

    if (inv.payment_mode === "prepaid_balance" && refundUsd > 0) {
      const { data: acct } = await supabase
        .from("pro_partner_accounts")
        .select("balance_usd")
        .eq("xbt_address", params.xbtAddress)
        .maybeSingle();

      const curBal = toNumber(acct?.balance_usd, 0);
      const room = Math.max(0, Number((MAX_PREPAID_BALANCE_USD - curBal).toFixed(2)));
      creditedToBalance = Number(Math.min(refundUsd, room).toFixed(2));
      directRefundOwed = Number(Math.max(0, refundUsd - creditedToBalance).toFixed(2));

      if (creditedToBalance > 0) {
        const nextBal = Number((curBal + creditedToBalance).toFixed(2));
        await Promise.all([
          supabase
            .from("pro_partner_accounts")
            .update({ balance_usd: nextBal, updated_at: new Date().toISOString() })
            .eq("xbt_address", params.xbtAddress),
          supabase.from("pro_partner_ledger").insert({
            xbt_address: params.xbtAddress,
            entry_type: "cancel_refund",
            amount_usd: creditedToBalance,
            balance_after_usd: nextBal,
            order_id: inv.tidehash_order_id,
            reference: `Order #${inv.tidehash_order_id} cancel refund`,
          }),
        ]);
      }
    }

    await supabase
      .from("pro_order_invoices")
      .update({
        status: directRefundOwed === 0 && creditedToBalance > 0 ? "refunded" : "cancelled",
        refund_owed_usd: directRefundOwed,
        updated_at: new Date().toISOString(),
      })
      .eq("id", inv.id)
      .eq("xbt_address", params.xbtAddress);

    return {
      ...result,
      refund_owed_usd: directRefundOwed,
      credited_to_balance_usd: creditedToBalance,
    };
  }

  return result;
}

/**
 * Operator Admin: lists Pro pay-per-order invoices AND prepaid top-up deposits.
 */
export async function listAdminOrderInvoices(
  statusFilter: ProOrderInvoiceStatus | "all" = "all"
): Promise<{ schema_ready: boolean; invoices: ProOrderInvoiceRecord[] }> {
  const supabase = getAdminClientOrThrow();
  let query = supabase
    .from("pro_order_invoices")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(60);

  if (statusFilter !== "all") {
    query = query.eq("status", statusFilter);
  }

  const { data, error } = await query;
  if (error) {
    if (isSubLedgerSchemaMissingError(error)) {
      return { schema_ready: false, invoices: [] };
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", error.message);
  }

  return {
    schema_ready: true,
    invoices: (data ?? []).map((r) => normalizeInvoiceRow(r as Record<string, unknown>)),
  };
}

export async function listAdminPrepaidDeposits(
  statusFilter: ProDepositStatus | "all" = "all"
): Promise<{ schema_ready: boolean; deposits: ProExecutionDepositRecord[] }> {
  const supabase = getAdminClientOrThrow();
  let query = supabase
    .from("pro_partner_deposits")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(60);

  if (statusFilter !== "all") {
    query = query.eq("status", statusFilter);
  }

  const { data, error } = await query;
  if (error) {
    if (isSubLedgerSchemaMissingError(error)) {
      return { schema_ready: false, deposits: [] };
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", error.message);
  }

  return {
    schema_ready: true,
    deposits: (data ?? []).map((r) => normalizeDepositRow(r as Record<string, unknown>)),
  };
}

/**
 * Operator Admin: verifies & credits a Pro prepaid deposit (enforcing $500 max balance) OR rejects it.
 */
export async function reviewAdminPrepaidDeposit(params: {
  depositId: string;
  decision: "credit" | "reject";
  note?: string;
}): Promise<{ deposit: ProExecutionDepositRecord; new_balance_usd?: number }> {
  const supabase = getAdminClientOrThrow();

  if (!UUID_REGEX.test(params.depositId)) {
    throw new TideHashValidationError("Invalid deposit ID.");
  }

  const { data: row, error: fetchErr } = await supabase
    .from("pro_partner_deposits")
    .select("*")
    .eq("id", params.depositId)
    .maybeSingle();

  if (fetchErr) {
    if (isSubLedgerSchemaMissingError(fetchErr)) {
      throw new ExecutionSchemaNotReadyError();
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", fetchErr.message);
  }
  if (!row) {
    throw new ExecutionAuthError(404, "DEPOSIT_NOT_FOUND", "Deposit record not found.");
  }

  const dep = normalizeDepositRow(row as Record<string, unknown>);
  if (dep.status !== "pending") {
    throw new ExecutionAuthError(
      409,
      "DEPOSIT_ALREADY_REVIEWED",
      `Deposit has already been ${dep.status}.`
    );
  }

  const nowIso = new Date().toISOString();

  if (params.decision === "reject") {
    const { data: updated, error: rejErr } = await supabase
      .from("pro_partner_deposits")
      .update({
        status: "rejected",
        review_note: params.note?.trim() || "Rejected by operator",
        reviewed_at: nowIso,
      })
      .eq("id", dep.id)
      .eq("status", "pending")
      .select("*")
      .single();

    if (rejErr) {
      throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", rejErr.message);
    }
    return { deposit: normalizeDepositRow(updated as Record<string, unknown>) };
  }

  // Credit decision: enforce strict $500 max balance ceiling
  const { data: acct, error: acctErr } = await supabase
    .from("pro_partner_accounts")
    .select("balance_usd")
    .eq("xbt_address", dep.xbt_address)
    .single();

  if (acctErr || !acct) {
    throw new ExecutionAuthError(404, "ACCOUNT_NOT_FOUND", "Pro wallet account not found.");
  }

  const currentBal = Number(toNumber(acct.balance_usd, 0).toFixed(2));
  const nextBal = Number((currentBal + dep.quoted_usd).toFixed(2));
  if (nextBal > MAX_PREPAID_BALANCE_USD) {
    throw new ExecutionAuthError(
      400,
      "PREPAID_CAP_EXCEEDED",
      `Crediting $${dep.quoted_usd.toFixed(2)} would raise this wallet to $${nextBal.toFixed(2)}, exceeding the $${MAX_PREPAID_BALANCE_USD} hard cap.`
    );
  }

  const { data: updatedDep, error: updDepErr } = await supabase
    .from("pro_partner_deposits")
    .update({
      status: "credited",
      review_note: params.note?.trim() || `Verified & credited ${dep.asset} deposit`,
      reviewed_at: nowIso,
    })
    .eq("id", dep.id)
    .eq("status", "pending")
    .select("*")
    .maybeSingle();

  if (updDepErr) {
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", updDepErr.message);
  }
  if (!updatedDep) {
    throw new ExecutionAuthError(409, "DEPOSIT_ALREADY_REVIEWED", "Deposit was already reviewed.");
  }

  const [acctUpd, ledgerIns] = await Promise.all([
    supabase
      .from("pro_partner_accounts")
      .update({ balance_usd: nextBal, updated_at: nowIso })
      .eq("xbt_address", dep.xbt_address),
    supabase.from("pro_partner_ledger").insert({
      xbt_address: dep.xbt_address,
      entry_type: "deposit_credit",
      amount_usd: dep.quoted_usd,
      balance_after_usd: nextBal,
      order_id: null,
      reference: `${dep.asset} ${dep.txid.slice(0, 14)}…`,
    }),
  ]);

  if (acctUpd.error || ledgerIns.error) {
    throw new ExecutionAuthError(
      500,
      "EXECUTION_DB_ERROR",
      acctUpd.error?.message ?? ledgerIns.error?.message ?? "Failed to credit wallet."
    );
  }

  return {
    deposit: normalizeDepositRow(updatedDep as Record<string, unknown>),
    new_balance_usd: nextBal,
  };
}

/**
 * Operator Admin: verifies pay-per-order payment & atomically dispatches to TideHash,
 * rejects an invalid invoice, or marks a cancelled order's direct refund sent.
 */
export async function reviewAdminOrderInvoice(params: {
  invoiceId: string;
  decision: "verify_and_dispatch" | "reject" | "mark_refunded";
  note?: string;
}): Promise<{
  invoice: ProOrderInvoiceRecord;
  dispatched_order?: PartnerOrderSummary;
}> {
  const supabase = getAdminClientOrThrow();

  if (!UUID_REGEX.test(params.invoiceId)) {
    throw new TideHashValidationError("Invalid order invoice ID.");
  }

  const { data: row, error: fetchErr } = await supabase
    .from("pro_order_invoices")
    .select("*")
    .eq("id", params.invoiceId)
    .maybeSingle();

  if (fetchErr) {
    if (isSubLedgerSchemaMissingError(fetchErr)) {
      throw new ExecutionSchemaNotReadyError();
    }
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", fetchErr.message);
  }
  if (!row) {
    throw new ExecutionAuthError(404, "INVOICE_NOT_FOUND", "Order invoice not found.");
  }

  const inv = normalizeInvoiceRow(row as Record<string, unknown>);
  const nowIso = new Date().toISOString();

  if (params.decision === "reject") {
    if (inv.status !== "payment_submitted" && inv.status !== "awaiting_payment") {
      throw new ExecutionAuthError(
        409,
        "INVOICE_ALREADY_FINAL",
        `Cannot reject invoice in status '${inv.status}'.`
      );
    }
    const { data: updated, error: rejErr } = await supabase
      .from("pro_order_invoices")
      .update({
        status: "rejected",
        review_note: params.note?.trim() || "Payment not confirmed / rejected by operator",
        reviewed_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", inv.id)
      .select("*")
      .single();

    if (rejErr) {
      throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", rejErr.message);
    }
    return { invoice: normalizeInvoiceRow(updated as Record<string, unknown>) };
  }

  if (params.decision === "mark_refunded") {
    if (inv.status !== "cancelled" || inv.refund_owed_usd <= 0) {
      throw new ExecutionAuthError(
        409,
        "NO_REFUND_OWED",
        "Only cancelled orders with a positive refund owed can be marked refunded."
      );
    }
    const { data: updated, error: refErr } = await supabase
      .from("pro_order_invoices")
      .update({
        status: "refunded",
        review_note:
          params.note?.trim() || `Refunded $${inv.refund_owed_usd.toFixed(2)} to user XBT address`,
        reviewed_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", inv.id)
      .select("*")
      .single();

    if (refErr) {
      throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", refErr.message);
    }
    return { invoice: normalizeInvoiceRow(updated as Record<string, unknown>) };
  }

  // decision === "verify_and_dispatch"
  if (inv.status !== "payment_submitted") {
    throw new ExecutionAuthError(
      409,
      "INVOICE_NOT_READY_FOR_DISPATCH",
      `Invoice must be in 'payment_submitted' status before dispatching (currently '${inv.status}').`
    );
  }
  if (inv.total_usd > MAX_ORDER_USD) {
    throw new ExecutionAuthError(
      400,
      "ORDER_CAP_EXCEEDED",
      `Invoice total exceeds the $${MAX_ORDER_USD} maximum per order.`
    );
  }

  const dispatchKey = String(row.dispatch_idempotency_key ?? `inv_${inv.id}`);
  const client = getTideHashPartnerClient();

  let dispatchedOrder: PartnerOrderSummary;
  try {
    dispatchedOrder = await client.createOrder(
      {
        price_usd_th_day: inv.price_usd_th_day,
        speed_ths: inv.speed_ths,
        duration_hours: inv.duration_hours,
        pool_url: inv.pool_url,
        ...(inv.worker ? { worker: inv.worker } : {}),
      },
      { idempotencyKey: dispatchKey }
    );
  } catch (err) {
    if (err instanceof TideHashPartnerError || err instanceof TideHashPartnerConfigError) {
      throw err;
    }
    throw new ExecutionAuthError(
      502,
      "TIDEHASH_DISPATCH_FAILED",
      err instanceof Error ? err.message : "Failed to dispatch order to TideHash."
    );
  }

  const { data: updated, error: updErr } = await supabase
    .from("pro_order_invoices")
    .update({
      status: "dispatched",
      tidehash_order_id: dispatchedOrder.id,
      review_note: params.note?.trim() || "Payment verified & order dispatched to TideHash",
      reviewed_at: nowIso,
      dispatched_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", inv.id)
    .select("*")
    .single();

  if (updErr) {
    throw new ExecutionAuthError(500, "EXECUTION_DB_ERROR", updErr.message);
  }

  return {
    invoice: normalizeInvoiceRow(updated as Record<string, unknown>),
    dispatched_order: dispatchedOrder,
  };
}
