import crypto from "node:crypto";
import {
  getAllowedTideHashCheckoutHosts,
  TIDEHASH_TOPUP_EXPIRY_MINUTES,
  TIDEHASH_TOPUP_MAX_CENTS,
  TIDEHASH_TOPUP_MIN_CENTS,
  TIDEHASH_TOPUP_PAY_METHODS,
  validateCheckoutUrl,
} from "./execution-wallet";
import { buildTideHashMarketplaceUrl, TIDEHASH_REFERRAL_CODE } from "./mrr-links";
import type {
  PartnerBalanceSummary,
  PartnerCancelPreview,
  PartnerLedgerEntry,
  PartnerMarketSnapshot,
  PartnerOrderSummary,
  PartnerReferralsSummary,
  TideHashPartnerOrderState,
  TideHashTopupPayMethod,
} from "./types";

export const TIDEHASH_PARTNER_BASE_URL = "https://tidehash.com";
export const TIDEHASH_DAILY_SPEND_CAP_USD = 500;
export const TIDEHASH_PARTNER_SCOPES = [
  "market",
  "status",
  "orders:read",
  "orders:write",
  "balance:read",
  "balance:topup",
  "referrals:read",
] as const;

export type TideHashPartnerScope = (typeof TIDEHASH_PARTNER_SCOPES)[number];

export type TideHashPartnerErrorCode =
  | "CONFIG_MISSING"
  | "VALIDATION_ERROR"
  | "SCOPE_DENIED"
  | "UNAUTHORIZED"
  | "AUTH_CIRCUIT_OPEN"
  | "INSUFFICIENT_BALANCE"
  | "DAILY_CAP_REACHED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "IDEMPOTENCY_CONFLICT"
  | "RATE_LIMITED"
  | "UPSTREAM_ERROR"
  | "NETWORK_ERROR"
  | "TIMEOUT";

const AUTH_LOCKOUT_WINDOW_MS = 10 * 60 * 1000;
const AUTH_MAX_FAILURES_BEFORE_OPEN = 5;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RATE_LIMIT_RETRIES = 2;
const DEFAULT_MAX_RETRY_DELAY_MS = 10_000;
const IDEMPOTENCY_MAX_LEN = 128;

// Module-level sliding window protecting against TideHash's 30 failed-auth / 10 min IP lockout.
const authFailureTimestamps: number[] = [];

export function resetTideHashAuthCircuitBreaker(): void {
  authFailureTimestamps.length = 0;
}

function pruneAuthFailures(nowMs: number): void {
  const cutoff = nowMs - AUTH_LOCKOUT_WINDOW_MS;
  while (authFailureTimestamps.length > 0 && authFailureTimestamps[0] <= cutoff) {
    authFailureTimestamps.shift();
  }
}

function getAuthCircuitRetryAfterSeconds(nowMs: number): number | null {
  pruneAuthFailures(nowMs);
  if (authFailureTimestamps.length < AUTH_MAX_FAILURES_BEFORE_OPEN) {
    return null;
  }
  const oldest = authFailureTimestamps[0];
  const remainingMs = Math.max(0, oldest + AUTH_LOCKOUT_WINDOW_MS - nowMs);
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

function recordAuthFailure(nowMs: number): void {
  pruneAuthFailures(nowMs);
  authFailureTimestamps.push(nowMs);
}

function clearAuthFailures(): void {
  authFailureTimestamps.length = 0;
}

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error(
      "SECURITY VIOLATION: tidehash-partner.ts must never be executed in a browser/client bundle."
    );
  }
}

export class TideHashPartnerConfigError extends Error {
  readonly code: TideHashPartnerErrorCode = "CONFIG_MISSING";

  constructor(message = "Missing server-side TIDEHASH_PARTNER_API_KEY configuration.") {
    super(message);
    this.name = "TideHashPartnerConfigError";
  }
}

export class TideHashValidationError extends Error {
  readonly code: TideHashPartnerErrorCode = "VALIDATION_ERROR";

  constructor(message: string) {
    super(message);
    this.name = "TideHashValidationError";
  }
}

export interface TideHashPartnerErrorOptions {
  retryAfterSeconds?: number | null;
  dailyCapResetUtc?: string | null;
  idempotencyKey?: string | null;
  details?: unknown;
}

export class TideHashPartnerError extends Error {
  readonly status: number;
  readonly code: TideHashPartnerErrorCode;
  readonly retryAfterSeconds: number | null;
  readonly dailyCapResetUtc: string | null;
  readonly idempotencyKey: string | null;
  readonly details: unknown;

  constructor(
    status: number,
    code: TideHashPartnerErrorCode,
    message: string,
    options: TideHashPartnerErrorOptions = {}
  ) {
    super(message);
    this.name = "TideHashPartnerError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.dailyCapResetUtc = options.dailyCapResetUtc ?? null;
    this.idempotencyKey = options.idempotencyKey ?? null;
    this.details = options.details ?? null;
  }
}

export const ENDPOINT_REQUIRED_SCOPE = {
  getStats: "market",
  getPricing: "market",
  getOrderbook: "market",
  getStatus: "status",
  getBalance: "balance:read",
  getLedger: "balance:read",
  createTopup: "balance:topup",
  createOrder: "orders:write",
  listOrders: "orders:read",
  getOrder: "orders:read",
  extendOrder: "orders:write",
  cancelOrder: "orders:write",
  getReferrals: "referrals:read",
} as const satisfies Record<string, TideHashPartnerScope>;

export function nextUtcMidnightIso(nowMs: number = Date.now()): string {
  const now = new Date(nowMs);
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0)
  );
  return next.toISOString();
}

export function validateIdempotencyKey(key: string): string {
  if (typeof key !== "string" || key.length === 0) {
    throw new TideHashValidationError("Idempotency-Key must be a non-empty string.");
  }
  if (key.length > IDEMPOTENCY_MAX_LEN) {
    throw new TideHashValidationError(
      `Idempotency-Key must be at most ${IDEMPOTENCY_MAX_LEN} characters (got ${key.length}).`
    );
  }
  if (/\s/.test(key)) {
    throw new TideHashValidationError("Idempotency-Key must not contain whitespace.");
  }
  if (/[\x00-\x1f\x7f]/.test(key)) {
    throw new TideHashValidationError("Idempotency-Key must not contain control characters.");
  }
  return key;
}

export function generateIdempotencyKey(prefix = "arc"): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "arc";
  return `${safePrefix}_${crypto.randomUUID()}`;
}

export function validateOrderId(orderId: string): string {
  if (typeof orderId !== "string" || orderId.trim().length === 0) {
    throw new TideHashValidationError("Order ID must be a non-empty string.");
  }
  const trimmed = orderId.trim();
  if (/[\\/\s]/.test(trimmed) || trimmed.includes("..")) {
    throw new TideHashValidationError("Order ID contains invalid path characters.");
  }
  return trimmed;
}

/**
 * Parses an HTTP Retry-After header (numeric delta-seconds or HTTP-date) into non-negative seconds.
 */
export function parseRetryAfterSeconds(
  header: string | null | undefined,
  nowMs: number = Date.now()
): number | null {
  if (!header) {
    return null;
  }
  const trimmed = header.trim();
  if (!trimmed) {
    return null;
  }
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number(trimmed);
    return Number.isFinite(secs) && secs >= 0 ? secs : null;
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isNaN(parsedDate)) {
    return null;
  }
  return Math.max(0, (parsedDate - nowMs) / 1000);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function str(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function bool(value: unknown): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }
  return null;
}

function sanitizeSecret(value: unknown, secret: string): unknown {
  if (!secret) return value;
  if (typeof value === "string") {
    return value.split(secret).join("[REDACTED]");
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeSecret(item, secret));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeSecret(v, secret);
    }
    return out;
  }
  return value;
}

function extractUpstreamMessage(body: unknown, fallback: string): string {
  const rec = asRecord(body);
  return (
    str(rec.message) ??
    str(rec.error) ??
    str(rec.detail) ??
    str(rec.reason) ??
    (typeof body === "string" && body.trim() ? body.trim().slice(0, 300) : fallback)
  );
}

function isDailyCapMessage(body: unknown, message: string): boolean {
  const rec = asRecord(body);
  const haystack = [
    str(rec.code) ?? "",
    str(rec.error) ?? "",
    str(rec.message) ?? "",
    message,
  ].join(" ");
  return /daily|cap|limit|500|spend/i.test(haystack);
}

function parseConfiguredScopes(raw: string | undefined): ReadonlySet<TideHashPartnerScope> | null {
  if (!raw || !raw.trim()) {
    return null;
  }
  const valid = new Set<string>(TIDEHASH_PARTNER_SCOPES);
  const result = new Set<TideHashPartnerScope>();
  for (const token of raw.split(",")) {
    const trimmed = token.trim();
    if (trimmed && valid.has(trimmed)) {
      result.add(trimmed as TideHashPartnerScope);
    }
  }
  return result;
}

export interface TideHashStatsResponse {
  hashrate_ths: number | null;
  hashrate_1h_ths: number | null;
  capacity_ths: number | null;
  allocated_ths: number | null;
  available_ths: number | null;
  connected_miners: number | null;
  delivered_th_days_total: number | null;
  accepted: number | null;
  rejected: number | null;
  updated_at: string | null;
  [key: string]: unknown;
}

export interface TideHashPricingResponse {
  min_bid_usd_th_day: number | null;
  base_price_usd_th_day: number | null;
  min_order_usd: number | null;
  btc_usd: number | null;
  xbt_usd_rate: number | null;
  orders_open: boolean | null;
  updated_at: string | null;
  [key: string]: unknown;
}

export interface TideHashOrderbookBid {
  price_usd_th_day: number | null;
  speed_ths: number | null;
  current_ths: number | null;
  measured_ths: number | null;
  remaining_th_days: number | null;
  paid_th_days: number | null;
  eta_hours: number | null;
  state: TideHashPartnerOrderState;
  [key: string]: unknown;
}

export interface TideHashOrderbookResponse {
  base_price_usd_th_day: number | null;
  available_ths: number | null;
  capacity_ths: number | null;
  bids: TideHashOrderbookBid[];
  updated_at: string | null;
  [key: string]: unknown;
}

export interface TideHashStatusResponse {
  ok: boolean | null;
  status: string | null;
  orders_open: boolean | null;
  updated_at: string | null;
  [key: string]: unknown;
}

export interface TideHashTopupInput {
  amount_cents?: number;
  amount_usd?: number;
  pay_method?: TideHashTopupPayMethod | string;
  /** Legacy alias for pay_method (accepted for BTC/XBT; USDC is rejected). */
  currency?: string;
}

export type TideHashTopupRequest = TideHashTopupInput;

export interface TideHashTopupResponse {
  id: string | null;
  invoice_id: string | null;
  amount_cents: number | null;
  amount_usd: number | null;
  pay_method: string | null;
  currency: string | null;
  network: string | null;
  status: string | null;
  payment_address: string | null;
  payment_amount: number | null;
  payment_url: string | null;
  checkout_url: string | null;
  checkout_url_suppressed: boolean;
  suppressed_checkout_host: string | null;
  warning: string | null;
  created_at: string | null;
  expires_at: string | null;
  expires_at_estimated: boolean;
}

const VALID_TOPUP_PAY_METHODS = new Set<string>(TIDEHASH_TOPUP_PAY_METHODS);

export function normalizeTideHashTopupPayMethod(
  raw: string | null | undefined
): TideHashTopupPayMethod {
  if (raw === undefined || raw === null || raw.trim() === "") {
    return "BTC";
  }
  const normalized = raw.trim().toUpperCase();
  if (normalized === "USDC" || normalized.startsWith("USDC")) {
    throw new TideHashValidationError(
      "USDC is not supported on TideHash Partner API /api/v1/balance/topup (web orders only). Partner API top-ups support on-chain BTC (BTC / BTC-CHAIN) and XBT (XBT / XBT-CHAIN) only."
    );
  }
  if (VALID_TOPUP_PAY_METHODS.has(normalized)) {
    return normalized as TideHashTopupPayMethod;
  }
  throw new TideHashValidationError(
    `Unsupported pay_method '${raw.trim()}'. TideHash Partner API top-ups support on-chain BTC, BTC-CHAIN, XBT, or XBT-CHAIN only.`
  );
}

export function resolveTideHashTopupAmount(input: {
  amount_cents?: number;
  amount_usd?: number;
}): { amountCents: number; amountUsd: number } {
  let amountCents: number | null = null;

  if (input.amount_cents !== undefined && input.amount_cents !== null) {
    if (typeof input.amount_cents !== "number" || !Number.isFinite(input.amount_cents)) {
      throw new TideHashValidationError(
        "Top-up amount_cents must be a finite integer between 500 ($5.00) and 10,000,000 ($100,000.00)."
      );
    }
    if (input.amount_cents > 0) {
      if (!Number.isInteger(input.amount_cents)) {
        throw new TideHashValidationError("Top-up amount_cents must be an integer number of cents.");
      }
      amountCents = input.amount_cents;
    } else if (input.amount_usd === undefined || input.amount_usd === null) {
      throw new TideHashValidationError(
        "Top-up amount must be between $5.00 (500 cents) and $100,000.00 (10,000,000 cents)."
      );
    }
  }

  if (amountCents === null) {
    if (input.amount_usd === undefined || input.amount_usd === null) {
      throw new TideHashValidationError(
        "Top-up requires amount_cents or amount_usd between $5.00 (500 cents) and $100,000.00 (10,000,000 cents)."
      );
    }
    if (
      typeof input.amount_usd !== "number" ||
      !Number.isFinite(input.amount_usd) ||
      input.amount_usd <= 0
    ) {
      throw new TideHashValidationError(
        "Top-up amount_usd must be a positive number between $5.00 and $100,000.00."
      );
    }
    amountCents = Math.round(input.amount_usd * 100);
  }

  if (amountCents < TIDEHASH_TOPUP_MIN_CENTS || amountCents > TIDEHASH_TOPUP_MAX_CENTS) {
    throw new TideHashValidationError(
      "Top-up amount must be between $5.00 (500 cents) and $100,000.00 (10,000,000 cents)."
    );
  }

  return {
    amountCents,
    amountUsd: Number((amountCents / 100).toFixed(2)),
  };
}

export function findSettledTopupLedgerEntry(
  entries: readonly PartnerLedgerEntry[],
  invoiceId: string
): PartnerLedgerEntry | null {
  const target = invoiceId.trim();
  if (!target) return null;
  return (
    entries.find((entry) => {
      const entryKind = (entry.kind ?? entry.type ?? "").toLowerCase();
      const entryRefType = (entry.ref_type ?? "").toLowerCase();
      const entryRefId = (entry.ref_id ?? entry.reference ?? "").trim();
      return (
        entryKind === "topup" &&
        entryRefType === "partner_topup" &&
        entryRefId === target
      );
    }) ?? null
  );
}

export interface TideHashCreateOrderRequest {
  price_usd_th_day: number;
  speed_ths: number;
  duration_hours?: number;
  th_days?: number;
  pool_url?: string;
  pool_host?: string;
  pool_port?: number;
  worker?: string;
  password?: string;
  label?: string;
  referral_code?: string;
}

export interface TideHashExtendOrderRequest {
  add_hours?: number;
  add_th_days?: number;
  amount_usd?: number;
}

export interface TideHashMutationOptions {
  idempotencyKey?: string;
}

export interface TideHashCancelOptions extends TideHashMutationOptions {
  dryRun?: boolean;
  reason?: string;
}

export function normalizeBalanceSummary(
  raw: unknown,
  nowMs: number = Date.now()
): PartnerBalanceSummary {
  const rec = asRecord(raw);
  const nested = asRecord(rec.balance ?? rec.account ?? rec.data);
  const src = Object.keys(nested).length > 0 ? { ...rec, ...nested } : rec;

  const balanceCents = num(src.balance_cents) ?? num(src.available_cents);
  const balanceUsd =
    num(src.balance_usd) ??
    num(src.available_usd) ??
    num(src.prepaid_usd) ??
    num(src.available_balance_usd) ??
    num(src.balance) ??
    (balanceCents !== null ? Number((balanceCents / 100).toFixed(2)) : null);

  const dailyCapCents = num(src.daily_cap_cents) ?? num(src.daily_limit_cents);
  const dailyCapUsd =
    num(src.daily_cap_usd) ??
    num(src.daily_limit_usd) ??
    num(src.spend_cap_usd) ??
    (dailyCapCents !== null ? Number((dailyCapCents / 100).toFixed(2)) : TIDEHASH_DAILY_SPEND_CAP_USD);

  const dailySpentCents = num(src.daily_spent_cents) ?? num(src.spent_today_cents);
  const dailySpentUsd =
    num(src.daily_spent_usd) ??
    num(src.spent_today_usd) ??
    num(src.today_spent_usd) ??
    (dailySpentCents !== null ? Number((dailySpentCents / 100).toFixed(2)) : null);

  const explicitRemainingCents = num(src.daily_remaining_cents) ?? num(src.remaining_today_cents);
  const explicitRemaining =
    num(src.daily_remaining_usd) ??
    num(src.remaining_today_usd) ??
    num(src.remaining_daily_usd) ??
    (explicitRemainingCents !== null ? Number((explicitRemainingCents / 100).toFixed(2)) : null);

  const dailyRemainingUsd =
    explicitRemaining !== null
      ? Math.max(0, explicitRemaining)
      : dailySpentUsd !== null
        ? Math.max(0, Number((dailyCapUsd - dailySpentUsd).toFixed(2)))
        : null;

  return {
    balance_usd: balanceUsd,
    currency: (str(src.currency) ?? "USD").toUpperCase(),
    daily_cap_usd: dailyCapUsd,
    daily_spent_usd: dailySpentUsd,
    daily_remaining_usd: dailyRemainingUsd,
    cap_resets_at: str(src.cap_resets_at) ?? str(src.resets_at) ?? nextUtcMidnightIso(nowMs),
    updated_at: str(src.updated_at),
  };
}

export function normalizeLedgerEntries(raw: unknown): PartnerLedgerEntry[] {
  const rec = asRecord(raw);
  const items = Array.isArray(raw)
    ? raw
    : Array.isArray(rec.entries)
      ? rec.entries
      : Array.isArray(rec.ledger)
        ? rec.ledger
        : Array.isArray(rec.items)
          ? rec.items
          : Array.isArray(rec.data)
            ? rec.data
            : [];

  return items.map((item, idx) => {
    const row = asRecord(item);
    const kind = (str(row.kind) ?? str(row.type) ?? "entry").toLowerCase();
    const refType = str(row.ref_type);
    const refId = str(row.ref_id);
    const amountCents = num(row.amount_cents);
    const amountUsd =
      num(row.amount_usd) ??
      num(row.amount) ??
      (amountCents !== null ? Number((amountCents / 100).toFixed(2)) : null);
    const balanceAfterCents = num(row.balance_after_cents);
    const balanceAfterUsd =
      num(row.balance_after_usd) ??
      num(row.balance_after) ??
      (balanceAfterCents !== null ? Number((balanceAfterCents / 100).toFixed(2)) : null);
    return {
      id: str(row.id) ?? str(row.entry_id) ?? `ledger-${idx}`,
      type: kind,
      kind,
      amount_usd: amountUsd,
      amount_cents: amountCents,
      balance_after_usd: balanceAfterUsd,
      order_id: str(row.order_id) ?? (refType?.toLowerCase() === "order" ? refId : null),
      ref_type: refType,
      ref_id: refId,
      reference: str(row.reference) ?? refId ?? str(row.note) ?? str(row.description),
      created_at: str(row.created_at) ?? str(row.at) ?? str(row.timestamp),
    };
  });
}

export function normalizeOrderSummary(raw: unknown): PartnerOrderSummary {
  const rec = asRecord(raw);
  const nested = asRecord(rec.order ?? rec.data);
  const src = Object.keys(nested).length > 0 && !rec.id && !rec.order_id ? { ...rec, ...nested } : rec;

  const rawState = (str(src.state) ?? str(src.status) ?? "unknown").toLowerCase();
  return {
    id: str(src.id) ?? str(src.order_id) ?? "unknown",
    state: rawState as TideHashPartnerOrderState,
    price_usd_th_day: num(src.price_usd_th_day) ?? num(src.price_usd) ?? num(src.bid_usd_th_day),
    speed_ths: num(src.speed_ths) ?? num(src.speed),
    current_ths: num(src.current_ths) ?? num(src.measured_ths),
    remaining_th_days: num(src.remaining_th_days),
    paid_th_days: num(src.paid_th_days) ?? num(src.th_days),
    total_cost_usd: num(src.total_cost_usd) ?? num(src.cost_usd) ?? num(src.amount_usd),
    eta_hours: num(src.eta_hours),
    queue_position: num(src.queue_position) ?? num(src.position),
    status_reason: str(src.status_reason) ?? str(src.reason) ?? str(src.message),
    created_at: str(src.created_at),
    updated_at: str(src.updated_at),
  };
}

export function normalizeOrderList(raw: unknown): PartnerOrderSummary[] {
  const rec = asRecord(raw);
  const items = Array.isArray(raw)
    ? raw
    : Array.isArray(rec.orders)
      ? rec.orders
      : Array.isArray(rec.items)
        ? rec.items
        : Array.isArray(rec.data)
          ? rec.data
          : [];
  return items.map((item) => normalizeOrderSummary(item));
}

export function normalizeCancelResponse(
  raw: unknown,
  orderId: string,
  dryRun: boolean
): PartnerCancelPreview {
  const rec = asRecord(raw);
  const nested = asRecord(rec.preview ?? rec.refund ?? rec.data);
  const src = Object.keys(nested).length > 0 ? { ...rec, ...nested } : rec;

  return {
    order_id: str(src.order_id) ?? str(src.id) ?? orderId,
    dry_run: bool(src.dry_run) ?? dryRun,
    refundable_usd:
      num(src.refundable_usd) ??
      num(src.refund_usd) ??
      num(src.refund_amount_usd) ??
      num(src.estimated_refund_usd),
    delivered_th_days: num(src.delivered_th_days),
    remaining_th_days: num(src.remaining_th_days),
    fee_usd: num(src.fee_usd) ?? num(src.cancellation_fee_usd),
    state: str(src.state) ?? str(src.status),
    cancelled_at: str(src.cancelled_at),
  };
}

export function normalizeReferralsSummary(
  raw: unknown,
  fallbackCode: string = TIDEHASH_REFERRAL_CODE
): PartnerReferralsSummary {
  const rec = asRecord(raw);
  const nested = asRecord(rec.referrals ?? rec.summary ?? rec.data);
  const src = Object.keys(nested).length > 0 ? { ...rec, ...nested } : rec;
  const code = str(src.code) ?? str(src.ref_code) ?? fallbackCode;

  return {
    code,
    referral_url: str(src.referral_url) ?? buildTideHashMarketplaceUrl(code),
    clicks: num(src.clicks) ?? num(src.total_clicks),
    signups: num(src.signups) ?? num(src.referred_users),
    orders_count: num(src.orders_count) ?? num(src.referred_orders),
    referred_volume_usd: num(src.referred_volume_usd) ?? num(src.volume_usd),
    commission_earned_usd:
      num(src.commission_earned_usd) ?? num(src.earned_usd) ?? num(src.total_earned_usd),
    pending_usd: num(src.pending_usd) ?? num(src.pending_commission_usd),
    paid_usd: num(src.paid_usd) ?? num(src.paid_commission_usd),
    commission_rate_pct: num(src.commission_rate_pct) ?? num(src.rate_pct),
    updated_at: str(src.updated_at),
  };
}

export function buildMarketSnapshot(
  orderbook: TideHashOrderbookResponse | null,
  stats: TideHashStatsResponse | null,
  pricing: TideHashPricingResponse | null
): PartnerMarketSnapshot {
  const bids = Array.isArray(orderbook?.bids) ? orderbook.bids : [];
  let running = 0;
  let queued = 0;
  let bidTooLow = 0;
  for (const bid of bids) {
    const s = String(bid.state ?? "").trim().toLowerCase();
    if (s === "running") running += 1;
    else if (s === "queued") queued += 1;
    else if (s === "bid_too_low") bidTooLow += 1;
  }

  return {
    base_price_usd_th_day:
      num(orderbook?.base_price_usd_th_day) ??
      num(pricing?.base_price_usd_th_day) ??
      num(pricing?.min_bid_usd_th_day),
    available_ths: num(orderbook?.available_ths) ?? num(stats?.available_ths),
    capacity_ths: num(orderbook?.capacity_ths) ?? num(stats?.capacity_ths),
    allocated_ths: num(stats?.allocated_ths),
    running_bids: orderbook ? running : null,
    queued_bids: orderbook ? queued : null,
    bid_too_low_bids: orderbook ? bidTooLow : null,
    orders_open: bool(pricing?.orders_open),
    min_order_usd: num(pricing?.min_order_usd),
    btc_usd: num(pricing?.btc_usd),
    updated_at:
      str(orderbook?.updated_at) ?? str(stats?.updated_at) ?? str(pricing?.updated_at),
  };
}

export interface TideHashPartnerClientOptions {
  apiKey?: string;
  baseUrl?: string;
  allowedScopes?: readonly TideHashPartnerScope[];
  timeoutMs?: number;
  maxRateLimitRetries?: number;
  maxRetryDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  nowImpl?: () => number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class TideHashPartnerClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly allowedScopes: ReadonlySet<TideHashPartnerScope> | null;
  private readonly timeoutMs: number;
  private readonly maxRateLimitRetries: number;
  private readonly maxRetryDelayMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly nowImpl: () => number;

  constructor(options: TideHashPartnerClientOptions = {}) {
    assertServerOnly();
    const key = (options.apiKey ?? process.env.TIDEHASH_PARTNER_API_KEY ?? "").trim();
    if (!key) {
      throw new TideHashPartnerConfigError();
    }
    this.apiKey = key;

    const rawBase =
      options.baseUrl ?? process.env.TIDEHASH_PARTNER_API_BASE ?? TIDEHASH_PARTNER_BASE_URL;
    this.baseUrl = rawBase.trim().replace(/\/+$/, "").replace(/\/api\/v1$/, "");

    this.allowedScopes = options.allowedScopes
      ? new Set<TideHashPartnerScope>(options.allowedScopes)
      : parseConfiguredScopes(process.env.TIDEHASH_PARTNER_SCOPES);

    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRateLimitRetries = options.maxRateLimitRetries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES;
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepImpl = options.sleepImpl ?? defaultSleep;
    this.nowImpl = options.nowImpl ?? (() => Date.now());
  }

  private assertScope(scope: TideHashPartnerScope): void {
    if (this.allowedScopes !== null && !this.allowedScopes.has(scope)) {
      throw new TideHashPartnerError(
        403,
        "SCOPE_DENIED",
        `TideHash Partner API key lacks required scope '${scope}'.`
      );
    }
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    options: {
      scope: TideHashPartnerScope;
      query?: Record<string, string | number | boolean | undefined | null>;
      body?: unknown;
      idempotencyKey?: string;
      useIdempotencyKey?: boolean;
    }
  ): Promise<T> {
    assertServerOnly();
    this.assertScope(options.scope);

    const nowMs = this.nowImpl();
    const circuitRetry = getAuthCircuitRetryAfterSeconds(nowMs);
    if (circuitRetry !== null) {
      throw new TideHashPartnerError(
        503,
        "AUTH_CIRCUIT_OPEN",
        "TideHash Partner API authentication circuit breaker is open to avoid IP lockout.",
        { retryAfterSeconds: circuitRetry }
      );
    }

    const url = new URL(`${this.baseUrl}${path}`);
    if (options.query) {
      for (const [key, val] of Object.entries(options.query)) {
        if (val !== undefined && val !== null && String(val).length > 0) {
          url.searchParams.set(key, String(val));
        }
      }
    }

    let idempotencyKey: string | undefined;
    const headers: Record<string, string> = {
      "X-API-Key": this.apiKey,
      Accept: "application/json",
      "User-Agent": "ArcHashIndex-Partner/1.0",
    };

    if (method === "POST") {
      if (options.useIdempotencyKey !== false) {
        idempotencyKey =
          options.idempotencyKey !== undefined
            ? validateIdempotencyKey(options.idempotencyKey)
            : generateIdempotencyKey("arc");
        headers["Idempotency-Key"] = idempotencyKey;
      }
      headers["Content-Type"] = "application/json";
    }

    for (let attempt = 0; attempt <= this.maxRateLimitRetries; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

      let response: Response;
      try {
        response = await this.fetchImpl(url.toString(), {
          method,
          headers,
          body: method === "POST" ? JSON.stringify(options.body ?? {}) : undefined,
          cache: "no-store",
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timeout);
        const isAbort = err instanceof Error && err.name === "AbortError";
        const safeMsg = String(
          sanitizeSecret(err instanceof Error ? err.message : "Network error", this.apiKey)
        );
        throw new TideHashPartnerError(
          isAbort ? 504 : 502,
          isAbort ? "TIMEOUT" : "NETWORK_ERROR",
          isAbort ? "TideHash Partner API request timed out." : `TideHash request failed: ${safeMsg}`,
          { idempotencyKey }
        );
      }
      clearTimeout(timeout);

      const rawText = await response.text();
      let parsedBody: unknown = null;
      if (rawText) {
        try {
          parsedBody = JSON.parse(rawText);
        } catch {
          parsedBody = rawText;
        }
      }
      const sanitizedBody = sanitizeSecret(parsedBody, this.apiKey);

      if (response.status === 401) {
        recordAuthFailure(this.nowImpl());
        throw new TideHashPartnerError(
          401,
          "UNAUTHORIZED",
          String(
            sanitizeSecret(
              extractUpstreamMessage(sanitizedBody, "TideHash Partner API authentication failed."),
              this.apiKey
            )
          ),
          { idempotencyKey, details: sanitizedBody }
        );
      }

      // Any non-401 response indicates we did not trigger an auth failure.
      clearAuthFailures();

      if (response.status === 429) {
        const retryAfterSeconds = parseRetryAfterSeconds(
          response.headers.get("Retry-After"),
          this.nowImpl()
        );
        const delayMs =
          retryAfterSeconds !== null ? retryAfterSeconds * 1000 : 1000 * 2 ** attempt;

        if (attempt < this.maxRateLimitRetries && delayMs <= this.maxRetryDelayMs) {
          await this.sleepImpl(delayMs);
          continue;
        }

        throw new TideHashPartnerError(
          429,
          "RATE_LIMITED",
          String(
            sanitizeSecret(
              extractUpstreamMessage(sanitizedBody, "TideHash Partner API rate limit reached."),
              this.apiKey
            )
          ),
          {
            retryAfterSeconds: retryAfterSeconds ?? Math.ceil(delayMs / 1000),
            idempotencyKey,
            details: sanitizedBody,
          }
        );
      }

      if (response.status === 402) {
        throw new TideHashPartnerError(
          402,
          "INSUFFICIENT_BALANCE",
          String(
            sanitizeSecret(
              extractUpstreamMessage(
                sanitizedBody,
                "Insufficient TideHash prepaid balance for this request."
              ),
              this.apiKey
            )
          ),
          { idempotencyKey, details: sanitizedBody }
        );
      }

      if (response.status === 403) {
        const msg = String(
          sanitizeSecret(
            extractUpstreamMessage(sanitizedBody, "TideHash Partner API request forbidden."),
            this.apiKey
          )
        );
        const isCap = isDailyCapMessage(sanitizedBody, msg);
        throw new TideHashPartnerError(403, isCap ? "DAILY_CAP_REACHED" : "FORBIDDEN", msg, {
          dailyCapResetUtc: isCap ? nextUtcMidnightIso(this.nowImpl()) : null,
          idempotencyKey,
          details: sanitizedBody,
        });
      }

      if (response.status === 409) {
        throw new TideHashPartnerError(
          409,
          "IDEMPOTENCY_CONFLICT",
          String(
            sanitizeSecret(
              extractUpstreamMessage(
                sanitizedBody,
                "Idempotency-Key conflict with a previous TideHash request."
              ),
              this.apiKey
            )
          ),
          { idempotencyKey, details: sanitizedBody }
        );
      }

      if (response.status === 404) {
        throw new TideHashPartnerError(
          404,
          "NOT_FOUND",
          String(
            sanitizeSecret(
              extractUpstreamMessage(sanitizedBody, "TideHash resource not found."),
              this.apiKey
            )
          ),
          { idempotencyKey, details: sanitizedBody }
        );
      }

      if (!response.ok) {
        throw new TideHashPartnerError(
          response.status,
          "UPSTREAM_ERROR",
          String(
            sanitizeSecret(
              extractUpstreamMessage(
                sanitizedBody,
                `TideHash Partner API returned HTTP ${response.status}.`
              ),
              this.apiKey
            )
          ),
          { idempotencyKey, details: sanitizedBody }
        );
      }

      return sanitizedBody as T;
    }

    throw new TideHashPartnerError(
      429,
      "RATE_LIMITED",
      "TideHash Partner API rate limit retries exhausted.",
      { idempotencyKey }
    );
  }

  // --- Read / Market endpoints ---

  async getStats(): Promise<TideHashStatsResponse> {
    const raw = await this.request<Record<string, unknown>>("GET", "/api/v1/stats", {
      scope: ENDPOINT_REQUIRED_SCOPE.getStats,
    });
    const rec = asRecord(raw);
    return {
      ...rec,
      hashrate_ths: num(rec.hashrate_ths),
      hashrate_1h_ths: num(rec.hashrate_1h_ths),
      capacity_ths: num(rec.capacity_ths),
      allocated_ths: num(rec.allocated_ths),
      available_ths: num(rec.available_ths),
      connected_miners: num(rec.connected_miners),
      delivered_th_days_total: num(rec.delivered_th_days_total),
      accepted: num(rec.accepted),
      rejected: num(rec.rejected),
      updated_at: str(rec.updated_at),
    };
  }

  async getPricing(): Promise<TideHashPricingResponse> {
    const raw = await this.request<Record<string, unknown>>("GET", "/api/v1/pricing", {
      scope: ENDPOINT_REQUIRED_SCOPE.getPricing,
    });
    const rec = asRecord(raw);
    return {
      ...rec,
      min_bid_usd_th_day: num(rec.min_bid_usd_th_day),
      base_price_usd_th_day: num(rec.base_price_usd_th_day) ?? num(rec.min_bid_usd_th_day),
      min_order_usd: num(rec.min_order_usd),
      btc_usd: num(rec.btc_usd),
      xbt_usd_rate: num(rec.xbt_usd_rate) ?? num(rec.xbt_usd),
      orders_open: bool(rec.orders_open),
      updated_at: str(rec.updated_at),
    };
  }

  async getOrderbook(): Promise<TideHashOrderbookResponse> {
    const raw = await this.request<Record<string, unknown>>("GET", "/api/v1/orderbook", {
      scope: ENDPOINT_REQUIRED_SCOPE.getOrderbook,
    });
    const rec = asRecord(raw);
    const bids = Array.isArray(rec.bids) ? rec.bids : [];
    return {
      ...rec,
      base_price_usd_th_day: num(rec.base_price_usd_th_day),
      available_ths: num(rec.available_ths),
      capacity_ths: num(rec.capacity_ths),
      bids: bids.map((b) => {
        const bid = asRecord(b);
        return {
          ...bid,
          price_usd_th_day: num(bid.price_usd_th_day) ?? num(bid.price_usd),
          speed_ths: num(bid.speed_ths) ?? num(bid.speed),
          current_ths: num(bid.current_ths) ?? num(bid.measured_ths),
          measured_ths: num(bid.measured_ths) ?? num(bid.current_ths),
          remaining_th_days: num(bid.remaining_th_days),
          paid_th_days: num(bid.paid_th_days),
          eta_hours: num(bid.eta_hours),
          state: (str(bid.state) ?? "unknown").toLowerCase() as TideHashPartnerOrderState,
        };
      }),
      updated_at: str(rec.updated_at),
    };
  }

  async getStatus(): Promise<TideHashStatusResponse> {
    const raw = await this.request<Record<string, unknown>>("GET", "/api/v1/status", {
      scope: ENDPOINT_REQUIRED_SCOPE.getStatus,
    });
    const rec = asRecord(raw);
    return {
      ...rec,
      ok: bool(rec.ok),
      status: str(rec.status),
      orders_open: bool(rec.orders_open),
      updated_at: str(rec.updated_at),
    };
  }

  // --- Account / Balance endpoints (operator/admin only) ---

  async getBalance(): Promise<PartnerBalanceSummary> {
    const raw = await this.request<unknown>("GET", "/api/v1/balance", {
      scope: ENDPOINT_REQUIRED_SCOPE.getBalance,
    });
    return normalizeBalanceSummary(raw, this.nowImpl());
  }

  async getLedger(params: {
    limit?: number;
    offset?: number;
    cursor?: string;
    type?: string;
  } = {}): Promise<PartnerLedgerEntry[]> {
    const raw = await this.request<unknown>("GET", "/api/v1/ledger", {
      scope: ENDPOINT_REQUIRED_SCOPE.getLedger,
      query: {
        limit: params.limit,
        offset: params.offset,
        cursor: params.cursor,
        type: params.type,
      },
    });
    return normalizeLedgerEntries(raw);
  }

  async createTopup(
    input: TideHashTopupInput
  ): Promise<TideHashTopupResponse> {
    const { amountCents, amountUsd } = resolveTideHashTopupAmount(input);
    const payMethod = normalizeTideHashTopupPayMethod(input.pay_method ?? input.currency);

    const raw = await this.request<Record<string, unknown>>("POST", "/api/v1/balance/topup", {
      scope: ENDPOINT_REQUIRED_SCOPE.createTopup,
      body: {
        amount_cents: amountCents,
        pay_method: payMethod,
      },
      useIdempotencyKey: false,
    });
    const rec = asRecord(raw);
    const invoiceId = str(rec.invoice_id) ?? str(rec.id) ?? str(rec.topup_id);
    const rawCheckoutUrl = str(rec.checkout_url) ?? str(rec.payment_url);
    const checkoutValidation = validateCheckoutUrl(
      rawCheckoutUrl,
      getAllowedTideHashCheckoutHosts()
    );
    const checkoutUrlSuppressed = rawCheckoutUrl !== null && checkoutValidation.blocked;
    const suppressedHost = checkoutUrlSuppressed ? checkoutValidation.rejectedHost : null;
    const safeCheckoutUrl = checkoutUrlSuppressed ? null : checkoutValidation.safeUrl;

    const rawAmountUsd = num(rec.amount_usd);
    const respAmountCents =
      num(rec.amount_cents) ??
      (rawAmountUsd !== null ? Math.round(rawAmountUsd * 100) : amountCents);
    const respAmountUsd =
      rawAmountUsd ?? Number((respAmountCents / 100).toFixed(2)) ?? amountUsd;
    const respPayMethod = str(rec.pay_method) ?? str(rec.currency) ?? payMethod;
    const createdAt = str(rec.created_at);
    const explicitExpiresAt = str(rec.expires_at);
    let expiresAt = explicitExpiresAt;
    let expiresAtEstimated = false;
    if (!expiresAt && createdAt) {
      const createdMs = Date.parse(createdAt);
      if (!Number.isNaN(createdMs)) {
        expiresAt = new Date(
          createdMs + TIDEHASH_TOPUP_EXPIRY_MINUTES * 60 * 1000
        ).toISOString();
        expiresAtEstimated = true;
      }
    }

    return {
      id: invoiceId,
      invoice_id: invoiceId,
      amount_cents: respAmountCents,
      amount_usd: respAmountUsd,
      pay_method: respPayMethod,
      currency: respPayMethod,
      network: str(rec.network),
      status: str(rec.status) ?? "New",
      payment_address: str(rec.payment_address) ?? str(rec.address),
      payment_amount: num(rec.payment_amount) ?? num(rec.amount),
      payment_url: safeCheckoutUrl,
      checkout_url: safeCheckoutUrl,
      checkout_url_suppressed: checkoutUrlSuppressed,
      suppressed_checkout_host: suppressedHost,
      warning: checkoutUrlSuppressed
        ? `Upstream checkout link (${suppressedHost ?? "untrusted host"}) was blocked because it is not in the approved TideHash checkout host allowlist. Do not send funds to unapproved hosts; verify with TideHash before paying.`
        : null,
      created_at: createdAt,
      expires_at: expiresAt,
      expires_at_estimated: expiresAtEstimated,
    };
  }

  // --- Orders endpoints (operator/admin only) ---

  async createOrder(
    input: TideHashCreateOrderRequest,
    options: TideHashMutationOptions = {}
  ): Promise<PartnerOrderSummary> {
    if (!Number.isFinite(input.price_usd_th_day) || input.price_usd_th_day <= 0) {
      throw new TideHashValidationError("Order price_usd_th_day must be a positive number.");
    }
    if (!Number.isFinite(input.speed_ths) || input.speed_ths <= 0) {
      throw new TideHashValidationError("Order speed_ths must be a positive number.");
    }
    const raw = await this.request<unknown>("POST", "/api/v1/orders", {
      scope: ENDPOINT_REQUIRED_SCOPE.createOrder,
      body: {
        ...input,
        referral_code: input.referral_code?.trim() || TIDEHASH_REFERRAL_CODE,
      },
      idempotencyKey: options.idempotencyKey,
    });
    return normalizeOrderSummary(raw);
  }

  async listOrders(params: {
    state?: string;
    status?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<PartnerOrderSummary[]> {
    const raw = await this.request<unknown>("GET", "/api/v1/orders", {
      scope: ENDPOINT_REQUIRED_SCOPE.listOrders,
      query: {
        state: params.state,
        status: params.status,
        limit: params.limit,
        offset: params.offset,
      },
    });
    return normalizeOrderList(raw);
  }

  async getOrder(orderId: string): Promise<PartnerOrderSummary> {
    const safeId = validateOrderId(orderId);
    const raw = await this.request<unknown>(
      "GET",
      `/api/v1/orders/${encodeURIComponent(safeId)}`,
      {
        scope: ENDPOINT_REQUIRED_SCOPE.getOrder,
      }
    );
    return normalizeOrderSummary(raw);
  }

  async extendOrder(
    orderId: string,
    input: TideHashExtendOrderRequest,
    options: TideHashMutationOptions = {}
  ): Promise<PartnerOrderSummary> {
    const safeId = validateOrderId(orderId);
    const raw = await this.request<unknown>(
      "POST",
      `/api/v1/orders/${encodeURIComponent(safeId)}/extend`,
      {
        scope: ENDPOINT_REQUIRED_SCOPE.extendOrder,
        body: input,
        idempotencyKey: options.idempotencyKey,
      }
    );
    return normalizeOrderSummary(raw);
  }

  async cancelOrder(
    orderId: string,
    options: TideHashCancelOptions = {}
  ): Promise<PartnerCancelPreview> {
    const safeId = validateOrderId(orderId);
    const dryRun = options.dryRun === true;
    const raw = await this.request<unknown>(
      "POST",
      `/api/v1/orders/${encodeURIComponent(safeId)}/cancel`,
      {
        scope: ENDPOINT_REQUIRED_SCOPE.cancelOrder,
        query: dryRun ? { dry_run: "1" } : undefined,
        body: options.reason ? { reason: options.reason } : {},
        idempotencyKey: options.idempotencyKey,
      }
    );
    return normalizeCancelResponse(raw, safeId, dryRun);
  }

  // --- Referrals endpoint (operator/admin only) ---

  async getReferrals(params: {
    code?: string;
    range?: string;
    limit?: number;
  } = {}): Promise<PartnerReferralsSummary> {
    const code = params.code?.trim() || TIDEHASH_REFERRAL_CODE;
    const raw = await this.request<unknown>("GET", "/api/v1/referrals", {
      scope: ENDPOINT_REQUIRED_SCOPE.getReferrals,
      query: {
        code,
        range: params.range,
        limit: params.limit,
      },
    });
    return normalizeReferralsSummary(raw, code);
  }
}

export function isTideHashPartnerConfigured(): boolean {
  assertServerOnly();
  return Boolean(process.env.TIDEHASH_PARTNER_API_KEY?.trim());
}

export function getTideHashPartnerClient(
  options: TideHashPartnerClientOptions = {}
): TideHashPartnerClient {
  return new TideHashPartnerClient(options);
}
