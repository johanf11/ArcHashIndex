"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Lock,
  Plus,
  RefreshCw,
  Wallet,
  XCircle,
} from "lucide-react";
import {
  OrderInvoicePaymentCard,
  PrepaidBalanceDepositCard,
  TideHashTopupInvoiceCard,
} from "./DepositPaymentCard";
import {
  computeOrderEstimatedCostUsd,
  MAX_ORDER_USD,
  MAX_PREPAID_BALANCE_USD,
  OPERATOR_TOPUP_PRESETS_USD,
  TIDEHASH_TOPUP_MAX_USD,
  TIDEHASH_TOPUP_MIN_USD,
} from "@/lib/execution-wallet";
import { formatUtcTimestamp } from "@/lib/format";
import { ARC_POOL_CONFIG } from "@/lib/pool-config";
import type {
  PartnerCancelPreview,
  PartnerDeskOverviewPayload,
  PartnerLedgerEntry,
  PartnerOrderSummary,
  ProExecutionDepositRecord,
  ProExecutionOverviewPayload,
  ProOrderInvoiceRecord,
  ProPaymentMode,
  TideHashTopupInvoice,
  WalletDepositAsset,
} from "@/lib/types";

export type DeskTab = "orders" | "approvals" | "ledger";
const ORDER_CURRENCY_OPTIONS: WalletDepositAsset[] = ["USDC", "BTC", "XBT"];

export interface DeskActionNotice {
  tone: "info" | "success" | "warn" | "error";
  title: string;
  detail?: string;
}

export interface TideHashPartnerDeskProps {
  mode: "pro" | "operator";
  adminCodeSession: string | null;
  verifiedAddress: string | null;
  btcUsd: number | null;
  xbtUsd: number | null;
  targetBidUsdThDay?: number | null;
  requiredHashrateThs?: number;
  // Controlled expansion, tab focus & prefill from TopNavHeader / OneClickTideHashBar
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  requestedTab?: DeskTab;
  requestedTabNonce?: number;
  newOrderOpen: boolean;
  onNewOrderOpenChange: (open: boolean) => void;
  prefillBidUsd?: number | null;
  prefillSpeedThs?: number | null;
  prefillAsset?: WalletDepositAsset;
  prefillNonce?: number;
  prefundSuggestedUsd?: number | null;
  preferredAsset?: WalletDepositAsset;
  selectedInvoice: ProOrderInvoiceRecord | null;
  onSelectInvoice: (invoice: ProOrderInvoiceRecord | null, preferredAsset?: WalletDepositAsset) => void;
  externalNotice?: DeskActionNotice | null;
  // Shared Self-Serve Pro state & handlers
  proAuthStatus: {
    has_account: boolean;
    schema_ready: boolean;
    tidehash_configured: boolean;
  } | null;
  proExecutionToken: string | null;
  proOverview: ProExecutionOverviewPayload | null;
  proLoading: boolean;
  proAuthBusy: boolean;
  proAuthError: string | null;
  onUnlockOrSetupPro: (passphrase: string, mode: "setup" | "unlock") => Promise<boolean>;
  onRefreshProOverview: () => Promise<void>;
  onSubmitInvoicePayment: (payload: {
    invoiceId: string;
    asset: WalletDepositAsset;
    expectedAssetAmount: number;
    spotRateUsd: number;
    txid: string;
  }) => Promise<boolean>;
  onSubmitProDeposit: (payload: {
    asset: WalletDepositAsset;
    quotedUsd: number;
    expectedAssetAmount: number;
    spotRateUsd: number;
    txid: string;
  }) => Promise<boolean>;
  onCancelUnpaidInvoice: (invoiceId: string) => Promise<void>;
  // Shared Operator state & handlers
  adminOverview: PartnerDeskOverviewPayload | null;
  adminLoading: boolean;
  adminTopupInvoice: TideHashTopupInvoice | null;
  adminTopupBusy: boolean;
  onRefreshAdminOverview: () => Promise<void>;
  onRequestAdminTopup: (amountUsd: number, payMethod: string) => Promise<void>;
  onCheckAdminTopupSettlement?: (
    invoiceId?: string | null
  ) => Promise<{ settled: boolean; message: string } | null>;
  onDismissAdminInvoice: () => void;
}

function makeClientIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`.slice(0, 128);
}

function formatMoney(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function orderStateDotClass(state: string): string {
  const normalized = state.toLowerCase();
  if (normalized === "running") return "bg-status-healthy";
  if (normalized === "queued" || normalized === "paused") return "bg-status-maturing";
  if (normalized === "bid_too_low") return "bg-status-critical";
  return "bg-muted";
}

function orderStateTextClass(state: string): string {
  const normalized = state.toLowerCase();
  if (normalized === "running") return "text-status-healthy";
  if (normalized === "queued" || normalized === "paused") return "text-status-maturing";
  if (normalized === "bid_too_low") return "text-status-critical";
  return "text-muted";
}

function noticeClassName(tone: DeskActionNotice["tone"]): string {
  if (tone === "success") {
    return "border-status-healthy/30 bg-status-healthy/10 text-status-healthy";
  }
  if (tone === "warn") {
    return "border-status-maturing/30 bg-status-maturing/10 text-status-maturing";
  }
  if (tone === "error") {
    return "border-status-critical/30 bg-status-critical/10 text-status-critical";
  }
  return "border-hairline bg-canvas text-ink";
}

function mapApiErrorToNotice(
  status: number,
  body: Record<string, unknown>,
  fallback: string
): DeskActionNotice {
  const code = typeof body.code === "string" ? body.code : "";
  const message = typeof body.error === "string" ? body.error : fallback;

  if (status === 503 && code === "TIDEHASH_NOT_CONFIGURED") {
    return {
      tone: "warn",
      title: "Live API key not configured",
      detail: "Configure the server-side TideHash Partner API key to activate live order dispatch.",
    };
  }
  if (status === 402 || code === "INSUFFICIENT_BALANCE") {
    return {
      tone: "error",
      title: "Insufficient prepaid balance",
      detail: message,
    };
  }
  if (status === 403 && (code === "DAILY_CAP_REACHED" || code === "USER_DAILY_CAP_EXCEEDED")) {
    return {
      tone: "warn",
      title: "Daily $500 spend cap reached",
      detail: message,
    };
  }
  if (status === 400 && (code === "ORDER_CAP_EXCEEDED" || code === "PREPAID_CAP_EXCEEDED")) {
    return {
      tone: "warn",
      title: "$500 hard cap exceeded",
      detail: message,
    };
  }
  if (status === 409 || code === "IDEMPOTENCY_CONFLICT") {
    return {
      tone: "warn",
      title: "Duplicate request",
      detail: message,
    };
  }
  if (status === 429 || code === "RATE_LIMITED") {
    const retrySec =
      typeof body.retry_after_seconds === "number" ? body.retry_after_seconds : null;
    return {
      tone: "warn",
      title: "Rate limit reached",
      detail: retrySec !== null ? `${message} Retry after ${Math.ceil(retrySec)}s.` : message,
    };
  }
  return {
    tone: "error",
    title: "Request failed",
    detail: message,
  };
}

export function TideHashPartnerDesk({
  mode,
  adminCodeSession,
  verifiedAddress,
  btcUsd,
  xbtUsd,
  targetBidUsdThDay = null,
  requiredHashrateThs = 0,
  expanded,
  onExpandedChange,
  requestedTab,
  requestedTabNonce = 0,
  newOrderOpen,
  onNewOrderOpenChange,
  prefillBidUsd = null,
  prefillSpeedThs = null,
  prefillAsset = "USDC",
  prefillNonce = 0,
  prefundSuggestedUsd = null,
  preferredAsset = "USDC",
  selectedInvoice,
  onSelectInvoice,
  externalNotice = null,
  proAuthStatus,
  proExecutionToken,
  proOverview,
  proLoading,
  proAuthBusy,
  proAuthError,
  onUnlockOrSetupPro,
  onRefreshProOverview,
  onSubmitInvoicePayment,
  onSubmitProDeposit,
  onCancelUnpaidInvoice,
  adminOverview,
  adminLoading,
  adminTopupInvoice,
  adminTopupBusy,
  onRefreshAdminOverview,
  onRequestAdminTopup,
  onCheckAdminTopupSettlement,
  onDismissAdminInvoice,
}: TideHashPartnerDeskProps) {
  const isOperator = mode === "operator" && Boolean(adminCodeSession);

  const [activeTab, setActiveTab] = useState<DeskTab>("orders");
  const [notice, setNotice] = useState<DeskActionNotice | null>(null);

  // Inline Pro passphrase setup/unlock & invoice payment state
  const [passphrase, setPassphrase] = useState("");
  const [submittingInvoicePayment, setSubmittingInvoicePayment] = useState(false);

  // Operator lazy-loaded ledger & approval queues (both pay-per-order invoices + prepaid deposits)
  const [adminLedger, setAdminLedger] = useState<PartnerLedgerEntry[] | null>(null);
  const [adminLedgerLoading, setAdminLedgerLoading] = useState(false);
  const [adminLedgerError, setAdminLedgerError] = useState<string | null>(null);

  const [adminInvoices, setAdminInvoices] = useState<ProOrderInvoiceRecord[] | null>(null);
  const [adminDeposits, setAdminDeposits] = useState<ProExecutionDepositRecord[] | null>(null);
  const [approvalsLoading, setApprovalsLoading] = useState(false);
  const [approvalsSchemaReady, setApprovalsSchemaReady] = useState(true);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  // Cancel preview state keyed by order id
  const [cancelPreviews, setCancelPreviews] = useState<Record<string, PartnerCancelPreview>>({});
  const [cancelBusyId, setCancelBusyId] = useState<string | null>(null);

  // New-order form fields
  const [orderPriceUsd, setOrderPriceUsd] = useState("");
  const [orderCurrency, setOrderCurrency] = useState<WalletDepositAsset>("USDC");
  const [orderSpeedThs, setOrderSpeedThs] = useState("");
  const [orderDurationHours, setOrderDurationHours] = useState("24");
  const [orderPoolUrl, setOrderPoolUrl] = useState(ARC_POOL_CONFIG.DATUM_STRATUM_URL);
  const [orderWorker, setOrderWorker] = useState("");
  const [orderPaymentMode, setOrderPaymentMode] = useState<ProPaymentMode>("pay_per_order");
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Operator master top-up form fields
  const [topupAmountUsd, setTopupAmountUsd] = useState("100");
  const [topupPayMethod, setTopupPayMethod] = useState<"BTC" | "XBT">("BTC");

  // Pro prepaid deposit submission busy indicator
  const [submittingProDeposit, setSubmittingProDeposit] = useState(false);

  // One-shot auto-fetch guards so failed/unconfigured (503) responses never trigger an infinite flicker loop
  const adminOverviewAttemptedRef = useRef(false);
  const adminApprovalsAttemptedRef = useRef(false);
  const adminLedgerAttemptedRef = useRef(false);
  const proOverviewAttemptedRef = useRef(false);

  useEffect(() => {
    adminOverviewAttemptedRef.current = false;
    adminApprovalsAttemptedRef.current = false;
    adminLedgerAttemptedRef.current = false;
    proOverviewAttemptedRef.current = false;
  }, [isOperator, adminCodeSession, proExecutionToken]);

  useEffect(() => {
    if (requestedTabNonce > 0 && requestedTab) {
      if (requestedTab === "approvals" && !isOperator) {
        setActiveTab("orders");
      } else {
        setActiveTab(requestedTab);
      }
    }
  }, [requestedTabNonce, requestedTab, isOperator]);

  async function handlePassphraseSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const authMode = proAuthStatus?.has_account ? "unlock" : "setup";
    const ok = await onUnlockOrSetupPro(passphrase, authMode);
    if (ok) {
      setPassphrase("");
    }
  }

  useEffect(() => {
    if (!isOperator && proOverview?.account) {
      if (proOverview.account.default_pool_url) {
        setOrderPoolUrl(proOverview.account.default_pool_url);
      }
      if (proOverview.account.default_worker && !orderWorker) {
        setOrderWorker(proOverview.account.default_worker);
      }
    }
  }, [isOperator, proOverview, orderWorker]);

  useEffect(() => {
    if (prefillNonce > 0) {
      setActiveTab("orders");
      const nextBid = prefillBidUsd ?? targetBidUsdThDay;
      if (nextBid !== null && Number.isFinite(nextBid) && nextBid > 0) {
        setOrderPriceUsd(nextBid.toFixed(2));
      }
      const nextSpeed = prefillSpeedThs ?? requiredHashrateThs;
      if (nextSpeed !== null && Number.isFinite(nextSpeed) && nextSpeed > 0) {
        setOrderSpeedThs(String(Math.max(1, Math.round(nextSpeed))));
      }
      setOrderCurrency(prefillAsset);
    }
  }, [prefillNonce, prefillBidUsd, prefillSpeedThs, prefillAsset, targetBidUsdThDay, requiredHashrateThs]);

  const fetchAdminLedger = useCallback(async () => {
    if (!adminCodeSession) return;
    setAdminLedgerLoading(true);
    setAdminLedgerError(null);
    try {
      const res = await fetch("/api/v1/admin/tidehash/ledger?limit=25", {
        headers: { "x-admin-code": adminCodeSession },
        cache: "no-store",
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setAdminLedgerError(
          typeof body.error === "string" ? body.error : `Ledger failed (${res.status}).`
        );
        return;
      }
      setAdminLedger(Array.isArray(body.entries) ? (body.entries as PartnerLedgerEntry[]) : []);
    } catch (err) {
      setAdminLedgerError(err instanceof Error ? err.message : "Unable to reach ledger endpoint.");
    } finally {
      setAdminLedgerLoading(false);
    }
  }, [adminCodeSession]);

  const fetchAdminApprovals = useCallback(async () => {
    if (!adminCodeSession) return;
    setApprovalsLoading(true);
    try {
      const [invRes, depRes] = await Promise.all([
        fetch("/api/v1/admin/tidehash/invoices?status=all", {
          headers: { "x-admin-code": adminCodeSession },
          cache: "no-store",
        }),
        fetch("/api/v1/admin/tidehash/deposits?status=all", {
          headers: { "x-admin-code": adminCodeSession },
          cache: "no-store",
        }),
      ]);
      const [invBody, depBody] = await Promise.all([
        invRes.json().catch(() => ({})) as Promise<Record<string, unknown>>,
        depRes.json().catch(() => ({})) as Promise<Record<string, unknown>>,
      ]);
      setApprovalsSchemaReady(
        invBody.schema_ready !== false && depBody.schema_ready !== false
      );
      if (invRes.ok) {
        setAdminInvoices(
          Array.isArray(invBody.invoices) ? (invBody.invoices as ProOrderInvoiceRecord[]) : []
        );
      }
      if (depRes.ok) {
        setAdminDeposits(
          Array.isArray(depBody.deposits) ? (depBody.deposits as ProExecutionDepositRecord[]) : []
        );
      }
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Approval queue unavailable",
        detail: err instanceof Error ? err.message : "Unable to load pending approvals.",
      });
    } finally {
      setApprovalsLoading(false);
    }
  }, [adminCodeSession]);

  useEffect(() => {
    if (!expanded) return;
    if (isOperator) {
      if (!adminOverview && !adminLoading && !adminOverviewAttemptedRef.current) {
        adminOverviewAttemptedRef.current = true;
        void onRefreshAdminOverview();
      }
      if (adminInvoices === null && !approvalsLoading && !adminApprovalsAttemptedRef.current) {
        adminApprovalsAttemptedRef.current = true;
        void fetchAdminApprovals();
      }
    } else if (proExecutionToken && !proOverview && !proLoading && !proOverviewAttemptedRef.current) {
      proOverviewAttemptedRef.current = true;
      void onRefreshProOverview();
    }
  }, [
    expanded,
    isOperator,
    adminOverview,
    adminLoading,
    onRefreshAdminOverview,
    adminInvoices,
    approvalsLoading,
    fetchAdminApprovals,
    proExecutionToken,
    proOverview,
    proLoading,
    onRefreshProOverview,
  ]);

  useEffect(() => {
    if (
      expanded &&
      isOperator &&
      activeTab === "ledger" &&
      adminLedger === null &&
      !adminLedgerLoading &&
      !adminLedgerAttemptedRef.current
    ) {
      adminLedgerAttemptedRef.current = true;
      void fetchAdminLedger();
    }
  }, [expanded, isOperator, activeTab, adminLedger, adminLedgerLoading, fetchAdminLedger]);

  function handleToggleNewOrder() {
    const next = !newOrderOpen;
    if (next) {
      if (targetBidUsdThDay !== null && Number.isFinite(targetBidUsdThDay) && targetBidUsdThDay > 0) {
        setOrderPriceUsd(targetBidUsdThDay.toFixed(2));
      }
      if (requiredHashrateThs > 0) {
        setOrderSpeedThs(Math.max(1, Math.round(requiredHashrateThs)).toString());
      }
    }
    onNewOrderOpenChange(next);
  }

  async function handleRefreshAll() {
    setNotice(null);
    if (isOperator) {
      await Promise.all([
        onRefreshAdminOverview(),
        fetchAdminApprovals(),
        activeTab === "ledger" ? fetchAdminLedger() : Promise.resolve(),
      ]);
    } else if (proExecutionToken) {
      await onRefreshProOverview();
    }
  }

  async function handlePreviewCancel(orderId: string) {
    setCancelBusyId(orderId);
    setNotice(null);
    try {
      const endpoint = isOperator
        ? `/api/v1/admin/tidehash/orders/${encodeURIComponent(orderId)}/cancel?dry_run=1`
        : `/api/v1/pro/execution/orders/${encodeURIComponent(orderId)}/cancel?dry_run=1`;

      const headers: Record<string, string> = {
        "Idempotency-Key": makeClientIdempotencyKey("preview"),
      };
      if (isOperator && adminCodeSession) {
        headers["x-admin-code"] = adminCodeSession;
      } else if (proExecutionToken) {
        headers["Authorization"] = `Bearer ${proExecutionToken}`;
      }

      const res = await fetch(endpoint, { method: "POST", headers, cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setNotice(mapApiErrorToNotice(res.status, body, `Cancel preview failed (${res.status}).`));
        return;
      }
      setCancelPreviews((prev) => ({
        ...prev,
        [orderId]: body as unknown as PartnerCancelPreview,
      }));
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Preview failed",
        detail: err instanceof Error ? err.message : "Unable to preview cancel refund.",
      });
    } finally {
      setCancelBusyId(null);
    }
  }

  async function handleConfirmCancel(orderId: string) {
    setCancelBusyId(orderId);
    setNotice(null);
    try {
      const endpoint = isOperator
        ? `/api/v1/admin/tidehash/orders/${encodeURIComponent(orderId)}/cancel`
        : `/api/v1/pro/execution/orders/${encodeURIComponent(orderId)}/cancel`;

      const headers: Record<string, string> = {
        "Idempotency-Key": makeClientIdempotencyKey("cancel"),
        "Content-Type": "application/json",
      };
      if (isOperator && adminCodeSession) {
        headers["x-admin-code"] = adminCodeSession;
      } else if (proExecutionToken) {
        headers["Authorization"] = `Bearer ${proExecutionToken}`;
      }

      const res = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({ reason: isOperator ? "operator_cancelled" : "user_cancelled" }),
        cache: "no-store",
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setNotice(mapApiErrorToNotice(res.status, body, `Cancel failed (${res.status}).`));
        return;
      }
      const cancelled = body as unknown as PartnerCancelPreview & {
        credited_to_balance_usd?: number;
        refund_owed_usd?: number;
      };
      setCancelPreviews((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
      setNotice({
        tone: "success",
        title: `Order #${orderId} cancelled`,
        detail:
          cancelled.credited_to_balance_usd && cancelled.credited_to_balance_usd > 0
            ? `Credited ${formatMoney(cancelled.credited_to_balance_usd)} back to prepaid balance.`
            : cancelled.refund_owed_usd && cancelled.refund_owed_usd > 0
              ? `Direct refund of ${formatMoney(cancelled.refund_owed_usd)} queued to your XBT address.`
              : cancelled.refundable_usd !== null
                ? `Estimated refund: ${formatMoney(cancelled.refundable_usd)}`
                : undefined,
      });
      if (isOperator) {
        await onRefreshAdminOverview();
      } else {
        await onRefreshProOverview();
      }
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Cancel failed",
        detail: err instanceof Error ? err.message : "Unable to cancel order.",
      });
    } finally {
      setCancelBusyId(null);
    }
  }

  function handleDismissPreview(orderId: string) {
    setCancelPreviews((prev) => {
      const next = { ...prev };
      delete next[orderId];
      return next;
    });
  }

  async function handleCreateOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const price = Number(orderPriceUsd);
    const speed = Number(orderSpeedThs);
    const hours = Number(orderDurationHours);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(speed) || speed <= 0) {
      setNotice({
        tone: "warn",
        title: "Invalid order parameters",
        detail: "Enter positive USD/TH/d bid price and TH/s speed.",
      });
      return;
    }

    setSubmittingOrder(true);
    setNotice(null);
    try {
      const endpoint = isOperator ? "/api/v1/admin/tidehash/orders" : "/api/v1/pro/execution/orders";
      const headers: Record<string, string> = {
        "Idempotency-Key": makeClientIdempotencyKey("order"),
        "Content-Type": "application/json",
      };
      if (isOperator && adminCodeSession) {
        headers["x-admin-code"] = adminCodeSession;
      } else if (proExecutionToken) {
        headers["Authorization"] = `Bearer ${proExecutionToken}`;
      }

      const res = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          price_usd_th_day: price,
          speed_ths: speed,
          ...(Number.isFinite(hours) && hours > 0 ? { duration_hours: hours } : {}),
          ...(orderPoolUrl.trim() ? { pool_url: orderPoolUrl.trim() } : {}),
          ...(orderWorker.trim() ? { worker: orderWorker.trim() } : {}),
          ...(isOperator ? {} : { source: "custom", payment_mode: orderPaymentMode }),
        }),
        cache: "no-store",
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setNotice(mapApiErrorToNotice(res.status, body, `Order request failed (${res.status}).`));
        return;
      }

      if (isOperator) {
        const created = body as unknown as PartnerOrderSummary;
        setNotice({
          tone: created.state === "running" ? "success" : "info",
          title: `Order #${created.id} submitted (${created.state})`,
          detail: created.status_reason ?? undefined,
        });
        onNewOrderOpenChange(false);
        await onRefreshAdminOverview();
      } else {
        const invoice = body.invoice as ProOrderInvoiceRecord | undefined;
        const dispatched = body.dispatched_order as PartnerOrderSummary | undefined;
        onNewOrderOpenChange(false);
        await onRefreshProOverview();
        if (dispatched) {
          setNotice({
            tone: "success",
            title: `Order #${dispatched.id} dispatched instantly (${dispatched.state})`,
            detail: `Debited from prepaid balance.`,
          });
        } else if (invoice) {
          setNotice({
            tone: "info",
            title: `Pay-Per-Order invoice #${invoice.id.slice(0, 8)} locked (${formatMoney(invoice.total_usd)})`,
            detail: `Complete ${orderCurrency} payment below to dispatch.`,
          });
          onSelectInvoice(invoice, orderCurrency);
        }
      }
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Order request failed",
        detail: err instanceof Error ? err.message : "Unable to submit order.",
      });
    } finally {
      setSubmittingOrder(false);
    }
  }

  async function handleAdminTopupSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(topupAmountUsd);
    if (
      !Number.isFinite(amount) ||
      amount < TIDEHASH_TOPUP_MIN_USD ||
      amount > TIDEHASH_TOPUP_MAX_USD
    ) {
      setNotice({
        tone: "warn",
        title: "Invalid top-up amount",
        detail: `Enter a USD top-up amount between $${TIDEHASH_TOPUP_MIN_USD} and $${TIDEHASH_TOPUP_MAX_USD.toLocaleString("en-US")}.`,
      });
      return;
    }
    setNotice(null);
    await onRequestAdminTopup(amount, topupPayMethod);
    await fetchAdminLedger();
  }

  async function handleCheckTopupSettlement() {
    if (!adminTopupInvoice) {
      await handleRefreshAll();
      return;
    }
    if (onCheckAdminTopupSettlement) {
      const result = await onCheckAdminTopupSettlement(
        adminTopupInvoice.invoice_id ?? adminTopupInvoice.id
      );
      if (result) {
        setNotice({
          tone: result.settled ? "success" : "info",
          title: result.settled ? "Top-up settled" : "Awaiting settlement",
          detail: result.message,
        });
      }
      await fetchAdminLedger();
      return;
    }
    await handleRefreshAll();
  }

  async function handleReviewInvoice(
    invoiceId: string,
    decision: "verify_and_dispatch" | "reject" | "mark_refunded"
  ) {
    if (!adminCodeSession) return;
    setReviewingId(invoiceId);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/v1/admin/tidehash/invoices/${encodeURIComponent(invoiceId)}/review`,
        {
          method: "POST",
          headers: {
            "x-admin-code": adminCodeSession,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ decision }),
          cache: "no-store",
        }
      );
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setNotice(mapApiErrorToNotice(res.status, body, `Invoice action failed (${res.status}).`));
        return;
      }
      const dispatched = body.dispatched_order as PartnerOrderSummary | undefined;
      setNotice({
        tone: decision === "reject" ? "info" : "success",
        title:
          decision === "verify_and_dispatch"
            ? `Payment verified & dispatched (#${dispatched?.id ?? "ok"})`
            : decision === "mark_refunded"
              ? "Marked refunded"
              : "Invoice rejected",
      });
      await Promise.all([fetchAdminApprovals(), onRefreshAdminOverview()]);
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Review failed",
        detail: err instanceof Error ? err.message : "Unable to update invoice.",
      });
    } finally {
      setReviewingId(null);
    }
  }

  async function handleReviewDeposit(depositId: string, decision: "credit" | "reject") {
    if (!adminCodeSession) return;
    setReviewingId(depositId);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/v1/admin/tidehash/deposits/${encodeURIComponent(depositId)}/review`,
        {
          method: "POST",
          headers: {
            "x-admin-code": adminCodeSession,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ decision }),
          cache: "no-store",
        }
      );
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setNotice(mapApiErrorToNotice(res.status, body, `Deposit review failed (${res.status}).`));
        return;
      }
      setNotice({
        tone: decision === "credit" ? "success" : "info",
        title: decision === "credit" ? "Prepaid deposit verified & credited" : "Deposit rejected",
        detail:
          decision === "credit" && typeof body.new_balance_usd === "number"
            ? `User prepaid balance updated to ${formatMoney(body.new_balance_usd)} (max $${MAX_PREPAID_BALANCE_USD}).`
            : undefined,
      });
      await fetchAdminApprovals();
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Deposit review failed",
        detail: err instanceof Error ? err.message : "Unable to update deposit.",
      });
    } finally {
      setReviewingId(null);
    }
  }

  const isLoading = isOperator ? adminLoading : proLoading;
  const orders: PartnerOrderSummary[] = isOperator
    ? adminOverview?.orders ?? []
    : proOverview?.orders ?? [];
  const runningCount = orders.filter((o) => o.state === "running").length;
  const queuedCount = orders.filter((o) => o.state === "queued").length;
  const lowBidCount = orders.filter((o) => o.state === "bid_too_low").length;

  const prepaidBalanceUsd = proOverview?.account?.balance_usd ?? 0;
  const proDailyRemainingUsd = proOverview?.account?.daily_remaining_usd ?? MAX_ORDER_USD;

  const capUsd = adminOverview?.balance?.daily_cap_usd ?? 500;
  const remainingUsd = adminOverview?.balance?.daily_remaining_usd ?? null;
  const spentPct =
    remainingUsd !== null && capUsd > 0
      ? Math.min(100, Math.max(0, ((capUsd - remainingUsd) / capUsd) * 100))
      : 0;

  const fetchedAt = isOperator ? adminOverview?.fetched_at : proOverview?.fetched_at;
  const apiConfigured = isOperator
    ? adminOverview?.configured ?? null
    : proOverview?.configured ?? proAuthStatus?.tidehash_configured ?? null;

  const pendingInvoiceApprovals = (adminInvoices ?? []).filter(
    (i) => i.status === "payment_submitted" || (i.status === "cancelled" && i.refund_owed_usd > 0)
  );
  const pendingDepositApprovals = (adminDeposits ?? []).filter((d) => d.status === "pending");
  const totalPendingApprovals = pendingInvoiceApprovals.length + pendingDepositApprovals.length;

  const estOrderCostUsd = computeOrderEstimatedCostUsd(
    Number(orderPriceUsd),
    Number(orderSpeedThs),
    Number(orderDurationHours) || 24
  );
  const exceedsProOrderCap =
    !isOperator &&
    estOrderCostUsd !== null &&
    (estOrderCostUsd > MAX_ORDER_USD || estOrderCostUsd > proDailyRemainingUsd);
  const canPayOrderFromPrepaid =
    !isOperator &&
    estOrderCostUsd !== null &&
    estOrderCostUsd > 0 &&
    prepaidBalanceUsd >= estOrderCostUsd;

  const proUnpaidInvoices = (proOverview?.invoices ?? []).filter(
    (i) => i.status === "awaiting_payment" || i.status === "payment_submitted"
  );

  const ledgerEntries = isOperator ? adminLedger : proOverview?.ledger ?? [];

  const tabs: Array<{ id: DeskTab; label: string; count?: number }> = isOperator
    ? [
        { id: "orders", label: "Orders" },
        { id: "approvals", label: "Pending Approvals", count: totalPendingApprovals },
        { id: "ledger", label: "Balance & Ledger" },
      ]
    : [
        { id: "orders", label: "Orders & Invoices", count: proUnpaidInvoices.length },
        { id: "ledger", label: "Prepaid Balance ($500 max)" },
      ];

  const numericBidUsd = Number(orderPriceUsd);
  const validBidUsd = Number.isFinite(numericBidUsd) && numericBidUsd > 0 ? numericBidUsd : null;
  const displayedBidValue =
    validBidUsd === null
      ? orderPriceUsd
      : orderCurrency === "BTC" && btcUsd && btcUsd > 0
        ? (validBidUsd / btcUsd).toFixed(8)
        : orderCurrency === "XBT" && xbtUsd && xbtUsd > 0
          ? (validBidUsd / xbtUsd).toFixed(5)
          : orderPriceUsd;

  function handleBidInputChange(rawValue: string) {
    if (orderCurrency === "USDC") {
      setOrderPriceUsd(rawValue);
      return;
    }
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setOrderPriceUsd("");
      return;
    }
    if (orderCurrency === "BTC" && btcUsd && btcUsd > 0) {
      setOrderPriceUsd((parsed * btcUsd).toFixed(4));
    } else if (orderCurrency === "XBT" && xbtUsd && xbtUsd > 0) {
      setOrderPriceUsd((parsed * xbtUsd).toFixed(4));
    } else {
      setOrderPriceUsd(rawValue);
    }
  }

  function formatCostInOrderCurrency(usdAmount: number | null): string {
    if (usdAmount === null || !Number.isFinite(usdAmount)) return "—";
    if (orderCurrency === "BTC" && btcUsd && btcUsd > 0) {
      return `${(usdAmount / btcUsd).toFixed(6)} BTC (${formatMoney(usdAmount)})`;
    }
    if (orderCurrency === "XBT" && xbtUsd && xbtUsd > 0) {
      return `${(usdAmount / xbtUsd).toFixed(4)} XBT (${formatMoney(usdAmount)})`;
    }
    return `${formatMoney(usdAmount)} USDC`;
  }

  const liveMarketBasePrice = isOperator
    ? adminOverview?.market?.base_price_usd_th_day ?? null
    : proOverview?.market?.base_price_usd_th_day ?? null;
  const liveMarketAvailThs = isOperator
    ? adminOverview?.market?.available_ths ?? null
    : proOverview?.market?.available_ths ?? null;

  const needsProUnlock = !isOperator && !proExecutionToken;

  return (
    <section
      id="partner-execution-desk"
      aria-label="TideHash Execution and Balance Desk"
      className="mt-6 overflow-hidden rounded-2xl border border-hairline bg-surface-elevated shadow-subtle"
    >
      {/* Flat Streamlined Header Bar */}
      <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
              TideHash Execution Desk
            </h2>
            <span className="text-xs text-muted">
              {isOperator ? "Operator Mode" : "Pay-Per-Order or $500 Max Prepaid"}
            </span>
            {fetchedAt && (
              <>
                <span className="text-hairline-strong" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-[11px] text-muted tabular-nums">
                  {formatUtcTimestamp(fetchedAt)}
                </span>
              </>
            )}
          </div>
          <p className="mt-1 text-xs text-muted">
            {isOperator
              ? "Master TideHash balance, $500/day spend cap, Pro payment & deposit approvals, and dry-run cancel previews."
              : "Book custom or queued limit TideHash orders using Pay-Per-Order BTC/XBT/USDC invoices or a prepaid balance."}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {expanded && (
            <button
              id="partner-desk-refresh-btn"
              type="button"
              disabled={isLoading}
              onClick={() => void handleRefreshAll()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-surface-elevated px-3 py-2 text-xs font-medium whitespace-nowrap text-ink transition-colors hover:border-baton hover:text-baton disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          )}

          <button
            id="toggle-partner-desk-btn"
            type="button"
            aria-expanded={expanded}
            onClick={() => onExpandedChange(!expanded)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-canvas/60 px-3 py-2 text-xs font-medium whitespace-nowrap text-muted transition-colors hover:border-hairline-strong hover:text-ink"
          >
            <span>{expanded ? "Hide" : "Open Desk"}</span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-hairline">
          {apiConfigured === false && (
            <div
              id="partner-setup-status-banner"
              role="status"
              className="border-b border-status-maturing/25 bg-status-maturing/10 px-5 py-2.5 text-xs text-status-maturing sm:px-6"
            >
              <span className="font-semibold">Live API setup pending:</span>{" "}
              <span>
                Add your server-side TideHash Partner API key to secrets to activate live order
                dispatch and master balance telemetry.
              </span>
            </div>
          )}

          {!isOperator && proAuthStatus && !proAuthStatus.schema_ready && (
            <div
              role="status"
              className="border-b border-status-maturing/25 bg-status-maturing/10 px-5 py-2.5 text-xs text-status-maturing sm:px-6"
            >
              <span className="font-semibold">Database migration pending:</span> Apply{" "}
              <code className="font-mono">011_pro_execution_wallet.sql</code> in Supabase to enable
              self-serve Pro invoices and prepaid wallets.
            </div>
          )}

          {needsProUnlock ? (
            <form
              id="wallet-passphrase-form"
              onSubmit={handlePassphraseSubmit}
              className="px-5 py-6 sm:px-6"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="flex items-start gap-3">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-baton" aria-hidden="true" />
                  <div>
                    <div className="text-xs font-semibold text-ink">
                      {proAuthStatus?.has_account
                        ? "Unlock Execution Passphrase"
                        : "Set Execution Passphrase"}
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      Bound to{" "}
                      <span className="font-mono text-ink">
                        {verifiedAddress
                          ? `${verifiedAddress.slice(0, 12)}...${verifiedAddress.slice(-6)}`
                          : "your Pro XBT wallet"}
                      </span>
                      . Pay per order or fund a prepaid balance (pre-launch max: ${MAX_ORDER_USD}/day).
                    </p>
                  </div>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="flex min-w-[220px] flex-col gap-1">
                    <label
                      htmlFor="execution-passphrase-input"
                      className="sr-only"
                    >
                      Execution Passphrase
                    </label>
                    <input
                      id="execution-passphrase-input"
                      type="password"
                      autoComplete={proAuthStatus?.has_account ? "current-password" : "new-password"}
                      minLength={6}
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      placeholder="Passphrase (6+ characters)"
                      className="h-9 w-full rounded-lg border border-hairline bg-canvas px-3 text-xs text-ink focus:border-baton focus:bg-surface-elevated focus:outline-none"
                    />
                  </div>
                  <button
                    id="execution-passphrase-submit-btn"
                    type="submit"
                    disabled={proAuthBusy || passphrase.trim().length < 6}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-baton px-4 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-baton-hover disabled:opacity-50"
                  >
                    <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {proAuthBusy
                        ? "Verifying..."
                        : proAuthStatus?.has_account
                          ? "Unlock"
                          : "Activate"}
                    </span>
                  </button>
                </div>
              </div>
              {proAuthError && (
                <p className="mt-2.5 text-xs font-medium text-status-critical">{proAuthError}</p>
              )}
            </form>
          ) : (
            <>
              {/* Flat 4-Column Hairline Metric Strip */}
              <div className="grid grid-cols-2 divide-y divide-hairline border-b border-hairline bg-canvas/40 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
                <div className="px-5 py-4 sm:px-6">
                  <div className="text-xs font-medium text-muted">
                    {isOperator ? "Master Balance" : "Prepaid Balance"}
                  </div>
                  <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                    {isOperator
                      ? formatMoney(adminOverview?.balance?.balance_usd)
                      : formatMoney(proOverview?.account?.balance_usd)}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                    {isOperator
                      ? `${adminOverview?.balance?.currency ?? "USD"} prepaid account`
                      : proOverview && proOverview.account.pending_deposits_usd > 0
                        ? `${formatMoney(proOverview.account.pending_deposits_usd)} pending`
                        : "Ready for instant orders"}
                  </div>
                </div>

                <div className="px-5 py-4 sm:px-6">
                  {isOperator ? (
                    <>
                      <div className="flex items-center justify-between text-xs font-medium text-muted">
                        <span>Daily Cap Left</span>
                        <span className="font-mono text-[11px] tabular-nums">
                          {formatMoney(capUsd, 0)}/d
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                        {formatMoney(remainingUsd)}
                      </div>
                      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-surface">
                        <div
                          className={`h-full rounded-full transition-all ${
                            spentPct >= 90
                              ? "bg-status-critical"
                              : spentPct >= 70
                                ? "bg-status-maturing"
                                : "bg-baton"
                          }`}
                          style={{ width: `${spentPct}%` }}
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-xs font-medium text-muted">Available Today</div>
                      <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                        {formatMoney(proOverview?.account?.daily_remaining_usd)}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                        Pre-launch max: ${MAX_ORDER_USD}/day
                      </div>
                    </>
                  )}
                </div>

                <div className="px-5 py-4 sm:px-6">
                  <div className="text-xs font-medium text-muted">
                    {isOperator ? "Partner Orders" : "My TideHash Orders"}
                  </div>
                  <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                    {orders.length}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                    <span className="text-status-healthy">{runningCount} run</span> ·{" "}
                    <span className="text-status-maturing">{queuedCount} q</span> ·{" "}
                    <span className="text-status-critical">{lowBidCount} low</span>
                  </div>
                </div>

                <div className="px-5 py-4 sm:px-6">
                  <div className="text-xs font-medium text-muted">TideHash Base</div>
                  <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                    {liveMarketBasePrice != null ? `$${liveMarketBasePrice.toFixed(2)}` : "—"}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                    {liveMarketAvailThs != null
                      ? `${liveMarketAvailThs.toFixed(0)} TH avail`
                      : "$/TH/d live book"}
                  </div>
                </div>
              </div>

              <div className="p-5 sm:p-6">
                {(notice ?? externalNotice) && (() => {
                  const activeNotice = notice ?? externalNotice!;
                  return (
                    <div
                      role="alert"
                      className={`mb-4 rounded-lg border px-3.5 py-2.5 text-xs ${noticeClassName(activeNotice.tone)}`}
                    >
                      <span className="font-semibold">{activeNotice.title}</span>
                      {activeNotice.detail && (
                        <span className="ml-1.5 opacity-90">{activeNotice.detail}</span>
                      )}
                    </div>
                  );
                })()}

                {/* Segmented Tabs + New Order Trigger */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div
                    role="tablist"
                    aria-label="Execution Desk views"
                    className="inline-flex flex-wrap rounded-lg border border-hairline bg-surface p-0.5"
                  >
                    {tabs.map((tab) => (
                      <button
                        key={tab.id}
                        id={`partner-tab-${tab.id}`}
                        role="tab"
                        type="button"
                        aria-selected={activeTab === tab.id}
                        onClick={() => setActiveTab(tab.id)}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                          activeTab === tab.id
                            ? "bg-surface-elevated text-ink shadow-subtle"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        <span>{tab.label}</span>
                        {tab.count !== undefined && tab.count > 0 && (
                          <span className="font-mono text-[10px] font-semibold text-baton tabular-nums">
                            ({tab.count})
                          </span>
                        )}
                      </button>
                    ))}
                  </div>

                  {activeTab === "orders" && (
                    <button
                      id="partner-new-order-toggle-btn"
                      type="button"
                      onClick={handleToggleNewOrder}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-baton px-3.5 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-baton-hover"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{newOrderOpen ? "Close Form" : "New Order"}</span>
                    </button>
                  )}
                </div>

                {/* Tab: Orders (& Pro Unpaid Invoices) */}
                {activeTab === "orders" && (
                  <div className="mt-4 space-y-4">
                    {isOperator && adminOverview?.errors?.orders && (
                      <p className="rounded-lg border border-status-maturing/30 bg-status-maturing/10 px-3.5 py-2 text-xs text-status-maturing">
                        Orders feed warning: {adminOverview.errors.orders}
                      </p>
                    )}

                    {newOrderOpen && (
                      <form
                        id="partner-new-order-form"
                        onSubmit={handleCreateOrder}
                        className="rounded-xl border border-hairline bg-canvas/70 p-4 space-y-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="text-xs font-semibold text-ink">
                              {isOperator
                                ? "Place Prepaid TideHash Order (draws from $500/d cap)"
                                : "Place Custom or Limit TideHash Order ($500 max)"}
                            </span>
                            <div
                              role="group"
                              aria-label="Custom order currency denomination"
                              className="inline-flex rounded-lg border border-hairline bg-surface p-0.5"
                            >
                              {ORDER_CURRENCY_OPTIONS.map((asset) => {
                                const unavailable =
                                  (asset === "BTC" && (!btcUsd || btcUsd <= 0)) ||
                                  (asset === "XBT" && (!xbtUsd || xbtUsd <= 0));
                                return (
                                  <button
                                    key={asset}
                                    id={`desk-order-currency-${asset.toLowerCase()}`}
                                    type="button"
                                    disabled={unavailable}
                                    onClick={() => setOrderCurrency(asset)}
                                    className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-medium transition-colors disabled:opacity-40 ${
                                      orderCurrency === asset
                                        ? "bg-surface-elevated text-ink shadow-subtle"
                                        : "text-muted hover:text-ink"
                                    }`}
                                  >
                                    {asset}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                          {estOrderCostUsd !== null && (
                            <span className="font-mono text-xs text-muted tabular-nums">
                              Est. Total:{" "}
                              <span
                                className={`font-semibold ${
                                  exceedsProOrderCap ? "text-status-critical" : "text-ink"
                                }`}
                              >
                                {formatCostInOrderCurrency(estOrderCostUsd)}
                              </span>
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(135px,1fr)_minmax(105px,0.8fr)_minmax(105px,0.8fr)_minmax(280px,2.2fr)_minmax(190px,1.5fr)]">
                          <div className="flex flex-col gap-1.5">
                            <label
                              htmlFor="th-order-price"
                              className="block text-xs font-medium text-muted"
                            >
                              {orderCurrency === "BTC"
                                ? "Bid (BTC/TH/d)"
                                : orderCurrency === "XBT"
                                  ? "Bid (XBT/TH/d)"
                                  : "Bid ($/TH/d)"}
                            </label>
                            <input
                              id="th-order-price"
                              type="number"
                              step={
                                orderCurrency === "BTC"
                                  ? "0.0000001"
                                  : orderCurrency === "XBT"
                                    ? "0.0001"
                                    : "0.01"
                              }
                              min="0"
                              value={displayedBidValue}
                              onChange={(e) => handleBidInputChange(e.target.value)}
                              className="h-9 w-full rounded-lg border border-hairline bg-surface-elevated px-3 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
                            />
                            {validBidUsd !== null && (
                              <span className="font-mono text-[10px] text-muted tabular-nums">
                                {orderCurrency === "USDC" && btcUsd && btcUsd > 0
                                  ? `${Math.round((validBidUsd / btcUsd) * 100_000_000).toLocaleString("en-US")} sats/TH/d`
                                  : `$${validBidUsd.toFixed(2)}/TH/d${
                                      orderCurrency === "BTC" && btcUsd && btcUsd > 0
                                        ? ` · ${Math.round((validBidUsd / btcUsd) * 100_000_000).toLocaleString("en-US")} sats`
                                        : ""
                                    }`}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <label
                              htmlFor="th-order-speed"
                              className="block text-xs font-medium text-muted"
                            >
                              Speed (TH/s)
                            </label>
                            <input
                              id="th-order-speed"
                              type="number"
                              step="1"
                              min="1"
                              value={orderSpeedThs}
                              onChange={(e) => setOrderSpeedThs(e.target.value)}
                              className="h-9 w-full rounded-lg border border-hairline bg-surface-elevated px-3 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
                            />
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <label
                              htmlFor="th-order-hours"
                              className="block text-xs font-medium text-muted"
                            >
                              Duration (h)
                            </label>
                            <input
                              id="th-order-hours"
                              type="number"
                              step="1"
                              min="1"
                              value={orderDurationHours}
                              onChange={(e) => setOrderDurationHours(e.target.value)}
                              className="h-9 w-full rounded-lg border border-hairline bg-surface-elevated px-3 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
                            />
                          </div>

                          <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-1">
                            <label
                              htmlFor="th-order-pool"
                              className="block text-xs font-medium text-muted"
                            >
                              Pool URL (DATUM)
                            </label>
                            <input
                              id="th-order-pool"
                              type="text"
                              value={orderPoolUrl}
                              onChange={(e) => setOrderPoolUrl(e.target.value)}
                              className="h-9 w-full rounded-lg border border-hairline bg-surface-elevated px-3 font-mono text-xs text-ink focus:border-baton focus:outline-none"
                            />
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <label
                              htmlFor="th-order-worker"
                              className="block text-xs font-medium text-muted"
                            >
                              Worker
                            </label>
                            <input
                              id="th-order-worker"
                              type="text"
                              placeholder={ARC_POOL_CONFIG.WORKER_FORMAT}
                              value={orderWorker}
                              onChange={(e) => setOrderWorker(e.target.value)}
                              className="h-9 w-full rounded-lg border border-hairline bg-surface-elevated px-3 font-mono text-xs text-ink focus:border-baton focus:outline-none"
                            />
                          </div>
                        </div>

                        {/* Dual Funding Selector for Pro users */}
                        {!isOperator && (
                          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-medium text-muted">Payment Method:</span>
                              <div className="inline-flex rounded-lg border border-hairline bg-surface p-0.5">
                                <button
                                  type="button"
                                  disabled={!canPayOrderFromPrepaid}
                                  onClick={() => setOrderPaymentMode("prepaid_balance")}
                                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 ${
                                    orderPaymentMode === "prepaid_balance" && canPayOrderFromPrepaid
                                      ? "bg-surface-elevated text-ink shadow-subtle"
                                      : "text-muted hover:text-ink"
                                  }`}
                                >
                                  Prepaid Balance (
                                  {orderCurrency === "BTC" && btcUsd && btcUsd > 0
                                    ? `${(prepaidBalanceUsd / btcUsd).toFixed(5)} BTC`
                                    : orderCurrency === "XBT" && xbtUsd && xbtUsd > 0
                                      ? `${(prepaidBalanceUsd / xbtUsd).toFixed(3)} XBT`
                                      : formatMoney(prepaidBalanceUsd)}{" "}
                                  · Instant)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setOrderPaymentMode("pay_per_order")}
                                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                                    orderPaymentMode === "pay_per_order" || !canPayOrderFromPrepaid
                                      ? "bg-surface-elevated text-ink shadow-subtle"
                                      : "text-muted hover:text-ink"
                                  }`}
                                >
                                  Pay-Per-Order ({orderCurrency})
                                </button>
                              </div>
                            </div>

                            {exceedsProOrderCap && (
                              <span className="text-xs font-medium text-status-critical">
                                Exceeds ${Math.min(MAX_ORDER_USD, proDailyRemainingUsd).toFixed(2)}{" "}
                                remaining cap — reduce TH/s or hours.
                              </span>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline pt-3">
                          <button
                            type="button"
                            onClick={() => onNewOrderOpenChange(false)}
                            className="h-9 rounded-lg border border-hairline bg-surface-elevated px-3.5 text-xs font-medium text-muted hover:text-ink"
                          >
                            Cancel
                          </button>
                          <button
                            id="partner-submit-order-btn"
                            type="submit"
                            disabled={
                              submittingOrder ||
                              exceedsProOrderCap ||
                              (isOperator && apiConfigured === false) ||
                              (!isOperator &&
                                orderPaymentMode === "prepaid_balance" &&
                                (!canPayOrderFromPrepaid || apiConfigured === false))
                            }
                            className="h-9 rounded-lg bg-baton px-4 text-xs font-semibold text-white transition-colors hover:bg-baton-hover disabled:opacity-50"
                          >
                            {submittingOrder
                              ? "Submitting..."
                              : isOperator ||
                                  (orderPaymentMode === "prepaid_balance" && canPayOrderFromPrepaid)
                                ? "Dispatch Order"
                                : "Create Pay-Per-Order Invoice"}
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Pro Pending Pay-Per-Order Invoices Strip & Inline Checkout */}
                    {!isOperator && proUnpaidInvoices.length > 0 && (() => {
                      const activeInvoice =
                        (selectedInvoice &&
                          (proOverview?.invoices ?? []).find((i) => i.id === selectedInvoice.id)) ||
                        selectedInvoice ||
                        proUnpaidInvoices.find((i) => i.status === "awaiting_payment") ||
                        null;
                      return (
                        <div className="space-y-3">
                          <div className="rounded-xl border border-hairline bg-canvas/60 p-3.5 space-y-2">
                            <div className="text-xs font-semibold text-ink">
                              Pending Pay-Per-Order Invoices
                            </div>
                            <div className="divide-y divide-hairline">
                              {proUnpaidInvoices.map((inv) => (
                                <div
                                  key={inv.id}
                                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                                >
                                  <div className="font-mono text-[11px] tabular-nums">
                                    <span className="font-semibold text-ink">
                                      #{inv.id.slice(0, 8)}
                                    </span>{" "}
                                    · {formatMoney(inv.total_usd)} ({inv.speed_ths} TH/s @ $
                                    {inv.price_usd_th_day.toFixed(2)}/TH/d · {inv.duration_hours}h)
                                    <span className="ml-2 capitalize text-status-maturing">
                                      · {inv.status.replace(/_/g, " ")}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => onSelectInvoice(inv)}
                                      className="rounded-md bg-baton px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-baton-hover"
                                    >
                                      {inv.status === "awaiting_payment" ? "Pay Now" : "View TXID"}
                                    </button>
                                    {inv.status === "awaiting_payment" && (
                                      <button
                                        type="button"
                                        onClick={() => void onCancelUnpaidInvoice(inv.id)}
                                        className="rounded-md border border-hairline bg-surface-elevated px-2 py-1 text-[11px] text-muted hover:text-status-critical"
                                      >
                                        Void
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>

                          {activeInvoice && (
                            <OrderInvoicePaymentCard
                              invoice={activeInvoice}
                              btcUsd={btcUsd}
                              xbtUsd={xbtUsd}
                              defaultAsset={preferredAsset}
                              depositAddresses={
                                proOverview?.deposit_addresses ?? {
                                  BTC: null,
                                  XBT: null,
                                  USDC: null,
                                  USDC_NETWORK: "Base / Ethereum / Solana",
                                }
                              }
                              submitting={submittingInvoicePayment}
                              onSubmitPaymentTxid={async (payload) => {
                                setSubmittingInvoicePayment(true);
                                try {
                                  return await onSubmitInvoicePayment(payload);
                                } finally {
                                  setSubmittingInvoicePayment(false);
                                }
                              }}
                              onCancelInvoice={
                                activeInvoice.status === "awaiting_payment"
                                  ? async (id) => {
                                      await onCancelUnpaidInvoice(id);
                                      onSelectInvoice(null);
                                    }
                                  : undefined
                              }
                            />
                          )}
                        </div>
                      );
                    })()}

                    {/* Dispatched / Active TideHash Orders Table */}
                    {isLoading && orders.length === 0 ? (
                      <div className="border-y border-hairline py-8 text-center text-xs text-muted">
                        Loading execution desk telemetry...
                      </div>
                    ) : orders.length === 0 ? (
                      <div className="border-y border-hairline py-8 text-center text-xs text-muted">
                        {isOperator
                          ? "No active, queued, or recent partner orders returned."
                          : "No dispatched TideHash orders yet."}
                      </div>
                    ) : (
                      <div className="overflow-x-auto border-y border-hairline">
                        <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-hairline bg-surface/50 text-muted">
                              <th className="py-2.5 pr-3 pl-2 font-medium">Order</th>
                              <th className="px-3 py-2.5 font-medium">State</th>
                              <th className="px-3 py-2.5 text-right font-medium">Bid ($/TH/d)</th>
                              <th className="px-3 py-2.5 text-right font-medium">Speed (TH/s)</th>
                              <th className="px-3 py-2.5 text-right font-medium">Rem. TH-d</th>
                              <th className="px-3 py-2.5 text-right font-medium">ETA</th>
                              <th className="py-2.5 pr-2 pl-3 text-right font-medium">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {orders.map((order) => {
                              const preview = cancelPreviews[order.id];
                              const isBusy = cancelBusyId === order.id;
                              const cancellable =
                                order.state !== "finished" && order.state !== "cancelled";
                              return (
                                <tr
                                  key={order.id}
                                  className="border-b border-hairline/70 last:border-b-0 hover:bg-surface/40"
                                >
                                  <td className="py-3 pr-3 pl-2 font-mono font-semibold text-ink">
                                    <div>#{order.id}</div>
                                    {order.status_reason && (
                                      <div className="mt-0.5 font-sans text-[10px] font-normal text-muted">
                                        {order.status_reason}
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3 py-3">
                                    <span
                                      className={`inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold ${orderStateTextClass(order.state)}`}
                                    >
                                      <span
                                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${orderStateDotClass(order.state)}`}
                                        aria-hidden="true"
                                      />
                                      <span>{order.state}</span>
                                    </span>
                                  </td>
                                  <td className="px-3 py-3 text-right font-mono text-ink tabular-nums">
                                    {formatMoney(order.price_usd_th_day)}
                                  </td>
                                  <td className="px-3 py-3 text-right font-mono text-ink tabular-nums">
                                    {order.speed_ths !== null ? order.speed_ths.toFixed(1) : "—"}
                                  </td>
                                  <td className="px-3 py-3 text-right font-mono text-ink tabular-nums">
                                    {order.remaining_th_days !== null
                                      ? order.remaining_th_days.toFixed(2)
                                      : "—"}
                                  </td>
                                  <td className="px-3 py-3 text-right font-mono text-muted tabular-nums">
                                    {order.eta_hours !== null
                                      ? `${order.eta_hours.toFixed(1)}h`
                                      : "—"}
                                  </td>
                                  <td className="py-3 pr-2 pl-3 text-right">
                                    {preview ? (
                                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                        <span className="font-mono text-[11px] font-medium text-status-maturing tabular-nums">
                                          Refund {formatMoney(preview.refundable_usd)}
                                        </span>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => void handleConfirmCancel(order.id)}
                                          className="rounded-md bg-status-critical px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                                        >
                                          Confirm Cancel
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => handleDismissPreview(order.id)}
                                          className="rounded-md border border-hairline bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-muted hover:text-ink"
                                        >
                                          Dismiss
                                        </button>
                                      </div>
                                    ) : cancellable ? (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handlePreviewCancel(order.id)}
                                        className="rounded-md border border-hairline bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-status-critical hover:text-status-critical disabled:opacity-50"
                                      >
                                        {isBusy ? "Checking..." : "Preview Cancel"}
                                      </button>
                                    ) : (
                                      <span className="text-[11px] text-muted">—</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* Tab: Operator Unified Pending Approvals (Pay-Per-Order Verify & Dispatch + Prepaid Deposits Verify & Credit) */}
                {isOperator && activeTab === "approvals" && (
                  <div className="mt-4 space-y-5">
                    {!approvalsSchemaReady ? (
                      <div className="rounded-lg border border-status-maturing/30 bg-status-maturing/10 px-4 py-3 text-xs text-status-maturing">
                        Apply migration <code className="font-mono">011_pro_execution_wallet.sql</code>{" "}
                        in Supabase to review Pro Pay-Per-Order invoices and capped Prepaid deposits.
                      </div>
                    ) : (
                      <>
                        {/* Section 1: Pay-Per-Order Invoices (Verify Payment & Dispatch to TideHash) */}
                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-ink">
                            Pay-Per-Order Invoices ({pendingInvoiceApprovals.length} awaiting action)
                          </div>
                          {!adminInvoices || adminInvoices.length === 0 ? (
                            <div className="border-y border-hairline py-5 text-center text-xs text-muted">
                              No Pro Pay-Per-Order invoices yet.
                            </div>
                          ) : (
                            <div className="overflow-x-auto border-y border-hairline">
                              <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                                <thead>
                                  <tr className="border-b border-hairline bg-surface/50 text-muted">
                                    <th className="py-2 pr-3 pl-2 font-medium">Order Spec</th>
                                    <th className="px-3 py-2 font-medium">Pro Wallet</th>
                                    <th className="px-3 py-2 font-medium">Payment TXID</th>
                                    <th className="px-3 py-2 text-right font-medium">Total</th>
                                    <th className="px-3 py-2 font-medium">Status</th>
                                    <th className="py-2 pr-2 pl-3 text-right font-medium">Action</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {adminInvoices.map((inv) => {
                                    const busy = reviewingId === inv.id;
                                    return (
                                      <tr
                                        key={inv.id}
                                        className="border-b border-hairline/70 last:border-b-0"
                                      >
                                        <td className="py-2.5 pr-3 pl-2 font-mono text-[11px] tabular-nums">
                                          <div className="font-semibold text-ink">
                                            {inv.speed_ths} TH/s @ ${inv.price_usd_th_day.toFixed(2)}
                                          </div>
                                          <div className="text-[10px] text-muted">
                                            {inv.duration_hours}h ·{" "}
                                            {inv.payment_mode === "prepaid_balance"
                                              ? "Prepaid"
                                              : "Pay-Per-Order"}
                                          </div>
                                        </td>
                                        <td className="px-3 py-2.5 font-mono text-[11px] text-ink">
                                          {inv.xbt_address.slice(0, 10)}…{inv.xbt_address.slice(-6)}
                                        </td>
                                        <td className="px-3 py-2.5 font-mono text-[11px]">
                                          {inv.txid ? (
                                            <>
                                              <div className="font-semibold text-ink tabular-nums">
                                                {inv.expected_asset_amount} {inv.asset}
                                              </div>
                                              <div className="max-w-[180px] truncate text-[10px] text-muted">
                                                {inv.txid}
                                              </div>
                                            </>
                                          ) : (
                                            <span className="text-muted">
                                              {inv.payment_mode === "prepaid_balance"
                                                ? "Debited from prepaid"
                                                : "Awaiting TXID"}
                                            </span>
                                          )}
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-ink tabular-nums">
                                          {formatMoney(inv.total_usd)}
                                        </td>
                                        <td className="px-3 py-2.5 font-mono text-[11px] capitalize text-muted">
                                          {inv.status.replace(/_/g, " ")}
                                          {inv.refund_owed_usd > 0 && inv.status === "cancelled" && (
                                            <div className="text-[10px] text-status-maturing">
                                              Owed {formatMoney(inv.refund_owed_usd)}
                                            </div>
                                          )}
                                        </td>
                                        <td className="py-2.5 pr-2 pl-3 text-right">
                                          {inv.status === "payment_submitted" ? (
                                            <div className="inline-flex items-center gap-1.5">
                                              <button
                                                type="button"
                                                disabled={busy || apiConfigured === false}
                                                onClick={() =>
                                                  void handleReviewInvoice(
                                                    inv.id,
                                                    "verify_and_dispatch"
                                                  )
                                                }
                                                className="inline-flex items-center gap-1 rounded-md bg-status-healthy px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                                              >
                                                <Check className="h-3 w-3" aria-hidden="true" />
                                                <span>Verify &amp; Dispatch</span>
                                              </button>
                                              <button
                                                type="button"
                                                disabled={busy}
                                                onClick={() =>
                                                  void handleReviewInvoice(inv.id, "reject")
                                                }
                                                className="inline-flex items-center gap-1 rounded-md border border-hairline bg-surface-elevated px-2 py-1 text-[11px] text-muted hover:text-status-critical disabled:opacity-50"
                                              >
                                                <XCircle className="h-3 w-3" aria-hidden="true" />
                                                <span>Reject</span>
                                              </button>
                                            </div>
                                          ) : inv.status === "cancelled" &&
                                            inv.refund_owed_usd > 0 ? (
                                            <button
                                              type="button"
                                              disabled={busy}
                                              onClick={() =>
                                                void handleReviewInvoice(inv.id, "mark_refunded")
                                              }
                                              className="rounded-md border border-status-maturing/40 bg-status-maturing/10 px-2.5 py-1 text-[11px] font-semibold text-status-maturing"
                                            >
                                              Mark Refunded
                                            </button>
                                          ) : (
                                            <span className="font-mono text-[10px] text-muted">
                                              {inv.tidehash_order_id
                                                ? `#${inv.tidehash_order_id}`
                                                : "—"}
                                            </span>
                                          )}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>

                        {/* Section 2: Capped Prepaid Balance Top-Up Deposits ($500 Max) */}
                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-ink">
                            Prepaid Balance Deposits ($500 max · {pendingDepositApprovals.length}{" "}
                            pending)
                          </div>
                          {!adminDeposits || adminDeposits.length === 0 ? (
                            <div className="border-y border-hairline py-5 text-center text-xs text-muted">
                              No Pro prepaid balance deposits submitted yet.
                            </div>
                          ) : (
                            <div className="overflow-x-auto border-y border-hairline">
                              <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                                <thead>
                                  <tr className="border-b border-hairline bg-surface/50 text-muted">
                                    <th className="py-2 pr-3 pl-2 font-medium">Submitted (UTC)</th>
                                    <th className="px-3 py-2 font-medium">Pro Wallet</th>
                                    <th className="px-3 py-2 font-medium">Asset &amp; TXID</th>
                                    <th className="px-3 py-2 text-right font-medium">Credit USD</th>
                                    <th className="px-3 py-2 font-medium">Status</th>
                                    <th className="py-2 pr-2 pl-3 text-right font-medium">Review</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {adminDeposits.map((dep) => {
                                    const busy = reviewingId === dep.id;
                                    return (
                                      <tr
                                        key={dep.id}
                                        className="border-b border-hairline/70 last:border-b-0"
                                      >
                                        <td className="py-2.5 pr-3 pl-2 font-mono text-[11px] text-muted tabular-nums">
                                          {formatUtcTimestamp(dep.created_at)}
                                        </td>
                                        <td className="px-3 py-2.5 font-mono text-[11px] text-ink">
                                          {dep.xbt_address.slice(0, 10)}…{dep.xbt_address.slice(-6)}
                                        </td>
                                        <td className="px-3 py-2.5 font-mono text-[11px]">
                                          <div className="font-semibold text-ink tabular-nums">
                                            {dep.expected_asset_amount} {dep.asset}
                                          </div>
                                          <div className="max-w-[180px] truncate text-[10px] text-muted">
                                            {dep.txid}
                                          </div>
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-ink tabular-nums">
                                          {formatMoney(dep.quoted_usd)}
                                        </td>
                                        <td className="px-3 py-2.5 font-mono text-[11px] capitalize text-muted">
                                          {dep.status}
                                        </td>
                                        <td className="py-2.5 pr-2 pl-3 text-right">
                                          {dep.status === "pending" ? (
                                            <div className="inline-flex items-center gap-1.5">
                                              <button
                                                type="button"
                                                disabled={busy}
                                                onClick={() =>
                                                  void handleReviewDeposit(dep.id, "credit")
                                                }
                                                className="inline-flex items-center gap-1 rounded-md bg-status-healthy px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                                              >
                                                <Check className="h-3 w-3" aria-hidden="true" />
                                                <span>Verify &amp; Credit</span>
                                              </button>
                                              <button
                                                type="button"
                                                disabled={busy}
                                                onClick={() =>
                                                  void handleReviewDeposit(dep.id, "reject")
                                                }
                                                className="inline-flex items-center gap-1 rounded-md border border-hairline bg-surface-elevated px-2 py-1 text-[11px] text-muted hover:text-status-critical disabled:opacity-50"
                                              >
                                                <XCircle className="h-3 w-3" aria-hidden="true" />
                                                <span>Reject</span>
                                              </button>
                                            </div>
                                          ) : (
                                            <span className="font-mono text-[10px] text-muted">
                                              {dep.reviewed_at
                                                ? formatUtcTimestamp(dep.reviewed_at)
                                                : "—"}
                                            </span>
                                          )}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Tab: Balance & Ledger (Pro Prepaid $500 max OR Operator Master Top-Up) */}
                {activeTab === "ledger" && (
                  <div className="mt-4 space-y-5">
                    {isOperator ? (
                      <>
                        <form
                          id="partner-topup-form"
                          onSubmit={handleAdminTopupSubmit}
                          className="rounded-xl border border-hairline bg-canvas/60 p-4 space-y-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-ink">
                              Request TideHash Master Balance Top-Up
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {OPERATOR_TOPUP_PRESETS_USD.map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => setTopupAmountUsd(String(preset))}
                                  className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors ${
                                    Number(topupAmountUsd) === preset
                                      ? "border-baton bg-baton/10 text-baton"
                                      : "border-hairline bg-surface-elevated text-muted hover:text-ink"
                                  }`}
                                >
                                  ${preset}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-end gap-3">
                            <div className="flex w-full flex-col gap-1.5 sm:w-44">
                              <label
                                htmlFor="th-topup-amount"
                                className="block text-xs font-medium text-muted"
                              >
                                Amount (USD · $5–$100k)
                              </label>
                              <input
                                id="th-topup-amount"
                                type="number"
                                min={TIDEHASH_TOPUP_MIN_USD}
                                max={TIDEHASH_TOPUP_MAX_USD}
                                step="0.01"
                                value={topupAmountUsd}
                                onChange={(e) => setTopupAmountUsd(e.target.value)}
                                className="h-9 w-full rounded-lg border border-hairline bg-surface-elevated px-3 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
                              />
                            </div>

                            <div className="flex w-full flex-col gap-1.5 sm:w-44">
                              <label
                                htmlFor="th-topup-currency"
                                className="block text-xs font-medium text-muted"
                              >
                                Pay Method (On-Chain)
                              </label>
                              <select
                                id="th-topup-currency"
                                value={topupPayMethod}
                                onChange={(e) =>
                                  setTopupPayMethod(e.target.value === "XBT" ? "XBT" : "BTC")
                                }
                                className="h-9 w-full rounded-lg border border-hairline bg-surface-elevated px-3 font-mono text-xs text-ink focus:border-baton focus:outline-none"
                              >
                                <option value="BTC">BTC (On-Chain)</option>
                                <option value="XBT">XBT (On-Chain)</option>
                              </select>
                            </div>

                            <button
                              id="partner-topup-submit-btn"
                              type="submit"
                              disabled={adminTopupBusy || apiConfigured === false}
                              className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg bg-baton px-4 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-baton-hover disabled:opacity-50"
                            >
                              {adminTopupBusy ? "Requesting..." : "Request Top-Up"}
                            </button>
                          </div>
                          <p className="text-[11px] leading-relaxed text-muted">
                            Partner API top-ups support on-chain BTC and XBT only (USDC is web-only
                            on TideHash). Bounds: $5–$100,000; the $500/day cap applies to order
                            spend only, not master balance top-ups.
                          </p>
                        </form>

                        {adminTopupInvoice && (
                          <TideHashTopupInvoiceCard
                            invoice={adminTopupInvoice}
                            onCheckSettlement={() => void handleCheckTopupSettlement()}
                            onDismiss={onDismissAdminInvoice}
                          />
                        )}

                        {adminLedgerError && (
                          <p className="rounded-lg border border-status-critical/30 bg-status-critical/10 px-3.5 py-2 text-xs text-status-critical">
                            {adminLedgerError}
                          </p>
                        )}
                      </>
                    ) : (
                      <div className="space-y-4">
                        <div className="rounded-xl border border-hairline bg-canvas/60 p-4">
                          <PrepaidBalanceDepositCard
                            btcUsd={btcUsd}
                            xbtUsd={xbtUsd}
                            remainingRoomUsd={
                              proOverview?.account?.remaining_prefund_room_usd ??
                              MAX_PREPAID_BALANCE_USD
                            }
                            depositAddresses={
                              proOverview?.deposit_addresses ?? {
                                BTC: null,
                                XBT: null,
                                USDC: null,
                                USDC_NETWORK: "Base / Ethereum / Solana",
                              }
                            }
                            initialAmountUsd={prefundSuggestedUsd}
                            defaultAsset={preferredAsset}
                            submitting={submittingProDeposit}
                            onSubmitDeposit={async (payload) => {
                              setSubmittingProDeposit(true);
                              try {
                                return await onSubmitProDeposit(payload);
                              } finally {
                                setSubmittingProDeposit(false);
                              }
                            }}
                          />
                        </div>

                        {(proOverview?.deposits?.length ?? 0) > 0 && (
                          <div>
                            <div className="mb-2 text-xs font-semibold text-ink">
                              Recent Pre-Fund Deposits
                            </div>
                            <div className="divide-y divide-hairline border-y border-hairline">
                              {(proOverview?.deposits ?? []).slice(0, 6).map((dep) => (
                                <div
                                  key={dep.id}
                                  className="flex items-center justify-between gap-3 py-2.5 text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="font-mono font-medium text-ink tabular-nums">
                                      ${dep.quoted_usd.toFixed(2)}{" "}
                                      <span className="text-muted">
                                        ({dep.expected_asset_amount} {dep.asset})
                                      </span>
                                    </div>
                                    <div className="truncate font-mono text-[10px] text-muted">
                                      {dep.txid.slice(0, 18)}… · {formatUtcTimestamp(dep.created_at)}
                                    </div>
                                  </div>
                                  <span
                                    className={`shrink-0 font-mono text-[11px] font-semibold capitalize ${
                                      dep.status === "credited"
                                        ? "text-status-healthy"
                                        : dep.status === "rejected"
                                          ? "text-status-critical"
                                          : "text-status-maturing"
                                    }`}
                                  >
                                    {dep.status}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div>
                      <div className="mb-2 text-xs font-semibold text-ink">
                        {isOperator ? "Master Account Ledger" : "Prepaid Balance Ledger"}
                      </div>
                      {isOperator && adminLedgerLoading ? (
                        <div className="border-y border-hairline py-6 text-center text-xs text-muted">
                          Loading ledger entries...
                        </div>
                      ) : !ledgerEntries || ledgerEntries.length === 0 ? (
                        <div className="border-y border-hairline py-6 text-center text-xs text-muted">
                          No ledger entries recorded yet.
                        </div>
                      ) : (
                        <div className="overflow-x-auto border-y border-hairline">
                          <table className="w-full min-w-[560px] border-collapse text-left text-xs">
                            <thead>
                              <tr className="border-b border-hairline bg-surface/50 text-muted">
                                <th className="py-2.5 pr-3 pl-2 font-medium">Time (UTC)</th>
                                <th className="px-3 py-2.5 font-medium">Type</th>
                                <th className="px-3 py-2.5 font-medium">Order / Ref</th>
                                <th className="px-3 py-2.5 text-right font-medium">Amount</th>
                                <th className="py-2.5 pr-2 pl-3 text-right font-medium">
                                  Balance After
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {ledgerEntries.map((entry) => (
                                <tr
                                  key={entry.id}
                                  className="border-b border-hairline/70 last:border-b-0"
                                >
                                  <td className="py-2.5 pr-3 pl-2 font-mono text-[11px] text-muted tabular-nums">
                                    {entry.created_at ? formatUtcTimestamp(entry.created_at) : "—"}
                                  </td>
                                  <td className="px-3 py-2.5 font-mono uppercase text-ink">
                                    {entry.type}
                                  </td>
                                  <td className="px-3 py-2.5 font-mono text-muted">
                                    {entry.order_id
                                      ? `#${entry.order_id}`
                                      : entry.reference ?? "—"}
                                  </td>
                                  <td
                                    className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${
                                      entry.amount_usd !== null && entry.amount_usd < 0
                                        ? "text-status-critical"
                                        : "text-status-healthy"
                                    }`}
                                  >
                                    {entry.amount_usd !== null
                                      ? `${entry.amount_usd >= 0 ? "+" : "-"}${formatMoney(Math.abs(entry.amount_usd))}`
                                      : "—"}
                                  </td>
                                  <td className="py-2.5 pr-2 pl-3 text-right font-mono text-ink tabular-nums">
                                    {formatMoney(entry.balance_after_usd)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
