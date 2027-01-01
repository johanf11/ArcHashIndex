"use client";

import { useEffect, useState } from "react";
import { Lock, RefreshCw, Wallet, X } from "lucide-react";
import {
  OrderInvoicePaymentCard,
  PrepaidBalanceDepositCard,
  TideHashTopupInvoiceCard,
} from "./DepositPaymentCard";
import {
  MAX_PREPAID_BALANCE_USD,
  TIDEHASH_TOPUP_MAX_USD,
  TIDEHASH_TOPUP_MIN_USD,
} from "@/lib/execution-wallet";
import { formatUtcTimestamp } from "@/lib/format";
import { ARC_POOL_CONFIG } from "@/lib/pool-config";
import type {
  PartnerDeskOverviewPayload,
  ProExecutionOverviewPayload,
  ProOrderInvoiceRecord,
  TideHashTopupInvoice,
  WalletDepositAsset,
} from "@/lib/types";

export type WalletDrawerTab = "invoice" | "prepaid";

export interface ExecutionWalletDrawerProps {
  open: boolean;
  initialTab?: WalletDrawerTab;
  onClose: () => void;
  isAdminSession: boolean;
  verifiedAddress: string | null;
  btcUsd: number | null;
  xbtUsd: number | null;
  prefundSuggestedUsd?: number | null;
  preferredAsset?: WalletDepositAsset;
  // Active pay-per-order invoice selected for checkout
  selectedInvoice: ProOrderInvoiceRecord | null;
  onSelectInvoice: (invoice: ProOrderInvoiceRecord | null) => void;
  // Pro self-serve state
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
  onCancelUnpaidInvoice: (invoiceId: string) => Promise<void>;
  onSubmitPrepaidDeposit: (payload: {
    asset: WalletDepositAsset;
    quotedUsd: number;
    expectedAssetAmount: number;
    spotRateUsd: number;
    txid: string;
  }) => Promise<boolean>;
  onSavePoolDefaults: (poolUrl: string, worker: string) => Promise<boolean>;
  // Operator master state
  adminOverview: PartnerDeskOverviewPayload | null;
  adminTopupInvoice: TideHashTopupInvoice | null;
  adminTopupBusy: boolean;
  onRequestAdminTopup: (amountUsd: number, payMethod: string) => Promise<void>;
  onCheckAdminTopupSettlement?: (invoiceId?: string | null) => Promise<unknown>;
  onRefreshAdminOverview: () => Promise<void>;
  onDismissAdminInvoice: () => void;
  drawerNotice: { tone: "info" | "success" | "warn" | "error"; title: string; detail?: string } | null;
}

export function ExecutionWalletDrawer({
  open,
  initialTab = "invoice",
  onClose,
  isAdminSession,
  verifiedAddress,
  btcUsd,
  xbtUsd,
  prefundSuggestedUsd = null,
  preferredAsset = "USDC",
  selectedInvoice,
  onSelectInvoice,
  proAuthStatus,
  proExecutionToken,
  proOverview,
  proLoading,
  proAuthBusy,
  proAuthError,
  onUnlockOrSetupPro,
  onRefreshProOverview,
  onSubmitInvoicePayment,
  onCancelUnpaidInvoice,
  onSubmitPrepaidDeposit,
  onSavePoolDefaults,
  adminOverview,
  adminTopupInvoice,
  adminTopupBusy,
  onRequestAdminTopup,
  onCheckAdminTopupSettlement,
  onRefreshAdminOverview,
  onDismissAdminInvoice,
  drawerNotice,
}: ExecutionWalletDrawerProps) {
  const [drawerTab, setDrawerTab] = useState<WalletDrawerTab>(initialTab);
  const [passphrase, setPassphrase] = useState("");
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [submittingDeposit, setSubmittingDeposit] = useState(false);
  const [poolUrl, setPoolUrl] = useState(ARC_POOL_CONFIG.STRATUM_URL);
  const [worker, setWorker] = useState("");
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [defaultsSaved, setDefaultsSaved] = useState(false);

  const [adminAmount, setAdminAmount] = useState("100");
  const [adminPayMethod, setAdminPayMethod] = useState<"BTC" | "XBT">("BTC");
  const [adminAmountError, setAdminAmountError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDrawerTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (proOverview?.account) {
      setPoolUrl(proOverview.account.default_pool_url || ARC_POOL_CONFIG.STRATUM_URL);
      setWorker(proOverview.account.default_worker || "");
    }
  }, [proOverview]);

  useEffect(() => {
    if (!open) return;
    function handleEsc(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleEsc);
    return () => document.removeEventListener("keydown", handleEsc);
  }, [open, onClose]);

  if (!open) return null;

  const isProMode = !isAdminSession && Boolean(verifiedAddress);
  const invoices = proOverview?.invoices ?? [];
  const deposits = proOverview?.deposits ?? [];

  const activeInvoice =
    (selectedInvoice && invoices.find((i) => i.id === selectedInvoice.id)) ||
    selectedInvoice ||
    invoices.find((i) => i.status === "awaiting_payment") ||
    null;

  async function handlePassphraseSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const mode = proAuthStatus?.has_account ? "unlock" : "setup";
    const ok = await onUnlockOrSetupPro(passphrase, mode);
    if (ok) {
      setPassphrase("");
    }
  }

  async function handleSaveDefaults(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingDefaults(true);
    setDefaultsSaved(false);
    try {
      const ok = await onSavePoolDefaults(poolUrl, worker);
      if (ok) {
        setDefaultsSaved(true);
        window.setTimeout(() => setDefaultsSaved(false), 2000);
      }
    } finally {
      setSavingDefaults(false);
    }
  }

  return (
    <div
      id="execution-wallet-drawer"
      role="dialog"
      aria-modal="true"
      aria-label={isAdminSession ? "Operator Master Wallet" : "Execution Wallet and Order Checkout"}
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-lg flex-col border-l border-hairline bg-canvas text-ink shadow-xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-hairline px-5 py-4">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-baton" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold tracking-[-0.015em] text-ink">
                {isAdminSession ? "Operator Master Wallet" : "Execution Wallet & Checkout"}
              </h2>
              <p className="font-mono text-[11px] text-muted">
                {isAdminSession
                  ? "TideHash Partner Balance · Direct Top-Up"
                  : verifiedAddress
                    ? `${verifiedAddress.slice(0, 12)}...${verifiedAddress.slice(-6)} · $${MAX_PREPAID_BALANCE_USD} Max Cap`
                    : `Pay-Per-Order or $${MAX_PREPAID_BALANCE_USD} Max Prepaid`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={proLoading}
              onClick={() =>
                void (isAdminSession ? onRefreshAdminOverview() : onRefreshProOverview())
              }
              aria-label="Refresh wallet and checkout state"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-surface-elevated text-muted transition-colors hover:border-baton hover:text-baton disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${proLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>
            <button
              id="close-wallet-drawer-btn"
              type="button"
              onClick={onClose}
              aria-label="Close wallet drawer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-surface-elevated text-muted transition-colors hover:border-hairline-strong hover:text-ink"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* Flat Readout Strip */}
          <div className="grid grid-cols-2 divide-x divide-hairline border-y border-hairline py-3.5">
            <div className="pr-4">
              <div className="text-[11px] font-medium text-muted">
                {isAdminSession
                  ? "Master Balance"
                  : `Prepaid Balance ($${MAX_PREPAID_BALANCE_USD} max)`}
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                {isAdminSession
                  ? adminOverview?.balance?.balance_usd !== null &&
                    adminOverview?.balance?.balance_usd !== undefined
                    ? `$${adminOverview.balance.balance_usd.toLocaleString("en-US", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}`
                    : "—"
                  : proOverview
                    ? `$${proOverview.account.balance_usd.toFixed(2)}`
                    : "—"}
              </div>
            </div>
            <div className="pl-4">
              <div className="text-[11px] font-medium text-muted">
                {isAdminSession ? "Daily Cap Left" : "24h Cap Left ($500)"}
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                {isAdminSession
                  ? adminOverview?.balance?.daily_remaining_usd !== null &&
                    adminOverview?.balance?.daily_remaining_usd !== undefined
                    ? `$${adminOverview.balance.daily_remaining_usd.toFixed(2)}`
                    : "—"
                  : proOverview
                    ? `$${proOverview.account.daily_remaining_usd.toFixed(2)}`
                    : "—"}
              </div>
            </div>
          </div>

          {drawerNotice && (
            <div
              role="alert"
              className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                drawerNotice.tone === "success"
                  ? "border-status-healthy/30 bg-status-healthy/10 text-status-healthy"
                  : drawerNotice.tone === "warn"
                    ? "border-status-maturing/30 bg-status-maturing/10 text-status-maturing"
                    : drawerNotice.tone === "error"
                      ? "border-status-critical/30 bg-status-critical/10 text-status-critical"
                      : "border-hairline bg-surface text-ink"
              }`}
            >
              <span className="font-semibold">{drawerNotice.title}</span>
              {drawerNotice.detail && <span className="ml-1.5 opacity-90">{drawerNotice.detail}</span>}
            </div>
          )}

          {/* Self-Serve Pro Dual-Mode View */}
          {isProMode && (
            <>
              {proAuthStatus && !proAuthStatus.schema_ready ? (
                <div className="rounded-xl border border-status-maturing/30 bg-status-maturing/10 p-4 text-xs text-status-maturing">
                  <div className="font-semibold">Execution tables not migrated yet</div>
                  <p className="mt-1 leading-relaxed opacity-90">
                    Apply migration <code className="font-mono">011_pro_execution_wallet.sql</code>{" "}
                    in Supabase to enable pay-per-order invoices and capped prepaid balances.
                  </p>
                </div>
              ) : !proExecutionToken ? (
                <form
                  id="wallet-passphrase-form"
                  onSubmit={handlePassphraseSubmit}
                  className="rounded-xl border border-hairline bg-surface-elevated p-4"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                    <Lock className="h-3.5 w-3.5 text-baton" aria-hidden="true" />
                    <span>
                      {proAuthStatus?.has_account
                        ? "Unlock Execution Wallet"
                        : "Set Execution Passphrase"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    {proAuthStatus?.has_account
                      ? "Enter your passphrase to pay order invoices, pre-fund up to $500, or dispatch TideHash orders."
                      : "Set a short passphrase (6+ characters) bound to your Pro XBT address. Choose pay-per-order or a $500-capped prepaid balance."}
                  </p>
                  <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <label
                        htmlFor="execution-passphrase-input"
                        className="block text-xs font-medium text-muted"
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
                        placeholder="At least 6 characters"
                        className="h-9 w-full rounded-lg border border-hairline bg-canvas px-3 text-xs text-ink focus:border-baton focus:bg-surface-elevated focus:outline-none"
                      />
                    </div>
                    <button
                      id="execution-passphrase-submit-btn"
                      type="submit"
                      disabled={proAuthBusy || passphrase.trim().length < 6}
                      className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg bg-baton px-4 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-baton-hover disabled:opacity-50"
                    >
                      {proAuthBusy
                        ? "Verifying..."
                        : proAuthStatus?.has_account
                          ? "Unlock"
                          : "Activate"}
                    </button>
                  </div>
                  {proAuthError && (
                    <p className="mt-2 text-xs font-medium text-status-critical">{proAuthError}</p>
                  )}
                </form>
              ) : (
                <>
                  {proOverview && !proOverview.configured && (
                    <div className="rounded-xl border border-status-maturing/30 bg-status-maturing/10 px-3.5 py-2.5 text-xs text-status-maturing">
                      Live TideHash dispatch requires the server-side TideHash Partner API key.
                    </div>
                  )}

                  {/* Dual Mode Switcher: Pay Order Invoice vs. Prepaid Balance ($500 max) */}
                  <div
                    role="tablist"
                    aria-label="Funding mode"
                    className="grid grid-cols-2 rounded-lg border border-hairline bg-surface p-0.5"
                  >
                    <button
                      id="drawer-tab-invoice"
                      role="tab"
                      type="button"
                      aria-selected={drawerTab === "invoice"}
                      onClick={() => setDrawerTab("invoice")}
                      className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
                        drawerTab === "invoice"
                          ? "bg-surface-elevated text-ink shadow-subtle"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      Pay Order Invoice
                    </button>
                    <button
                      id="drawer-tab-prepaid"
                      role="tab"
                      type="button"
                      aria-selected={drawerTab === "prepaid"}
                      onClick={() => setDrawerTab("prepaid")}
                      className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
                        drawerTab === "prepaid"
                          ? "bg-surface-elevated text-ink shadow-subtle"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      Prepaid (${MAX_PREPAID_BALANCE_USD} max)
                    </button>
                  </div>

                  {drawerTab === "invoice" ? (
                    <>
                      {activeInvoice ? (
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
                          submitting={submittingPayment}
                          onSubmitPaymentTxid={async (payload) => {
                            setSubmittingPayment(true);
                            try {
                              return await onSubmitInvoicePayment(payload);
                            } finally {
                              setSubmittingPayment(false);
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
                      ) : (
                        <div className="rounded-xl border border-hairline bg-surface-elevated p-4 text-xs text-muted">
                          <div className="font-semibold text-ink">No unpaid order invoice active</div>
                          <p className="mt-1 leading-relaxed">
                            Use the <span className="font-semibold text-ink">One-Click TideHash</span>{" "}
                            bar under the calculator or open a custom order in the Execution Desk to
                            lock an exact BTC, XBT, or USDC invoice—or switch to{" "}
                            <button
                              type="button"
                              onClick={() => setDrawerTab("prepaid")}
                              className="font-semibold text-baton hover:underline"
                            >
                              Prepaid ($500 max)
                            </button>{" "}
                            for rapid instant fills.
                          </p>
                        </div>
                      )}

                      {invoices.length > 0 && (
                        <div className="border-t border-hairline pt-4">
                          <div className="mb-2 text-xs font-semibold text-ink">
                            Recent Order Invoices
                          </div>
                          <div className="divide-y divide-hairline border-y border-hairline">
                            {invoices.slice(0, 6).map((inv) => (
                              <button
                                key={inv.id}
                                type="button"
                                onClick={() => onSelectInvoice(inv)}
                                className={`flex w-full items-center justify-between gap-3 py-2.5 text-left text-xs transition-colors hover:bg-surface/40 ${
                                  activeInvoice?.id === inv.id ? "bg-surface/60 px-2" : ""
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-mono font-medium text-ink tabular-nums">
                                    ${inv.total_usd.toFixed(2)}{" "}
                                    <span className="text-muted">
                                      ({inv.speed_ths} TH/s @ ${inv.price_usd_th_day.toFixed(2)})
                                    </span>
                                  </div>
                                  <div className="truncate font-mono text-[10px] text-muted">
                                    #{inv.id.slice(0, 8)} ·{" "}
                                    {inv.payment_mode === "prepaid_balance"
                                      ? "Prepaid"
                                      : "Pay-Per-Order"}{" "}
                                    · {formatUtcTimestamp(inv.created_at)}
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 font-mono text-[11px] font-semibold capitalize ${
                                    inv.status === "dispatched"
                                      ? "text-status-healthy"
                                      : inv.status === "payment_submitted"
                                        ? "text-baton"
                                        : inv.status === "rejected" || inv.status === "cancelled"
                                          ? "text-status-critical"
                                          : "text-status-maturing"
                                  }`}
                                >
                                  {inv.status.replace(/_/g, " ")}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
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
                        submitting={submittingDeposit}
                        onSubmitDeposit={async (payload) => {
                          setSubmittingDeposit(true);
                          try {
                            return await onSubmitPrepaidDeposit(payload);
                          } finally {
                            setSubmittingDeposit(false);
                          }
                        }}
                      />

                      {deposits.length > 0 && (
                        <div className="border-t border-hairline pt-4">
                          <div className="mb-2 text-xs font-semibold text-ink">
                            Recent Pre-Fund Deposits
                          </div>
                          <div className="divide-y divide-hairline border-y border-hairline">
                            {deposits.slice(0, 6).map((dep) => (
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
                    </>
                  )}

                  {/* Default Stratum Pool & Worker (used by 1-Click Orders) */}
                  <form
                    onSubmit={handleSaveDefaults}
                    className="border-t border-hairline pt-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-ink">
                        1-Click Mining Destination
                      </span>
                      {defaultsSaved && (
                        <span className="text-[11px] font-medium text-status-healthy">
                          Saved ✓
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <label
                          htmlFor="wallet-default-pool"
                          className="block text-xs font-medium text-muted"
                        >
                          Pool Stratum URL
                        </label>
                        <input
                          id="wallet-default-pool"
                          type="text"
                          value={poolUrl}
                          onChange={(e) => setPoolUrl(e.target.value)}
                          className="h-9 w-full rounded-lg border border-hairline bg-surface-elevated px-3 font-mono text-xs text-ink focus:border-baton focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label
                          htmlFor="wallet-default-worker"
                          className="block text-xs font-medium text-muted"
                        >
                          Worker Name
                        </label>
                        <input
                          id="wallet-default-worker"
                          type="text"
                          placeholder={ARC_POOL_CONFIG.WORKER_FORMAT}
                          value={worker}
                          onChange={(e) => setWorker(e.target.value)}
                          className="h-9 w-full rounded-lg border border-hairline bg-surface-elevated px-3 font-mono text-xs text-ink focus:border-baton focus:outline-none"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingDefaults}
                        className="rounded-lg border border-hairline bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-baton hover:text-baton disabled:opacity-50"
                      >
                        {savingDefaults ? "Saving..." : "Save Mining Defaults"}
                      </button>
                    </div>
                  </form>
                </>
              )}
            </>
          )}

          {/* Operator Admin Master Top-Up Mode */}
          {isAdminSession && (
            <div className="space-y-4">
              {!adminOverview?.configured && (
                <div className="rounded-xl border border-status-maturing/30 bg-status-maturing/10 px-3.5 py-2.5 text-xs text-status-maturing">
                  Configure the server-side TideHash Partner API key to enable live master top-ups
                  and order dispatch.
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const amt = Number(adminAmount);
                  if (
                    !Number.isFinite(amt) ||
                    amt < TIDEHASH_TOPUP_MIN_USD ||
                    amt > TIDEHASH_TOPUP_MAX_USD
                  ) {
                    setAdminAmountError(
                      `Enter a top-up amount between $${TIDEHASH_TOPUP_MIN_USD} and $${TIDEHASH_TOPUP_MAX_USD.toLocaleString("en-US")}.`
                    );
                    return;
                  }
                  setAdminAmountError(null);
                  void onRequestAdminTopup(amt, adminPayMethod);
                }}
                className="space-y-4 rounded-xl border border-hairline bg-surface-elevated p-4"
              >
                <div className="text-xs font-semibold text-ink">
                  Fund Master TideHash Partner Balance
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="drawer-admin-topup-amount"
                      className="block text-xs font-medium text-muted"
                    >
                      Top-Up Amount (USD · $5–$100k)
                    </label>
                    <input
                      id="drawer-admin-topup-amount"
                      type="number"
                      min={TIDEHASH_TOPUP_MIN_USD}
                      max={TIDEHASH_TOPUP_MAX_USD}
                      step="0.01"
                      value={adminAmount}
                      onChange={(e) => {
                        setAdminAmount(e.target.value);
                        setAdminAmountError(null);
                      }}
                      className="h-9 w-full rounded-lg border border-hairline bg-canvas px-3 font-mono text-xs text-ink tabular-nums focus:border-baton focus:bg-surface-elevated focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="drawer-admin-topup-currency"
                      className="block text-xs font-medium text-muted"
                    >
                      Pay Method (On-Chain)
                    </label>
                    <select
                      id="drawer-admin-topup-currency"
                      value={adminPayMethod}
                      onChange={(e) =>
                        setAdminPayMethod(e.target.value === "XBT" ? "XBT" : "BTC")
                      }
                      className="h-9 w-full rounded-lg border border-hairline bg-canvas px-3 font-mono text-xs text-ink focus:border-baton focus:bg-surface-elevated focus:outline-none"
                    >
                      <option value="BTC">BTC (On-Chain)</option>
                      <option value="XBT">XBT (On-Chain)</option>
                    </select>
                  </div>
                </div>
                {adminAmountError && (
                  <p role="alert" className="text-xs font-medium text-status-critical">
                    {adminAmountError}
                  </p>
                )}
                <p className="text-[11px] leading-relaxed text-muted">
                  TideHash Partner API top-ups support on-chain BTC and XBT only (USDC is web-only
                  on TideHash). Bounds: $5–$100,000; the $500/day cap applies to order spend only.
                </p>
                <button
                  type="submit"
                  disabled={adminTopupBusy || !adminOverview?.configured}
                  className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-baton px-4 text-xs font-semibold text-white transition-colors hover:bg-baton-hover disabled:opacity-50"
                >
                  {adminTopupBusy ? "Requesting Invoice..." : "Generate TideHash Top-Up Invoice"}
                </button>
              </form>

              {adminTopupInvoice && (
                <TideHashTopupInvoiceCard
                  invoice={adminTopupInvoice}
                  onCheckSettlement={() =>
                    void (onCheckAdminTopupSettlement
                      ? onCheckAdminTopupSettlement(
                          adminTopupInvoice.invoice_id ?? adminTopupInvoice.id
                        )
                      : onRefreshAdminOverview())
                  }
                  onDismiss={onDismissAdminInvoice}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
