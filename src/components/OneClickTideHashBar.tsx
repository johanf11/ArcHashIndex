"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Lock,
  SlidersHorizontal,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import {
  assessOneClickTideHashFill,
  computeMaxSpeedForBudget,
  computeOrderEstimatedCostUsd,
  MAX_ORDER_USD,
} from "@/lib/execution-wallet";
import { ARC_POOL_CONFIG } from "@/lib/pool-config";
import type {
  PartnerCancelPreview,
  PartnerOrderSummary,
  ProPaymentMode,
  WalletDepositAsset,
} from "@/lib/types";

export interface OneClickOrderParams {
  priceUsdThDay: number;
  speedThs: number;
  durationHours: number;
  poolUrl: string;
  worker: string;
  paymentMode: ProPaymentMode;
  preferredAsset?: WalletDepositAsset;
}

export interface OneClickTideHashBarProps {
  tidehashFillUsdThDay: number | null;
  mrrP50UsdThDay: number | null;
  mrrP25UsdThDay: number | null;
  calculatorBidUsdThDay: number | null;
  btcUsd: number | null;
  xbtUsd: number | null;
  requiredHashrateThs: number;
  remainingCapUsd: number | null;
  prepaidBalanceUsd: number;
  isAdminSession: boolean;
  walletUnlocked: boolean;
  apiConfigured: boolean | null;
  defaultPoolUrl?: string;
  defaultWorker?: string;
  activeOrders?: PartnerOrderSummary[];
  submitting: boolean;
  lastResult?: { tone: "success" | "warn" | "error"; message: string } | null;
  onExecuteOrder: (params: OneClickOrderParams) => Promise<boolean>;
  onOpenWallet: (
    tab: "invoice" | "prepaid",
    suggestedUsd?: number | null,
    preferredAsset?: WalletDepositAsset
  ) => void;
  onCustomizeOrder: (
    suggestedBidUsdThDay: number | null,
    suggestedSpeedThs: number,
    preferredAsset?: WalletDepositAsset
  ) => void;
  onPreviewCancelOrder?: (orderId: string) => Promise<PartnerCancelPreview | null>;
  onConfirmCancelOrder?: (orderId: string) => Promise<boolean>;
}

type LimitPresetId = "calc" | "p50" | "minus5" | "p25" | "custom";

const CURRENCY_OPTIONS: WalletDepositAsset[] = ["USDC", "BTC", "XBT"];

function formatRateInCurrency(
  usdPerThDay: number,
  currency: WalletDepositAsset,
  btcUsd: number | null,
  xbtUsd: number | null
): { primary: string; secondary: string | null } {
  const fiatStr = `$${usdPerThDay.toFixed(2)} / TH/d`;
  const satsPerThDay =
    btcUsd && btcUsd > 0 ? Math.round((usdPerThDay / btcUsd) * 100_000_000) : null;

  if (currency === "BTC") {
    if (satsPerThDay !== null) {
      return {
        primary: `${satsPerThDay.toLocaleString("en-US")} sats / TH/d`,
        secondary: fiatStr,
      };
    }
    return { primary: fiatStr, secondary: null };
  }
  if (currency === "XBT") {
    if (xbtUsd && xbtUsd > 0) {
      const xbtRate = usdPerThDay / xbtUsd;
      return {
        primary: `${xbtRate.toFixed(5)} XBT / TH/d`,
        secondary: fiatStr,
      };
    }
    return { primary: fiatStr, secondary: null };
  }
  return {
    primary: fiatStr,
    secondary: satsPerThDay !== null ? `${satsPerThDay.toLocaleString("en-US")} sats/TH/d` : null,
  };
}

function formatTotalInCurrency(
  usdTotal: number,
  currency: WalletDepositAsset,
  btcUsd: number | null,
  xbtUsd: number | null
): { primary: string; secondary: string | null } {
  const fiatStr = `$${usdTotal.toFixed(2)} USDC`;
  if (currency === "BTC" && btcUsd && btcUsd > 0) {
    return {
      primary: `${(usdTotal / btcUsd).toFixed(6)} BTC`,
      secondary: fiatStr,
    };
  }
  if (currency === "XBT" && xbtUsd && xbtUsd > 0) {
    return {
      primary: `${(usdTotal / xbtUsd).toFixed(4)} XBT`,
      secondary: fiatStr,
    };
  }
  if (btcUsd && btcUsd > 0) {
    return {
      primary: fiatStr,
      secondary: `${(usdTotal / btcUsd).toFixed(6)} BTC`,
    };
  }
  return { primary: fiatStr, secondary: null };
}

function formatShortAmount(
  usdAmount: number,
  currency: WalletDepositAsset,
  btcUsd: number | null,
  xbtUsd: number | null
): string {
  if (currency === "BTC" && btcUsd && btcUsd > 0) {
    return `${(usdAmount / btcUsd).toFixed(5)} BTC`;
  }
  if (currency === "XBT" && xbtUsd && xbtUsd > 0) {
    return `${(usdAmount / xbtUsd).toFixed(3)} XBT`;
  }
  return `$${usdAmount.toFixed(2)}`;
}

export function OneClickTideHashBar({
  tidehashFillUsdThDay,
  mrrP50UsdThDay,
  mrrP25UsdThDay,
  calculatorBidUsdThDay,
  btcUsd,
  xbtUsd,
  requiredHashrateThs,
  remainingCapUsd,
  prepaidBalanceUsd,
  isAdminSession,
  walletUnlocked,
  apiConfigured,
  defaultPoolUrl,
  defaultWorker,
  activeOrders = [],
  submitting,
  lastResult = null,
  onExecuteOrder,
  onOpenWallet,
  onCustomizeOrder,
  onPreviewCancelOrder,
  onConfirmCancelOrder,
}: OneClickTideHashBarProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [forcedAboveMedian, setForcedAboveMedian] = useState(false);
  const [limitPreset, setLimitPreset] = useState<LimitPresetId>("calc");
  const [customBidInput, setCustomBidInput] = useState("");
  const [customSpeedInput, setCustomSpeedInput] = useState("");
  const [customDurationInput, setCustomDurationInput] = useState("24");
  const [currency, setCurrency] = useState<WalletDepositAsset>("USDC");
  const [selectedPaymentMode, setSelectedPaymentMode] = useState<ProPaymentMode>("prepaid_balance");

  // Active/queued orders popover state
  const [ordersPopoverOpen, setOrdersPopoverOpen] = useState(false);
  const [cancelPreviews, setCancelPreviews] = useState<Record<string, PartnerCancelPreview>>({});
  const [cancelBusyId, setCancelBusyId] = useState<string | null>(null);
  const popoverContainerRef = useRef<HTMLDivElement | null>(null);

  const assessment = assessOneClickTideHashFill({
    tidehashFillUsdThDay,
    mrrP50UsdThDay,
    requiredHashrateThs,
    durationHours: 24,
    remainingCapUsd,
    prepaidBalanceUsd,
  });

  const poolUrl = defaultPoolUrl?.trim() || ARC_POOL_CONFIG.STRATUM_URL;
  const worker = defaultWorker?.trim() || "";
  const poolHost = poolUrl.replace(/^stratum\+tcp:\/\//i, "").split("/")[0];

  const isBestMarketRate = assessment.available && assessment.eligibleAtOrBelowMrrMedian;
  const isAboveMedian = assessment.available && !assessment.eligibleAtOrBelowMrrMedian;

  // Normalized bid candidates rounded to cents so we never display duplicate-priced presets
  const calcBid =
    calculatorBidUsdThDay !== null &&
    Number.isFinite(calculatorBidUsdThDay) &&
    calculatorBidUsdThDay > 0
      ? Number(calculatorBidUsdThDay.toFixed(2))
      : null;

  const mrrP50 =
    assessment.mrrP50UsdThDay !== null && assessment.mrrP50UsdThDay > 0
      ? Number(assessment.mrrP50UsdThDay.toFixed(2))
      : null;

  const calcDiffersFromP50 = calcBid !== null && (mrrP50 === null || Math.abs(calcBid - mrrP50) >= 0.01);

  const baseLimitRef = mrrP50 ?? calcBid;
  const minus5Bid =
    baseLimitRef !== null ? Number((baseLimitRef * 0.95).toFixed(2)) : null;

  const p25Rounded =
    mrrP25UsdThDay !== null && Number.isFinite(mrrP25UsdThDay) && mrrP25UsdThDay > 0
      ? Number(mrrP25UsdThDay.toFixed(2))
      : null;

  // Only show MRR P25 preset if strictly cheaper than MRR P50 and distinct from minus5Bid and calcBid
  const p25Bid =
    p25Rounded !== null &&
    (mrrP50 === null || p25Rounded < mrrP50) &&
    (minus5Bid === null || Math.abs(p25Rounded - minus5Bid) >= 0.01) &&
    (calcBid === null || Math.abs(p25Rounded - calcBid) >= 0.01)
      ? p25Rounded
      : null;

  // Default trigger bid:
  // - If TideHash live fill <= MRR P50 (best market rate): TideHash market fill
  // - Otherwise: calculator's active bid rate (which defaults to MRR median) or MRR P50
  const defaultNonMarketBid = calcBid ?? mrrP50 ?? assessment.tidehashFillUsdThDay;

  const customBidParsed = (() => {
    const n = Number(customBidInput);
    return Number.isFinite(n) && n > 0 ? n : null;
  })();
  const customSpeedParsed = (() => {
    const n = Math.floor(Number(customSpeedInput));
    return Number.isFinite(n) && n >= 1 ? n : null;
  })();
  const customDurationParsed = (() => {
    const n = Math.floor(Number(customDurationInput));
    return Number.isFinite(n) && n >= 1 && n <= 720 ? n : null;
  })();

  const effectiveSpeedThs =
    limitPreset === "custom" && customSpeedParsed !== null
      ? customSpeedParsed
      : assessment.speedThs;
  const effectiveDurationHours =
    limitPreset === "custom" && customDurationParsed !== null
      ? customDurationParsed
      : assessment.durationHours;

  const activePresetBid =
    limitPreset === "custom"
      ? customBidParsed
      : limitPreset === "calc" && calcBid !== null
        ? calcBid
        : limitPreset === "p25" && p25Bid !== null
          ? p25Bid
          : limitPreset === "minus5" && minus5Bid !== null
            ? minus5Bid
            : mrrP50 ?? defaultNonMarketBid;

  const targetBid = forcedAboveMedian
    ? assessment.tidehashFillUsdThDay
    : isBestMarketRate
      ? assessment.tidehashFillUsdThDay
      : activePresetBid;

  // Primary strip trigger bid (always grounded in calculator or best market rate)
  const triggerBid = isBestMarketRate
    ? assessment.tidehashFillUsdThDay
    : defaultNonMarketBid;

  const rawTargetCost =
    targetBid !== null
      ? computeOrderEstimatedCostUsd(targetBid, effectiveSpeedThs, effectiveDurationHours)
      : null;

  const targetExceedsCap = rawTargetCost !== null && rawTargetCost > assessment.maxOrderUsd;
  const targetCappedSpeed =
    targetExceedsCap && targetBid !== null && assessment.maxOrderUsd > 0
      ? computeMaxSpeedForBudget(targetBid, effectiveDurationHours, assessment.maxOrderUsd)
      : null;
  const targetCappedCost =
    targetCappedSpeed !== null && targetBid !== null
      ? computeOrderEstimatedCostUsd(targetBid, targetCappedSpeed, effectiveDurationHours)
      : null;

  const confirmSpeed =
    targetExceedsCap && targetCappedSpeed !== null ? targetCappedSpeed : effectiveSpeedThs;
  const confirmCost =
    targetExceedsCap && targetCappedCost !== null ? targetCappedCost : rawTargetCost;

  const capExhausted = targetExceedsCap && targetCappedSpeed === null;

  const canUsePrepaidForConfirm =
    !isAdminSession && confirmCost !== null && confirmCost > 0 && prepaidBalanceUsd >= confirmCost;

  const effectivePaymentMode: ProPaymentMode = isAdminSession
    ? "prepaid_balance"
    : canUsePrepaidForConfirm
      ? selectedPaymentMode
      : "pay_per_order";

  const needsUnlock = !isAdminSession && !walletUnlocked;
  const isKeyMissingForOperator = apiConfigured === false && isAdminSession;

  // Live waiting / running orders for subtle status link + popover
  const liveTrackableOrders = activeOrders.filter((o) => {
    const s = o.state.toLowerCase();
    return s === "queued" || s === "bid_too_low" || s === "running" || s === "paused";
  });

  // Escape & outside-click listeners for modal and popover
  useEffect(() => {
    if (!modalOpen && !ordersPopoverOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (modalOpen && !submitting) setModalOpen(false);
        if (ordersPopoverOpen) setOrdersPopoverOpen(false);
      }
    }
    function onPointerDown(e: MouseEvent) {
      if (
        ordersPopoverOpen &&
        popoverContainerRef.current &&
        !popoverContainerRef.current.contains(e.target as Node)
      ) {
        setOrdersPopoverOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [modalOpen, ordersPopoverOpen, submitting]);

  function handleOpenModal() {
    setForcedAboveMedian(false);
    setLimitPreset(calcDiffersFromP50 ? "calc" : mrrP50 !== null ? "p50" : "calc");
    const initialBid = triggerBid;
    const rawCost =
      initialBid !== null
        ? computeOrderEstimatedCostUsd(initialBid, assessment.speedThs, assessment.durationHours)
        : null;
    const cappedSpeed =
      rawCost !== null && rawCost > assessment.maxOrderUsd && initialBid !== null
        ? computeMaxSpeedForBudget(initialBid, assessment.durationHours, assessment.maxOrderUsd)
        : null;
    const checkCost =
      cappedSpeed !== null && initialBid !== null
        ? computeOrderEstimatedCostUsd(initialBid, cappedSpeed, assessment.durationHours)
        : rawCost;

    setSelectedPaymentMode(
      checkCost !== null && prepaidBalanceUsd >= checkCost ? "prepaid_balance" : "pay_per_order"
    );
    setModalOpen(true);
  }

  async function handleConfirmSubmit() {
    if (!targetBid || confirmSpeed <= 0 || capExhausted) return;
    const ok = await onExecuteOrder({
      priceUsdThDay: targetBid,
      speedThs: confirmSpeed,
      durationHours: effectiveDurationHours,
      poolUrl,
      worker,
      paymentMode: effectivePaymentMode,
      preferredAsset: currency,
    });
    if (ok) {
      setModalOpen(false);
      setForcedAboveMedian(false);
    }
  }

  async function handleInlinePreviewCancel(orderId: string) {
    if (!onPreviewCancelOrder) return;
    setCancelBusyId(orderId);
    try {
      const preview = await onPreviewCancelOrder(orderId);
      if (preview) {
        setCancelPreviews((prev) => ({ ...prev, [orderId]: preview }));
      }
    } finally {
      setCancelBusyId(null);
    }
  }

  async function handleInlineConfirmCancel(orderId: string) {
    if (!onConfirmCancelOrder) return;
    setCancelBusyId(orderId);
    try {
      const ok = await onConfirmCancelOrder(orderId);
      if (ok) {
        setCancelPreviews((prev) => {
          const next = { ...prev };
          delete next[orderId];
          return next;
        });
      }
    } finally {
      setCancelBusyId(null);
    }
  }

  const runningCount = liveTrackableOrders.filter((o) => o.state.toLowerCase() === "running").length;
  const queuedCount = liveTrackableOrders.length - runningCount;

  const rateDisplay =
    targetBid !== null ? formatRateInCurrency(targetBid, currency, btcUsd, xbtUsd) : null;
  const totalDisplay =
    confirmCost !== null ? formatTotalInCurrency(confirmCost, currency, btcUsd, xbtUsd) : null;

  return (
    <div
      id="one-click-tidehash-bar"
      aria-label="TideHash Order Trigger"
      className="mt-3.5 border-t border-hairline pt-3"
    >
      {/* Compact Inline Footer Row inside Net Daily Profit Card */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            <Zap className="h-3.5 w-3.5 shrink-0 text-baton" aria-hidden="true" />
            <span>TideHash</span>
          </span>

          {assessment.available && assessment.tidehashFillUsdThDay !== null ? (
            <>
              <span className="font-mono text-[11px] font-medium text-ink tabular-nums">
                ${assessment.tidehashFillUsdThDay.toFixed(2)}/TH/d
              </span>
              <span className="text-hairline-strong" aria-hidden="true">
                ·
              </span>
              {isBestMarketRate ? (
                <span className="font-medium text-status-healthy">
                  Best rate
                  {assessment.spreadVsMrrPct !== null
                    ? ` (${assessment.spreadVsMrrPct.toFixed(1)}%)`
                    : ""}
                </span>
              ) : (
                <span className="font-medium text-status-maturing">
                  {assessment.spreadVsMrrPct !== null
                    ? `+${assessment.spreadVsMrrPct.toFixed(1)}% vs MRR P50`
                    : "Above MRR P50"}
                </span>
              )}
            </>
          ) : triggerBid !== null ? (
            <span className="font-mono text-[11px] text-muted tabular-nums">
              ${triggerBid.toFixed(2)}/TH/d · {assessment.speedThs} TH/s × 24h
            </span>
          ) : (
            <span className="text-muted">Instant fill or queued limit bid</span>
          )}
        </div>

        {/* Right: Primary Action Button right next to Customize Order */}
        <div className="flex shrink-0 items-center gap-2">
          {isKeyMissingForOperator ? (
            <span className="font-mono text-[11px] text-status-maturing">API key pending</span>
          ) : needsUnlock ? (
            <button
              id="one-click-unlock-wallet-btn"
              type="button"
              onClick={() => onOpenWallet("invoice", null, currency)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-baton px-3 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-baton-hover"
            >
              <Lock className="h-3 w-3" aria-hidden="true" />
              <span>Unlock to Order</span>
            </button>
          ) : triggerBid !== null ? (
            <button
              id="one-click-quick-fill-btn"
              type="button"
              disabled={submitting}
              onClick={handleOpenModal}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-baton px-3 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-baton-hover disabled:opacity-50"
            >
              <span>
                {isBestMarketRate
                  ? `Quick Fill · $${triggerBid.toFixed(2)}`
                  : `Queue Limit · $${triggerBid.toFixed(2)}`}
              </span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}

          <button
            id="one-click-customize-btn"
            type="button"
            onClick={() =>
              onCustomizeOrder(
                triggerBid,
                targetCappedSpeed ?? assessment.speedThs,
                currency
              )
            }
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-surface-elevated px-2.5 text-xs font-medium whitespace-nowrap text-muted transition-colors hover:border-hairline-strong hover:text-ink"
          >
            <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
            <span>Customize Order</span>
          </button>
        </div>
      </div>

      {/* Subtle Single-Line Status Link with Anchored Popover for Live Queued / Running Orders */}
      {liveTrackableOrders.length > 0 && (
        <div ref={popoverContainerRef} className="relative mt-2 flex items-center justify-between">
          <button
            id="one-click-live-orders-trigger"
            type="button"
            aria-expanded={ordersPopoverOpen}
            onClick={() => setOrdersPopoverOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted transition-colors hover:text-ink"
          >
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                runningCount > 0 ? "bg-status-healthy" : "bg-status-maturing"
              }`}
              aria-hidden="true"
            />
            <span className="font-mono tabular-nums">
              {liveTrackableOrders.length} active TideHash{" "}
              {liveTrackableOrders.length === 1 ? "order" : "orders"}
              {queuedCount > 0 && runningCount > 0
                ? ` (${runningCount} running · ${queuedCount} queued)`
                : queuedCount > 0
                  ? " (queued)"
                  : " (running)"}
            </span>
            <span className="text-baton">· Manage / Cancel</span>
            <ChevronDown
              className={`h-3 w-3 text-muted transition-transform ${
                ordersPopoverOpen ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </button>

          {ordersPopoverOpen && (
            <div
              id="one-click-live-orders-popover"
              role="dialog"
              aria-label="Active TideHash Orders"
              className="absolute left-0 top-full z-40 mt-1.5 w-full max-w-md rounded-xl border border-hairline bg-surface-elevated p-3 shadow-lg"
            >
              <div className="mb-2 flex items-center justify-between border-b border-hairline pb-2">
                <span className="text-xs font-semibold text-ink">
                  Active &amp; Queued TideHash Orders
                </span>
                <button
                  type="button"
                  onClick={() => setOrdersPopoverOpen(false)}
                  aria-label="Close active orders popover"
                  className="rounded p-0.5 text-muted hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="divide-y divide-hairline">
                {liveTrackableOrders.slice(0, 5).map((order) => {
                  const state = order.state.toLowerCase();
                  const preview = cancelPreviews[order.id];
                  const isBusy = cancelBusyId === order.id;
                  const dotClass =
                    state === "running"
                      ? "bg-status-healthy"
                      : state === "bid_too_low"
                        ? "bg-status-critical"
                        : "bg-status-maturing";
                  const textClass =
                    state === "running"
                      ? "text-status-healthy"
                      : state === "bid_too_low"
                        ? "text-status-critical"
                        : "text-status-maturing";

                  return (
                    <div
                      key={order.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums">
                        <span className={`inline-flex items-center gap-1 font-semibold ${textClass}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
                          <span>{order.state}</span>
                        </span>
                        <span className="font-semibold text-ink">#{order.id}</span>
                        <span className="text-muted">
                          {order.price_usd_th_day !== null
                            ? `$${order.price_usd_th_day.toFixed(2)}/TH/d`
                            : ""}
                          {order.speed_ths !== null ? ` · ${order.speed_ths.toFixed(0)} TH/s` : ""}
                        </span>
                      </div>

                      {onPreviewCancelOrder && onConfirmCancelOrder && (
                        <div className="flex items-center gap-1.5">
                          {preview ? (
                            <>
                              <span className="font-mono text-status-maturing tabular-nums">
                                Refund ${preview.refundable_usd?.toFixed(2) ?? "0.00"}
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleInlineConfirmCancel(order.id)}
                                className="rounded bg-status-critical px-2 py-0.5 font-semibold text-white disabled:opacity-50"
                              >
                                Confirm Cancel
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  setCancelPreviews((prev) => {
                                    const next = { ...prev };
                                    delete next[order.id];
                                    return next;
                                  })
                                }
                                className="text-muted hover:text-ink"
                              >
                                Dismiss
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleInlinePreviewCancel(order.id)}
                              className="rounded border border-hairline bg-canvas px-2 py-0.5 font-medium text-muted transition-colors hover:border-status-critical hover:text-status-critical disabled:opacity-50"
                            >
                              {isBusy ? "Checking..." : "Cancel Bid"}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {lastResult && (
        <div
          role="status"
          className={`mt-2 text-xs ${
            lastResult.tone === "success"
              ? "text-status-healthy"
              : lastResult.tone === "warn"
                ? "text-status-maturing"
                : "text-status-critical"
          }`}
        >
          {lastResult.message}
        </div>
      )}

      {/* Sleek Centered Order Confirmation Pop-Up Modal */}
      {modalOpen && targetBid !== null && (
        <div
          id="one-click-order-modal-backdrop"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) {
              setModalOpen(false);
            }
          }}
        >
          <div
            id="one-click-order-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="one-click-modal-title"
            className="w-full max-w-md overflow-hidden rounded-2xl border border-hairline bg-surface-elevated shadow-xl"
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Zap className="h-4 w-4 shrink-0 text-baton" aria-hidden="true" />
                  <h3
                    id="one-click-modal-title"
                    className="text-sm font-semibold tracking-[-0.015em] text-ink"
                  >
                    {forcedAboveMedian
                      ? "Force TideHash Market Fill"
                      : isBestMarketRate
                        ? "Quick Fill TideHash Order"
                        : "Queue TideHash Limit Bid"}
                  </h3>
                </div>
                <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                  {assessment.available && assessment.tidehashFillUsdThDay !== null ? (
                    <>
                      TideHash ${assessment.tidehashFillUsdThDay.toFixed(2)}/TH/d
                      {mrrP50 !== null ? ` · MRR P50 $${mrrP50.toFixed(2)}` : ""}
                      {assessment.spreadVsMrrPct !== null
                        ? ` (${assessment.spreadVsMrrPct >= 0 ? "+" : ""}${assessment.spreadVsMrrPct.toFixed(1)}%)`
                        : ""}
                    </>
                  ) : (
                    <>Synced to calculator ask &amp; {assessment.speedThs} TH/s target</>
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setModalOpen(false)}
                aria-label="Close order confirmation"
                className="rounded-lg p-1 text-muted transition-colors hover:bg-canvas hover:text-ink disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="divide-y divide-hairline px-5">
              {/* Currency Toggle (USDC / BTC / XBT) & Limit Presets */}
              <div className="space-y-3 py-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted">Display &amp; Settlement</span>
                  <div
                    role="group"
                    aria-label="Order currency denomination"
                    className="inline-flex rounded-lg border border-hairline bg-surface p-0.5"
                  >
                    {CURRENCY_OPTIONS.map((asset) => {
                      const active = currency === asset;
                      const unavailable =
                        (asset === "BTC" && (!btcUsd || btcUsd <= 0)) ||
                        (asset === "XBT" && (!xbtUsd || xbtUsd <= 0));
                      return (
                        <button
                          key={asset}
                          id={`modal-currency-${asset.toLowerCase()}`}
                          type="button"
                          disabled={unavailable}
                          onClick={() => setCurrency(asset)}
                          className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition-colors disabled:opacity-40 ${
                            active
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

                {/* Limit Bid Presets (shown when not in Best-Market instant mode) */}
                {!isBestMarketRate && (
                  <div className="space-y-2">
                    {!forcedAboveMedian && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-muted">Limit Bid</span>
                        <div
                          role="group"
                          aria-label="Limit bid presets"
                          className="flex w-full flex-wrap items-center gap-1 rounded-xl border border-hairline bg-surface p-1"
                        >
                          {calcDiffersFromP50 && calcBid !== null && (
                            <button
                              id="limit-preset-calc"
                              type="button"
                              onClick={() => setLimitPreset("calc")}
                              className={`flex-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-center font-mono text-[11px] font-medium tabular-nums transition-colors ${
                                limitPreset === "calc"
                                  ? "bg-surface-elevated text-ink shadow-subtle"
                                  : "text-muted hover:text-ink"
                              }`}
                            >
                              Calc (${calcBid.toFixed(2)})
                            </button>
                          )}
                          {mrrP50 !== null && (
                            <button
                              id="limit-preset-p50"
                              type="button"
                              onClick={() => setLimitPreset("p50")}
                              className={`flex-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-center font-mono text-[11px] font-medium tabular-nums transition-colors ${
                                limitPreset === "p50"
                                  ? "bg-surface-elevated text-ink shadow-subtle"
                                  : "text-muted hover:text-ink"
                              }`}
                            >
                              MRR P50 (${mrrP50.toFixed(2)})
                            </button>
                          )}
                          {minus5Bid !== null && (
                            <button
                              id="limit-preset-minus5"
                              type="button"
                              onClick={() => setLimitPreset("minus5")}
                              className={`flex-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-center font-mono text-[11px] font-medium tabular-nums transition-colors ${
                                limitPreset === "minus5"
                                  ? "bg-surface-elevated text-ink shadow-subtle"
                                  : "text-muted hover:text-ink"
                              }`}
                            >
                              -5% (${minus5Bid.toFixed(2)})
                            </button>
                          )}
                          {p25Bid !== null && (
                            <button
                              id="limit-preset-p25"
                              type="button"
                              onClick={() => setLimitPreset("p25")}
                              className={`flex-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-center font-mono text-[11px] font-medium tabular-nums transition-colors ${
                                limitPreset === "p25"
                                  ? "bg-surface-elevated text-ink shadow-subtle"
                                  : "text-muted hover:text-ink"
                              }`}
                            >
                              MRR P25 (${p25Bid.toFixed(2)})
                            </button>
                          )}
                          <button
                            id="limit-preset-custom"
                            type="button"
                            onClick={() => {
                              if (!customBidInput) {
                                const seed = calcBid ?? mrrP50 ?? assessment.tidehashFillUsdThDay;
                                if (seed !== null) setCustomBidInput(seed.toFixed(2));
                              }
                              if (!customSpeedInput) {
                                setCustomSpeedInput(String(assessment.speedThs));
                              }
                              if (!customDurationInput) {
                                setCustomDurationInput(String(assessment.durationHours));
                              }
                              setLimitPreset("custom");
                            }}
                            className={`flex-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-center font-mono text-[11px] font-medium transition-colors ${
                              limitPreset === "custom"
                                ? "bg-surface-elevated text-ink shadow-subtle"
                                : "text-muted hover:text-ink"
                            }`}
                          >
                            Custom
                          </button>
                        </div>
                      </div>
                    )}

                    {!forcedAboveMedian && limitPreset === "custom" && (
                      <div className="grid grid-cols-3 gap-2 rounded-xl border border-hairline bg-surface/60 p-2.5">
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor="limit-custom-bid"
                            className="text-[11px] font-medium text-muted"
                          >
                            Bid ($/TH/d)
                          </label>
                          <input
                            id="limit-custom-bid"
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={customBidInput}
                            onChange={(e) => setCustomBidInput(e.target.value)}
                            className="h-8 w-full rounded-lg border border-hairline bg-surface-elevated px-2.5 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor="limit-custom-speed"
                            className="text-[11px] font-medium text-muted"
                          >
                            Speed (TH/s)
                          </label>
                          <input
                            id="limit-custom-speed"
                            type="number"
                            step="1"
                            min="1"
                            value={customSpeedInput}
                            onChange={(e) => setCustomSpeedInput(e.target.value)}
                            className="h-8 w-full rounded-lg border border-hairline bg-surface-elevated px-2.5 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor="limit-custom-duration"
                            className="text-[11px] font-medium text-muted"
                          >
                            Duration (h)
                          </label>
                          <input
                            id="limit-custom-duration"
                            type="number"
                            step="1"
                            min="1"
                            max="720"
                            value={customDurationInput}
                            onChange={(e) => setCustomDurationInput(e.target.value)}
                            className="h-8 w-full rounded-lg border border-hairline bg-surface-elevated px-2.5 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
                          />
                        </div>
                      </div>
                    )}

                    {/* Force Market Fill secondary override when TideHash > MRR P50 */}
                    {isAboveMedian && assessment.tidehashFillUsdThDay !== null && (
                      <div className="flex items-center justify-between pt-0.5">
                        <button
                          id="one-click-force-market-btn"
                          type="button"
                          onClick={() => setForcedAboveMedian((prev) => !prev)}
                          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted underline-offset-2 transition-colors hover:text-status-maturing hover:underline"
                        >
                          <AlertTriangle
                            className="h-3 w-3 shrink-0 text-status-maturing"
                            aria-hidden="true"
                          />
                          <span>
                            {forcedAboveMedian
                              ? "Switch back to Limit Bid (at or below MRR median)"
                              : `Force Market Fill ($${assessment.tidehashFillUsdThDay.toFixed(2)} · above median)`}
                          </span>
                        </button>
                      </div>
                    )}

                    {forcedAboveMedian && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-status-maturing/35 bg-status-maturing/10 px-3 py-2 text-xs text-status-maturing"
                      >
                        <AlertTriangle
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          <span className="font-semibold">Paying above MRR median:</span> TideHash
                          market fill (${targetBid.toFixed(2)}/TH/d) is{" "}
                          {assessment.spreadVsMrrPct !== null
                            ? `+${assessment.spreadVsMrrPct.toFixed(1)}%`
                            : "above"}{" "}
                          MRR P50 (${mrrP50?.toFixed(2)}). Confirm only if you want immediate
                          TideHash fill instead of queuing a limit bid.
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Receipt-Style Order Summary */}
              <div className="space-y-2 py-4 text-xs">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-muted">Bid Rate</span>
                  <div className="text-right font-mono tabular-nums">
                    <span className="font-semibold text-ink">{rateDisplay?.primary ?? "—"}</span>
                    {rateDisplay?.secondary && (
                      <span className="ml-1.5 text-[11px] text-muted">
                        ({rateDisplay.secondary})
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-muted">Hashrate &amp; Duration</span>
                  <div className="text-right font-mono tabular-nums">
                    <span className="font-semibold text-ink">
                      {confirmSpeed} TH/s × {effectiveDurationHours}h
                    </span>
                    {targetExceedsCap && targetCappedSpeed !== null && (
                      <span className="ml-1.5 text-[11px] font-medium text-status-maturing">
                        (${assessment.maxOrderUsd.toFixed(0)} cap)
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-muted">Est. Total</span>
                  <div className="text-right font-mono tabular-nums">
                    <span className="text-sm font-semibold text-ink">
                      {totalDisplay?.primary ?? "—"}
                    </span>
                    {totalDisplay?.secondary && (
                      <span className="ml-1.5 text-[11px] text-muted">
                        ({totalDisplay.secondary})
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-muted">Pool Target</span>
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span className="truncate text-ink">{poolHost}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setModalOpen(false);
                        onCustomizeOrder(targetBid, confirmSpeed, currency);
                      }}
                      className="font-sans font-medium text-baton hover:underline"
                    >
                      Customize
                    </button>
                  </div>
                </div>

                {capExhausted && (
                  <p className="pt-1 font-mono text-[11px] font-medium text-status-critical">
                    ${MAX_ORDER_USD} 24h order cap reached — wait for daily reset or cancel an open
                    order.
                  </p>
                )}
              </div>

              {/* Funding Selector (Pro users) */}
              {!isAdminSession && (
                <div className="space-y-2 py-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-muted">Funding Source</span>
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      Prepaid: {formatShortAmount(prepaidBalanceUsd, currency, btcUsd, xbtUsd)}
                    </span>
                  </div>

                  {canUsePrepaidForConfirm ? (
                    <div className="grid grid-cols-2 gap-1 rounded-lg border border-hairline bg-surface p-0.5">
                      <button
                        type="button"
                        onClick={() => setSelectedPaymentMode("prepaid_balance")}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          effectivePaymentMode === "prepaid_balance"
                            ? "bg-surface-elevated text-ink shadow-subtle"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        Prepaid · Instant
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedPaymentMode("pay_per_order")}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          effectivePaymentMode === "pay_per_order"
                            ? "bg-surface-elevated text-ink shadow-subtle"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        Pay-Per-Order ({currency})
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-ink">
                        Pay-Per-Order {currency} Invoice
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setModalOpen(false);
                          onOpenWallet("prepaid", confirmCost, currency);
                        }}
                        className="inline-flex items-center gap-1 font-medium text-baton hover:underline"
                      >
                        <Wallet className="h-3 w-3" aria-hidden="true" />
                        <span>or Pre-Fund ($500 max)</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-hairline bg-canvas/50 px-5 py-3.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setModalOpen(false)}
                className="inline-flex h-9 items-center rounded-lg border border-hairline bg-surface-elevated px-3.5 text-xs font-medium text-muted transition-colors hover:text-ink disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                id="one-click-confirm-submit-btn"
                type="button"
                disabled={submitting || capExhausted}
                onClick={() => void handleConfirmSubmit()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-baton px-4 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-baton-hover disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {submitting
                    ? "Submitting..."
                    : isAdminSession || effectivePaymentMode === "prepaid_balance"
                      ? forcedAboveMedian
                        ? "Force Market Fill"
                        : "Confirm & Dispatch"
                      : `Lock ${currency} Invoice`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
