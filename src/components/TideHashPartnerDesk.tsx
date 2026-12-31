"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Plus,
  RefreshCw,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import { formatUtcTimestamp } from "@/lib/format";
import { TIDEHASH_MARKETPLACE_URL } from "@/lib/mrr-links";
import { ARC_POOL_CONFIG } from "@/lib/pool-config";
import type {
  PartnerCancelPreview,
  PartnerDeskOverviewPayload,
  PartnerLedgerEntry,
  PartnerOrderSummary,
} from "@/lib/types";

type DeskTab = "orders" | "ledger" | "referrals";

export interface TideHashPartnerDeskProps {
  adminCodeSession: string;
  targetBidUsdThDay?: number | null;
  requiredHashrateThs?: number;
}

interface ActionNotice {
  tone: "info" | "success" | "warn" | "error";
  title: string;
  detail?: string;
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

function orderStateBadgeClass(state: string): string {
  const normalized = state.toLowerCase();
  if (normalized === "running") {
    return "border-status-healthy/30 bg-status-healthy/10 text-status-healthy";
  }
  if (normalized === "queued" || normalized === "paused") {
    return "border-status-maturing/30 bg-status-maturing/10 text-status-maturing";
  }
  if (normalized === "bid_too_low") {
    return "border-status-critical/30 bg-status-critical/10 text-status-critical";
  }
  return "border-hairline bg-surface text-muted";
}

function noticeClassName(tone: ActionNotice["tone"]): string {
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

function mapApiErrorToNotice(status: number, body: Record<string, unknown>, fallback: string): ActionNotice {
  const code = typeof body.code === "string" ? body.code : "";
  const message = typeof body.error === "string" ? body.error : fallback;

  if (status === 503 && code === "TIDEHASH_NOT_CONFIGURED") {
    return {
      tone: "warn",
      title: "Partner API key not configured",
      detail: "Configure the server-side TideHash Partner API key to activate live execution.",
    };
  }
  if (status === 402 || code === "INSUFFICIENT_BALANCE") {
    return {
      tone: "error",
      title: "Insufficient prepaid balance",
      detail: message,
    };
  }
  if (status === 403 && code === "DAILY_CAP_REACHED") {
    const resetAt =
      typeof body.daily_cap_reset_utc === "string"
        ? ` Resets ${formatUtcTimestamp(body.daily_cap_reset_utc)}.`
        : " Resets 00:00 UTC.";
    return {
      tone: "warn",
      title: "Daily $500 spend cap reached",
      detail: `${message}${resetAt}`,
    };
  }
  if (status === 409 || code === "IDEMPOTENCY_CONFLICT") {
    return {
      tone: "warn",
      title: "Idempotency conflict",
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
  adminCodeSession,
  targetBidUsdThDay = null,
  requiredHashrateThs = 0,
}: TideHashPartnerDeskProps) {
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<DeskTab>("orders");
  const [overview, setOverview] = useState<PartnerDeskOverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<ActionNotice | null>(null);

  // Lazy-loaded ledger state
  const [ledger, setLedger] = useState<PartnerLedgerEntry[] | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  // Cancel preview state keyed by order id
  const [cancelPreviews, setCancelPreviews] = useState<Record<string, PartnerCancelPreview>>({});
  const [cancelBusyId, setCancelBusyId] = useState<string | null>(null);

  // Compact new-order form (collapsed by default)
  const [newOrderOpen, setNewOrderOpen] = useState(false);
  const [orderPriceUsd, setOrderPriceUsd] = useState("");
  const [orderSpeedThs, setOrderSpeedThs] = useState("");
  const [orderDurationHours, setOrderDurationHours] = useState("24");
  const [orderPoolUrl, setOrderPoolUrl] = useState(ARC_POOL_CONFIG.STRATUM_URL);
  const [orderWorker, setOrderWorker] = useState("");
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Top-up request state
  const [topupAmountUsd, setTopupAmountUsd] = useState("100");
  const [topupCurrency, setTopupCurrency] = useState("USDC");
  const [submittingTopup, setSubmittingTopup] = useState(false);

  // Referral link copy feedback
  const [copiedRefLink, setCopiedRefLink] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const fetchOverview = useCallback(async () => {
    if (!adminCodeSession) return;
    setLoading(true);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/admin/tidehash/overview", {
        headers: { "x-admin-code": adminCodeSession },
        cache: "no-store",
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setOverview(null);
        setNotice(mapApiErrorToNotice(res.status, body, `Failed to load Partner Desk (${res.status}).`));
        return;
      }
      setOverview(body as unknown as PartnerDeskOverviewPayload);
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Network error",
        detail: err instanceof Error ? err.message : "Unable to reach Partner Desk API.",
      });
    } finally {
      setLoading(false);
    }
  }, [adminCodeSession]);

  const fetchLedger = useCallback(async () => {
    if (!adminCodeSession) return;
    setLedgerLoading(true);
    setLedgerError(null);
    try {
      const res = await fetch("/api/v1/admin/tidehash/ledger?limit=25", {
        headers: { "x-admin-code": adminCodeSession },
        cache: "no-store",
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setLedgerError(typeof body.error === "string" ? body.error : `Ledger failed (${res.status}).`);
        return;
      }
      setLedger(Array.isArray(body.entries) ? (body.entries as PartnerLedgerEntry[]) : []);
    } catch (err) {
      setLedgerError(err instanceof Error ? err.message : "Unable to reach ledger endpoint.");
    } finally {
      setLedgerLoading(false);
    }
  }, [adminCodeSession]);

  useEffect(() => {
    if (expanded && !overview && !loading) {
      void fetchOverview();
    }
  }, [expanded, overview, loading, fetchOverview]);

  useEffect(() => {
    if (expanded && activeTab === "ledger" && ledger === null && !ledgerLoading) {
      void fetchLedger();
    }
  }, [expanded, activeTab, ledger, ledgerLoading, fetchLedger]);

  function openNewOrderForm() {
    setNewOrderOpen((prev) => {
      const next = !prev;
      if (next) {
        if (!orderPriceUsd && targetBidUsdThDay !== null && targetBidUsdThDay > 0) {
          setOrderPriceUsd(targetBidUsdThDay.toFixed(2));
        }
        if (!orderSpeedThs && requiredHashrateThs > 0) {
          setOrderSpeedThs(Math.max(1, Math.round(requiredHashrateThs)).toString());
        }
      }
      return next;
    });
  }

  async function handlePreviewCancel(orderId: string) {
    setCancelBusyId(orderId);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/v1/admin/tidehash/orders/${encodeURIComponent(orderId)}/cancel?dry_run=1`,
        {
          method: "POST",
          headers: {
            "x-admin-code": adminCodeSession,
            "Idempotency-Key": makeClientIdempotencyKey("preview"),
          },
          cache: "no-store",
        }
      );
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setNotice(mapApiErrorToNotice(res.status, body, `Cancel preview failed (${res.status}).`));
        return;
      }
      setCancelPreviews((prev) => ({ ...prev, [orderId]: body as unknown as PartnerCancelPreview }));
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
      const res = await fetch(
        `/api/v1/admin/tidehash/orders/${encodeURIComponent(orderId)}/cancel`,
        {
          method: "POST",
          headers: {
            "x-admin-code": adminCodeSession,
            "Idempotency-Key": makeClientIdempotencyKey("cancel"),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ reason: "operator_cancelled" }),
          cache: "no-store",
        }
      );
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setNotice(mapApiErrorToNotice(res.status, body, `Cancel failed (${res.status}).`));
        return;
      }
      const cancelled = body as unknown as PartnerCancelPreview;
      setCancelPreviews((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
      setNotice({
        tone: "success",
        title: `Order ${orderId} cancelled`,
        detail:
          cancelled.refundable_usd !== null
            ? `Estimated refund: ${formatMoney(cancelled.refundable_usd)}`
            : undefined,
      });
      await fetchOverview();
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
      const res = await fetch("/api/v1/admin/tidehash/orders", {
        method: "POST",
        headers: {
          "x-admin-code": adminCodeSession,
          "Idempotency-Key": makeClientIdempotencyKey("order"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          price_usd_th_day: price,
          speed_ths: speed,
          ...(Number.isFinite(hours) && hours > 0 ? { duration_hours: hours } : {}),
          ...(orderPoolUrl.trim() ? { pool_url: orderPoolUrl.trim() } : {}),
          ...(orderWorker.trim() ? { worker: orderWorker.trim() } : {}),
        }),
        cache: "no-store",
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setNotice(mapApiErrorToNotice(res.status, body, `Order placement failed (${res.status}).`));
        return;
      }
      const created = body as unknown as PartnerOrderSummary;
      setNotice({
        tone: created.state === "running" ? "success" : "info",
        title: `Order ${created.id} submitted (${created.state})`,
        detail: created.status_reason ?? undefined,
      });
      setNewOrderOpen(false);
      await fetchOverview();
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Order placement failed",
        detail: err instanceof Error ? err.message : "Unable to submit order.",
      });
    } finally {
      setSubmittingOrder(false);
    }
  }

  async function handleTopup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(topupAmountUsd);
    if (!Number.isFinite(amount) || amount <= 0) {
      setNotice({
        tone: "warn",
        title: "Invalid top-up amount",
        detail: "Enter a positive USD top-up amount.",
      });
      return;
    }

    setSubmittingTopup(true);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/admin/tidehash/topup", {
        method: "POST",
        headers: {
          "x-admin-code": adminCodeSession,
          "Idempotency-Key": makeClientIdempotencyKey("topup"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ amount_usd: amount, currency: topupCurrency }),
        cache: "no-store",
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setNotice(mapApiErrorToNotice(res.status, body, `Top-up failed (${res.status}).`));
        return;
      }
      const paymentUrl = typeof body.payment_url === "string" ? body.payment_url : null;
      const paymentAddr = typeof body.payment_address === "string" ? body.payment_address : null;
      setNotice({
        tone: "success",
        title: `Top-up initiated (${formatMoney(amount)} ${topupCurrency})`,
        detail: paymentAddr ?? paymentUrl ?? "Check ledger for settlement confirmation.",
      });
      await Promise.all([fetchOverview(), fetchLedger()]);
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Top-up failed",
        detail: err instanceof Error ? err.message : "Unable to initiate top-up.",
      });
    } finally {
      setSubmittingTopup(false);
    }
  }

  async function handleCopyReferral(url: string) {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const input = document.createElement("input");
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
    }
    setCopiedRefLink(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedRefLink(false), 2000);
  }

  const orders = overview?.orders ?? [];
  const runningCount = orders.filter((o) => o.state === "running").length;
  const queuedCount = orders.filter((o) => o.state === "queued").length;
  const lowBidCount = orders.filter((o) => o.state === "bid_too_low").length;

  const capUsd = overview?.balance?.daily_cap_usd ?? 500;
  const remainingUsd = overview?.balance?.daily_remaining_usd ?? null;
  const spentPct =
    remainingUsd !== null && capUsd > 0
      ? Math.min(100, Math.max(0, ((capUsd - remainingUsd) / capUsd) * 100))
      : 0;

  const referralUrl = overview?.referrals?.referral_url ?? TIDEHASH_MARKETPLACE_URL;

  return (
    <section
      id="partner-execution-desk"
      aria-label="TideHash Partner Execution Desk (Operator Only)"
      className="mt-6 overflow-hidden rounded-2xl border border-hairline bg-surface-elevated shadow-subtle"
    >
      {/* Header Bar */}
      <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Wallet className="h-4 w-4 shrink-0 text-baton" aria-hidden="true" />
            <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
              Partner Desk
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full border border-status-maturing/30 bg-status-maturing/10 px-2.5 py-0.5 text-[11px] font-medium text-status-maturing">
              <ShieldAlert className="h-3 w-3" aria-hidden="true" />
              <span>Operator Only</span>
            </span>
            {overview?.fetched_at && (
              <span className="font-mono text-[11px] text-muted tabular-nums">
                {formatUtcTimestamp(overview.fetched_at)}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted">
            Prepaid TideHash Partner API balance, $500/day spend cap, order execution, dry-run
            refund previews, and <span className="font-mono text-ink">arcxbt</span> referral
            earnings.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {expanded && (
            <button
              id="partner-desk-refresh-btn"
              type="button"
              disabled={loading}
              onClick={() => void fetchOverview()}
              className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-baton hover:text-baton disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          )}
          <button
            id="toggle-partner-desk-btn"
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-full border border-hairline bg-surface-elevated px-3.5 py-2 text-xs font-medium text-muted transition-colors hover:border-hairline-strong hover:text-ink"
          >
            <span>{expanded ? "Hide Desk" : "Open Desk"}</span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-hairline p-5 sm:p-6">
          {notice && (
            <div
              role="alert"
              className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs ${noticeClassName(notice.tone)}`}
            >
              <span className="font-semibold">{notice.title}</span>
              {notice.detail && <span className="ml-1.5 opacity-90">{notice.detail}</span>}
            </div>
          )}

          {/* 4 KPI Tiles */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-hairline bg-canvas/60 p-4">
              <div className="text-xs font-medium text-muted">Prepaid Balance</div>
              <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                {formatMoney(overview?.balance?.balance_usd)}
              </div>
              <div className="mt-1 text-[11px] text-muted">
                {overview?.balance?.currency ?? "USD"} account
              </div>
            </div>

            <div className="rounded-xl border border-hairline bg-canvas/60 p-4">
              <div className="flex items-center justify-between text-xs font-medium text-muted">
                <span>Daily Cap Left</span>
                <span className="font-mono text-[11px] tabular-nums">
                  {formatMoney(capUsd, 0)}/d
                </span>
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                {formatMoney(remainingUsd)}
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface">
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
              <div className="mt-1 font-mono text-[10px] text-muted tabular-nums">
                Resets {overview?.balance?.cap_resets_at ? formatUtcTimestamp(overview.balance.cap_resets_at) : "00:00 UTC"}
              </div>
            </div>

            <div className="rounded-xl border border-hairline bg-canvas/60 p-4">
              <div className="text-xs font-medium text-muted">Partner Orders</div>
              <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                {overview?.orders ? orders.length : "—"}
              </div>
              <div className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                <span className="text-status-healthy">{runningCount} run</span> ·{" "}
                <span className="text-status-maturing">{queuedCount} q</span> ·{" "}
                <span className="text-status-critical">{lowBidCount} low</span>
              </div>
            </div>

            <div className="rounded-xl border border-hairline bg-canvas/60 p-4">
              <div className="text-xs font-medium text-muted">arcxbt Earnings</div>
              <div className="mt-1 font-mono text-xl font-semibold text-baton tabular-nums">
                {formatMoney(overview?.referrals?.commission_earned_usd)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                {overview?.referrals?.orders_count ?? "—"} orders ·{" "}
                {formatMoney(overview?.referrals?.pending_usd)} pending
              </div>
            </div>
          </div>

          {/* Segmented Tabs + New Order Trigger */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Partner Desk views"
              className="inline-flex rounded-full border border-hairline bg-surface p-0.5"
            >
              {(
                [
                  { id: "orders", label: "Orders" },
                  { id: "ledger", label: "Balance & Ledger" },
                  { id: "referrals", label: "Referrals (arcxbt)" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  id={`partner-tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={activeTab === tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    activeTab === tab.id
                      ? "bg-surface-elevated text-ink shadow-subtle"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activeTab === "orders" && (
              <button
                id="partner-new-order-toggle-btn"
                type="button"
                onClick={openNewOrderForm}
                className="inline-flex items-center gap-1 rounded-full bg-baton px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-baton-hover"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{newOrderOpen ? "Close Order Form" : "New Order"}</span>
              </button>
            )}
          </div>

          {/* Tab: Orders */}
          {activeTab === "orders" && (
            <div className="mt-4 space-y-4">
              {overview?.errors?.orders && (
                <p className="rounded-xl border border-status-maturing/30 bg-status-maturing/10 px-3.5 py-2 text-xs text-status-maturing">
                  Orders feed warning: {overview.errors.orders}
                </p>
              )}

              {newOrderOpen && (
                <form
                  id="partner-new-order-form"
                  onSubmit={handleCreateOrder}
                  className="rounded-xl border border-hairline bg-canvas/70 p-4"
                >
                  <div className="text-xs font-semibold text-ink">
                    Place Prepaid TideHash Order (draws from $500/d cap)
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <div>
                      <label htmlFor="th-order-price" className="text-[11px] font-medium text-muted">
                        Bid ($/TH/d)
                      </label>
                      <input
                        id="th-order-price"
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={orderPriceUsd}
                        onChange={(e) => setOrderPriceUsd(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-hairline bg-surface-elevated px-2.5 py-1.5 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="th-order-speed" className="text-[11px] font-medium text-muted">
                        Speed (TH/s)
                      </label>
                      <input
                        id="th-order-speed"
                        type="number"
                        step="1"
                        min="1"
                        value={orderSpeedThs}
                        onChange={(e) => setOrderSpeedThs(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-hairline bg-surface-elevated px-2.5 py-1.5 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="th-order-hours" className="text-[11px] font-medium text-muted">
                        Duration (h)
                      </label>
                      <input
                        id="th-order-hours"
                        type="number"
                        step="1"
                        min="1"
                        value={orderDurationHours}
                        onChange={(e) => setOrderDurationHours(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-hairline bg-surface-elevated px-2.5 py-1.5 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="th-order-pool" className="text-[11px] font-medium text-muted">
                        Pool Stratum URL
                      </label>
                      <input
                        id="th-order-pool"
                        type="text"
                        value={orderPoolUrl}
                        onChange={(e) => setOrderPoolUrl(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-hairline bg-surface-elevated px-2.5 py-1.5 font-mono text-xs text-ink focus:border-baton focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="th-order-worker" className="text-[11px] font-medium text-muted">
                        Worker
                      </label>
                      <input
                        id="th-order-worker"
                        type="text"
                        placeholder={ARC_POOL_CONFIG.WORKER_FORMAT}
                        value={orderWorker}
                        onChange={(e) => setOrderWorker(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-hairline bg-surface-elevated px-2.5 py-1.5 font-mono text-xs text-ink focus:border-baton focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setNewOrderOpen(false)}
                      className="rounded-full border border-hairline bg-surface-elevated px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
                    >
                      Cancel
                    </button>
                    <button
                      id="partner-submit-order-btn"
                      type="submit"
                      disabled={submittingOrder}
                      className="rounded-full bg-baton px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-baton-hover disabled:opacity-50"
                    >
                      {submittingOrder ? "Submitting..." : "Submit Order"}
                    </button>
                  </div>
                </form>
              )}

              {loading && !overview ? (
                <div className="rounded-xl border border-hairline bg-canvas/40 p-6 text-center text-xs text-muted">
                  Loading Partner Desk telemetry...
                </div>
              ) : orders.length === 0 ? (
                <div className="rounded-xl border border-hairline bg-canvas/40 p-6 text-center text-xs text-muted">
                  No active, queued, or recent partner orders returned.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-hairline">
                  <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-hairline bg-surface/60 text-muted">
                        <th className="px-4 py-2.5 font-medium">Order</th>
                        <th className="px-3 py-2.5 font-medium">State</th>
                        <th className="px-3 py-2.5 text-right font-medium">Bid ($/TH/d)</th>
                        <th className="px-3 py-2.5 text-right font-medium">Speed (TH/s)</th>
                        <th className="px-3 py-2.5 text-right font-medium">Rem. TH-d</th>
                        <th className="px-3 py-2.5 text-right font-medium">ETA</th>
                        <th className="px-4 py-2.5 text-right font-medium">Actions</th>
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
                            <td className="px-4 py-3 font-mono font-semibold text-ink">
                              <div>#{order.id}</div>
                              {order.status_reason && (
                                <div className="mt-0.5 font-sans text-[10px] font-normal text-muted">
                                  {order.status_reason}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3">
                              <span
                                className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${orderStateBadgeClass(order.state)}`}
                              >
                                {order.state}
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
                              {order.eta_hours !== null ? `${order.eta_hours.toFixed(1)}h` : "—"}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {preview ? (
                                <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                  <span className="font-mono text-[11px] font-medium text-status-maturing tabular-nums">
                                    Refund {formatMoney(preview.refundable_usd)}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleConfirmCancel(order.id)}
                                    className="rounded-full bg-status-critical px-2.5 py-1 text-[10px] font-semibold text-white disabled:opacity-50"
                                  >
                                    Confirm Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleDismissPreview(order.id)}
                                    className="rounded-full border border-hairline bg-surface-elevated px-2.5 py-1 text-[10px] font-medium text-muted hover:text-ink"
                                  >
                                    Dismiss
                                  </button>
                                </div>
                              ) : cancellable ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handlePreviewCancel(order.id)}
                                  className="rounded-full border border-hairline bg-surface-elevated px-3 py-1 text-[11px] font-medium text-ink transition-colors hover:border-status-critical hover:text-status-critical disabled:opacity-50"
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

          {/* Tab: Balance & Ledger */}
          {activeTab === "ledger" && (
            <div className="mt-4 space-y-4">
              <form
                id="partner-topup-form"
                onSubmit={handleTopup}
                className="flex flex-wrap items-end gap-3 rounded-xl border border-hairline bg-canvas/60 p-4"
              >
                <div>
                  <label htmlFor="th-topup-amount" className="text-[11px] font-medium text-muted">
                    Top-Up Amount (USD)
                  </label>
                  <input
                    id="th-topup-amount"
                    type="number"
                    min="1"
                    step="1"
                    value={topupAmountUsd}
                    onChange={(e) => setTopupAmountUsd(e.target.value)}
                    className="mt-1 w-32 rounded-lg border border-hairline bg-surface-elevated px-2.5 py-1.5 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="th-topup-currency" className="text-[11px] font-medium text-muted">
                    Currency
                  </label>
                  <select
                    id="th-topup-currency"
                    value={topupCurrency}
                    onChange={(e) => setTopupCurrency(e.target.value)}
                    className="mt-1 rounded-lg border border-hairline bg-surface-elevated px-2.5 py-1.5 font-mono text-xs text-ink focus:border-baton focus:outline-none"
                  >
                    <option value="USDC">USDC</option>
                    <option value="USDT">USDT</option>
                    <option value="BTC">BTC</option>
                    <option value="XBT">XBT</option>
                  </select>
                </div>
                <button
                  id="partner-topup-submit-btn"
                  type="submit"
                  disabled={submittingTopup}
                  className="rounded-full bg-baton px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-baton-hover disabled:opacity-50"
                >
                  {submittingTopup ? "Requesting..." : "Request Top-Up"}
                </button>
                <button
                  type="button"
                  disabled={ledgerLoading}
                  onClick={() => void fetchLedger()}
                  className="ml-auto rounded-full border border-hairline bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink hover:border-baton hover:text-baton disabled:opacity-50"
                >
                  Reload Ledger
                </button>
              </form>

              {ledgerError && (
                <p className="rounded-xl border border-status-critical/30 bg-status-critical/10 px-3.5 py-2 text-xs text-status-critical">
                  {ledgerError}
                </p>
              )}

              {ledgerLoading ? (
                <div className="rounded-xl border border-hairline bg-canvas/40 p-6 text-center text-xs text-muted">
                  Loading ledger entries...
                </div>
              ) : !ledger || ledger.length === 0 ? (
                <div className="rounded-xl border border-hairline bg-canvas/40 p-6 text-center text-xs text-muted">
                  No ledger entries returned yet.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-hairline">
                  <table className="w-full min-w-[560px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-hairline bg-surface/60 text-muted">
                        <th className="px-4 py-2.5 font-medium">Time (UTC)</th>
                        <th className="px-3 py-2.5 font-medium">Type</th>
                        <th className="px-3 py-2.5 font-medium">Order / Ref</th>
                        <th className="px-3 py-2.5 text-right font-medium">Amount</th>
                        <th className="px-4 py-2.5 text-right font-medium">Balance After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.map((entry) => (
                        <tr key={entry.id} className="border-b border-hairline/70 last:border-b-0">
                          <td className="px-4 py-2.5 font-mono text-[11px] text-muted tabular-nums">
                            {entry.created_at ? formatUtcTimestamp(entry.created_at) : "—"}
                          </td>
                          <td className="px-3 py-2.5 font-mono uppercase text-ink">{entry.type}</td>
                          <td className="px-3 py-2.5 font-mono text-muted">
                            {entry.order_id ? `#${entry.order_id}` : entry.reference ?? "—"}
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
                          <td className="px-4 py-2.5 text-right font-mono text-ink tabular-nums">
                            {formatMoney(entry.balance_after_usd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Tab: Referrals (arcxbt) */}
          {activeTab === "referrals" && (
            <div className="mt-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-canvas/60 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-muted">Attributed Referral URL</div>
                  <code className="block truncate font-mono text-xs font-semibold text-ink">
                    {referralUrl}
                  </code>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyReferral(referralUrl)}
                    className="inline-flex items-center gap-1 rounded-full border border-hairline bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink hover:border-baton hover:text-baton"
                  >
                    {copiedRefLink ? (
                      <>
                        <Check className="h-3 w-3 text-status-healthy" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>Copy Link</span>
                      </>
                    )}
                  </button>
                  <a
                    href={referralUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-hairline bg-surface-elevated px-3 py-1.5 text-xs font-medium text-baton hover:border-baton"
                  >
                    <span>Open</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: "Clicks", value: overview?.referrals?.clicks?.toLocaleString("en-US") ?? "—" },
                  { label: "Signups", value: overview?.referrals?.signups?.toLocaleString("en-US") ?? "—" },
                  { label: "Orders", value: overview?.referrals?.orders_count?.toLocaleString("en-US") ?? "—" },
                  { label: "Volume", value: formatMoney(overview?.referrals?.referred_volume_usd) },
                  { label: "Pending", value: formatMoney(overview?.referrals?.pending_usd) },
                  { label: "Paid", value: formatMoney(overview?.referrals?.paid_usd) },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl border border-hairline bg-canvas/60 p-3.5"
                  >
                    <div className="text-[11px] font-medium text-muted">{stat.label}</div>
                    <div className="mt-1 font-mono text-sm font-semibold text-ink tabular-nums">
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
