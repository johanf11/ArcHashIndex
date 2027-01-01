"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, RefreshCw, ShieldCheck, TriangleAlert, X } from "lucide-react";
import {
  computeDepositAssetAmount,
  getAllowedTideHashCheckoutHosts,
  MAX_PREPAID_BALANCE_USD,
  validateCheckoutUrl,
  VERIFIED_TIDEHASH_SISTER_BTCPAY_HOST,
  WALLET_DEPOSIT_PRESETS_USD,
} from "@/lib/execution-wallet";
import { formatUtcTimestamp } from "@/lib/format";
import type {
  ProOrderInvoiceRecord,
  TideHashTopupInvoice,
  WalletDepositAsset,
} from "@/lib/types";

export interface OrderInvoicePaymentCardProps {
  invoice: ProOrderInvoiceRecord;
  btcUsd: number | null;
  xbtUsd: number | null;
  defaultAsset?: WalletDepositAsset;
  depositAddresses: {
    BTC: string | null;
    XBT: string | null;
    USDC: string | null;
    USDC_NETWORK: string;
  };
  submitting: boolean;
  onSubmitPaymentTxid: (payload: {
    invoiceId: string;
    asset: WalletDepositAsset;
    expectedAssetAmount: number;
    spotRateUsd: number;
    txid: string;
  }) => Promise<boolean>;
  onCancelInvoice?: (invoiceId: string) => Promise<void>;
}

/**
 * Pay-Per-Order BTC / XBT / USDC settlement card locked to a single order invoice (<= $500).
 * Zero stored balance needed: pays strictly for this order before TideHash dispatch.
 */
export function OrderInvoicePaymentCard({
  invoice,
  btcUsd,
  xbtUsd,
  defaultAsset = "USDC",
  depositAddresses,
  submitting,
  onSubmitPaymentTxid,
  onCancelInvoice,
}: OrderInvoicePaymentCardProps) {
  const [asset, setAsset] = useState<WalletDepositAsset>(invoice.asset ?? defaultAsset);
  const [txid, setTxid] = useState(invoice.txid ?? "");
  const [copiedKey, setCopiedKey] = useState<"address" | "amount" | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setAsset(invoice.asset ?? defaultAsset);
    setTxid(invoice.txid ?? "");
    setLocalError(null);
  }, [invoice.id, invoice.asset, invoice.txid, defaultAsset]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const quote = computeDepositAssetAmount({
    amountUsd: invoice.total_usd,
    asset,
    btcUsd,
    xbtUsd,
  });

  const activeAddress = depositAddresses[asset];
  const networkHint =
    asset === "USDC"
      ? depositAddresses.USDC_NETWORK
      : asset === "XBT"
        ? "Bitcoin XBT (Blake2b)"
        : "Bitcoin (BTC Mainnet)";

  const formattedAssetAmount = quote
    ? `${quote.assetAmount.toFixed(quote.decimals)} ${asset}`
    : "—";

  async function handleCopy(key: "address" | "amount", value: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const input = document.createElement("input");
      input.value = value;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
    }
    setCopiedKey(key);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 2000);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError(null);

    if (!quote) {
      setLocalError(`Live ${asset}/USD rate is unavailable right now.`);
      return;
    }
    if (!activeAddress) {
      setLocalError(`ArcXBT ${asset} receiving address is not configured yet.`);
      return;
    }
    const cleanTxid = txid.trim();
    if (cleanTxid.length < 8) {
      setLocalError("Paste the transaction ID (TXID / hash) after sending payment.");
      return;
    }

    const ok = await onSubmitPaymentTxid({
      invoiceId: invoice.id,
      asset,
      expectedAssetAmount: quote.assetAmount,
      spotRateUsd: quote.spotRateUsd,
      txid: cleanTxid,
    });
    if (ok) {
      setTxid("");
    }
  }

  const isAwaitingPayment = invoice.status === "awaiting_payment";

  return (
    <div id="order-invoice-payment-card" className="space-y-4">
      <div className="rounded-xl border border-hairline bg-surface-elevated p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink">
            Pay-Per-Order Invoice{" "}
            <span className="font-mono text-muted">#{invoice.id.slice(0, 8)}</span>
          </span>
          <span
            className={`font-mono text-[11px] font-semibold capitalize ${
              invoice.status === "dispatched"
                ? "text-status-healthy"
                : invoice.status === "payment_submitted"
                  ? "text-baton"
                  : invoice.status === "rejected" || invoice.status === "cancelled"
                    ? "text-status-critical"
                    : "text-status-maturing"
            }`}
          >
            {invoice.status.replace(/_/g, " ")}
          </span>
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-3 border-y border-hairline py-2.5 font-mono text-xs tabular-nums">
          <div>
            <div className="font-sans text-[11px] text-muted">Locked Order Terms</div>
            <div className="mt-0.5 font-semibold text-ink">
              {invoice.speed_ths} TH/s @ ${invoice.price_usd_th_day.toFixed(2)}/TH/d
            </div>
            <div className="text-[11px] text-muted">
              {invoice.duration_hours}h · {invoice.fill_mode === "one_click" ? "1-Click" : "Custom"}
            </div>
          </div>
          <div className="text-right">
            <div className="font-sans text-[11px] text-muted">Exact Total Due</div>
            <div className="mt-0.5 text-base font-semibold text-ink">
              ${invoice.total_usd.toFixed(2)}
            </div>
            <div className="text-[11px] text-muted">Pay-Per-Order</div>
          </div>
        </div>

        <div className="mt-2 truncate font-mono text-[11px] text-muted">
          Pool: <span className="text-ink">{invoice.pool_url}</span>
          {invoice.worker ? ` · ${invoice.worker}` : ""}
        </div>
      </div>

      {isAwaitingPayment ? (
        <>
          <div className="flex flex-col gap-1.5">
            <span className="block text-xs font-medium text-muted">Pay Exact Order With</span>
            <div
              role="group"
              aria-label="Order payment asset"
              className="grid grid-cols-3 rounded-lg border border-hairline bg-surface p-0.5"
            >
              {(["USDC", "BTC", "XBT"] as const).map((item) => (
                <button
                  key={item}
                  id={`order-pay-asset-${item.toLowerCase()}`}
                  type="button"
                  onClick={() => {
                    setAsset(item);
                    setLocalError(null);
                  }}
                  className={`rounded-md py-1.5 font-mono text-xs font-semibold transition-colors ${
                    asset === item
                      ? "bg-surface-elevated text-ink shadow-subtle"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-hairline bg-surface-elevated p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[11px] font-medium text-muted">Exact Amount to Send</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-ink tabular-nums">
                  {formattedAssetAmount}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                  = ${invoice.total_usd.toFixed(2)} USD · {networkHint}
                </div>
              </div>
              {quote && (
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy("amount", quote.assetAmount.toFixed(quote.decimals))
                  }
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-hairline bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-baton hover:text-baton"
                >
                  {copiedKey === "amount" ? (
                    <>
                      <Check className="h-3 w-3 text-status-healthy" aria-hidden="true" />
                      <span className="text-status-healthy">Copied ✓</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      <span>Copy Amt</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="border-t border-hairline pt-3">
              <div className="text-[11px] font-medium text-muted">
                ArcXBT {asset} Receiving Address
              </div>
              {activeAddress ? (
                <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-hairline bg-canvas px-3 py-2">
                  <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs font-medium text-ink">
                    {activeAddress}
                  </code>
                  <button
                    id="copy-order-pay-address-btn"
                    type="button"
                    onClick={() => void handleCopy("address", activeAddress)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-hairline bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-baton hover:text-baton"
                  >
                    {copiedKey === "address" ? (
                      <>
                        <Check className="h-3 w-3 text-status-healthy" aria-hidden="true" />
                        <span className="text-status-healthy">Copied ✓</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              ) : (
                <p className="mt-1.5 rounded-lg border border-status-maturing/30 bg-status-maturing/10 px-3 py-2 text-xs text-status-maturing">
                  {asset} receiving address is not configured yet. Set it in environment config to
                  accept {asset} payments.
                </p>
              )}
            </div>

            <form onSubmit={handleSubmit} className="border-t border-hairline pt-3 space-y-3">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="order-pay-txid-input"
                  className="block text-xs font-medium text-muted"
                >
                  Payment Transaction ID (TXID)
                </label>
                <input
                  id="order-pay-txid-input"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={`Paste ${asset} TXID to trigger TideHash dispatch`}
                  value={txid}
                  onChange={(e) => setTxid(e.target.value)}
                  className="h-9 w-full rounded-lg border border-hairline bg-canvas px-3 font-mono text-xs text-ink placeholder:text-muted focus:border-baton focus:bg-surface-elevated focus:outline-none"
                />
              </div>

              {localError && (
                <p role="alert" className="text-xs font-medium text-status-critical">
                  {localError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                {onCancelInvoice ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void onCancelInvoice(invoice.id)}
                    className="h-9 rounded-lg border border-hairline bg-canvas px-3 text-xs font-medium text-muted transition-colors hover:border-status-critical hover:text-status-critical disabled:opacity-50"
                  >
                    Void Invoice
                  </button>
                ) : (
                  <span className="text-[11px] text-muted">
                    Dispatches to TideHash once TXID confirms
                  </span>
                )}
                <button
                  id="order-pay-submit-btn"
                  type="submit"
                  disabled={submitting || !activeAddress || !quote}
                  className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg bg-baton px-4 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-baton-hover disabled:opacity-50"
                >
                  {submitting ? "Submitting..." : "Submit Payment TXID"}
                </button>
              </div>
            </form>
          </div>
        </>
      ) : (
        <div className="rounded-xl border border-hairline bg-surface-elevated p-4 text-xs space-y-1.5">
          {invoice.txid && (
            <div className="font-mono text-[11px] text-muted">
              TXID: <span className="break-all text-ink">{invoice.txid}</span>
            </div>
          )}
          {invoice.status === "payment_submitted" && (
            <p className="text-muted">
              Payment TXID received. Once verified, ArcXBT will immediately dispatch this exact
              order to TideHash.
            </p>
          )}
          {invoice.status === "dispatched" && invoice.tidehash_order_id && (
            <p className="font-medium text-status-healthy">
              Dispatched to TideHash as Order #{invoice.tidehash_order_id}.
            </p>
          )}
          {invoice.status === "cancelled" && invoice.refund_owed_usd > 0 && (
            <p className="font-medium text-status-maturing">
              Cancelled early — direct refund of ${invoice.refund_owed_usd.toFixed(2)} queued to
              your verified XBT address.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export interface PrepaidBalanceDepositCardProps {
  btcUsd: number | null;
  xbtUsd: number | null;
  remainingRoomUsd: number;
  depositAddresses: {
    BTC: string | null;
    XBT: string | null;
    USDC: string | null;
    USDC_NETWORK: string;
  };
  initialAmountUsd?: number | null;
  defaultAsset?: WalletDepositAsset;
  submitting: boolean;
  onSubmitDeposit: (payload: {
    asset: WalletDepositAsset;
    quotedUsd: number;
    expectedAssetAmount: number;
    spotRateUsd: number;
    txid: string;
  }) => Promise<boolean>;
}

/**
 * Capped ($500 max) Prepaid Balance pre-fund card for BTC, XBT, or USDC rapid execution.
 */
export function PrepaidBalanceDepositCard({
  btcUsd,
  xbtUsd,
  remainingRoomUsd,
  depositAddresses,
  initialAmountUsd = null,
  defaultAsset = "USDC",
  submitting,
  onSubmitDeposit,
}: PrepaidBalanceDepositCardProps) {
  const [asset, setAsset] = useState<WalletDepositAsset>(defaultAsset);
  useEffect(() => {
    setAsset(defaultAsset);
  }, [defaultAsset]);
  const [amountUsdInput, setAmountUsdInput] = useState<string>(() => {
    const target =
      initialAmountUsd && initialAmountUsd > 0 ? Math.ceil(initialAmountUsd) : 100;
    return String(Math.max(10, Math.min(Math.floor(remainingRoomUsd || MAX_PREPAID_BALANCE_USD), target)));
  });
  const [txid, setTxid] = useState("");
  const [copiedKey, setCopiedKey] = useState<"address" | "amount" | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialAmountUsd && initialAmountUsd > 0) {
      const clamped = Math.min(remainingRoomUsd, Math.ceil(initialAmountUsd));
      if (clamped >= 1) {
        setAmountUsdInput(String(clamped));
      }
    }
  }, [initialAmountUsd, remainingRoomUsd]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const parsedUsd = Number(amountUsdInput);
  const exceedsRoom = Number.isFinite(parsedUsd) && parsedUsd > remainingRoomUsd;

  const quote = computeDepositAssetAmount({
    amountUsd: parsedUsd,
    asset,
    btcUsd,
    xbtUsd,
  });

  const activeAddress = depositAddresses[asset];
  const networkHint =
    asset === "USDC"
      ? depositAddresses.USDC_NETWORK
      : asset === "XBT"
        ? "Bitcoin XBT (Blake2b)"
        : "Bitcoin (BTC Mainnet)";

  const formattedAssetAmount = quote
    ? `${quote.assetAmount.toFixed(quote.decimals)} ${asset}`
    : "—";

  async function handleCopy(key: "address" | "amount", value: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const input = document.createElement("input");
      input.value = value;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
    }
    setCopiedKey(key);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 2000);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError(null);

    if (!Number.isFinite(parsedUsd) || parsedUsd <= 0) {
      setLocalError("Enter a positive USD amount.");
      return;
    }
    if (parsedUsd > remainingRoomUsd) {
      setLocalError(
        `Prepaid balance is capped at $${MAX_PREPAID_BALANCE_USD}. Maximum pre-fund allowed now is $${remainingRoomUsd.toFixed(2)}.`
      );
      return;
    }
    if (!quote) {
      setLocalError(`Live ${asset}/USD rate is unavailable right now.`);
      return;
    }
    if (!activeAddress) {
      setLocalError(`ArcXBT ${asset} receiving address is not configured yet.`);
      return;
    }
    const cleanTxid = txid.trim();
    if (cleanTxid.length < 8) {
      setLocalError("Paste the transaction ID (TXID / hash) after sending funds.");
      return;
    }

    const ok = await onSubmitDeposit({
      asset,
      quotedUsd: Number(parsedUsd.toFixed(2)),
      expectedAssetAmount: quote.assetAmount,
      spotRateUsd: quote.spotRateUsd,
      txid: cleanTxid,
    });
    if (ok) {
      setTxid("");
    }
  }

  if (remainingRoomUsd <= 0) {
    return (
      <div className="rounded-xl border border-status-healthy/30 bg-status-healthy/10 p-4 text-xs text-status-healthy">
        <div className="font-semibold">Prepaid wallet at ${MAX_PREPAID_BALANCE_USD} maximum</div>
        <p className="mt-1 opacity-90">
          Your balance plus pending pre-fund deposits have reached the strict $
          {MAX_PREPAID_BALANCE_USD} hard cap. Use your prepaid balance for instant TideHash orders
          or pay per order.
        </p>
      </div>
    );
  }

  return (
    <div id="prepaid-deposit-card" className="space-y-4">
      <div className="flex flex-col gap-1.5">
        <span className="block text-xs font-medium text-muted">Pre-Fund Asset (Rapid Execution)</span>
        <div
          role="group"
          aria-label="Prepaid deposit asset"
          className="grid grid-cols-3 rounded-lg border border-hairline bg-surface p-0.5"
        >
          {(["USDC", "BTC", "XBT"] as const).map((item) => (
            <button
              key={item}
              id={`deposit-asset-${item.toLowerCase()}`}
              type="button"
              onClick={() => {
                setAsset(item);
                setLocalError(null);
              }}
              className={`rounded-md py-1.5 font-mono text-xs font-semibold transition-colors ${
                asset === item
                  ? "bg-surface-elevated text-ink shadow-subtle"
                  : "text-muted hover:text-ink"
              }`}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="wallet-deposit-usd-input"
            className="block text-xs font-medium text-muted"
          >
            Pre-Fund Credit (USD · max ${remainingRoomUsd.toFixed(0)} room)
          </label>
          <div className="flex items-center gap-1">
            {WALLET_DEPOSIT_PRESETS_USD.filter((p) => p <= remainingRoomUsd).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAmountUsdInput(String(preset))}
                className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors ${
                  Number(amountUsdInput) === preset
                    ? "border-baton bg-baton/10 text-baton"
                    : "border-hairline bg-surface-elevated text-muted hover:text-ink"
                }`}
              >
                ${preset}
              </button>
            ))}
          </div>
        </div>
        <input
          id="wallet-deposit-usd-input"
          type="number"
          min="5"
          max={remainingRoomUsd}
          step="1"
          value={amountUsdInput}
          onChange={(e) => setAmountUsdInput(e.target.value)}
          className="h-9 w-full rounded-lg border border-hairline bg-surface-elevated px-3 font-mono text-xs text-ink tabular-nums focus:border-baton focus:outline-none"
        />
        {exceedsRoom && (
          <p className="text-[11px] font-medium text-status-critical">
            Exceeds remaining ${remainingRoomUsd.toFixed(2)} room under the $
            {MAX_PREPAID_BALANCE_USD} hard cap.
          </p>
        )}
      </div>

      <div className="rounded-xl border border-hairline bg-surface-elevated p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] font-medium text-muted">Amount to Send</div>
            <div className="mt-0.5 font-mono text-base font-semibold text-ink tabular-nums">
              {formattedAssetAmount}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
              {quote
                ? `≈ $${parsedUsd.toFixed(2)} prepaid credit · ${networkHint}`
                : "Enter a valid USD amount"}
            </div>
          </div>
          {quote && (
            <button
              type="button"
              onClick={() =>
                void handleCopy("amount", quote.assetAmount.toFixed(quote.decimals))
              }
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-hairline bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-baton hover:text-baton"
            >
              {copiedKey === "amount" ? (
                <>
                  <Check className="h-3 w-3 text-status-healthy" aria-hidden="true" />
                  <span className="text-status-healthy">Copied ✓</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>Copy Amt</span>
                </>
              )}
            </button>
          )}
        </div>

        <div className="border-t border-hairline pt-3">
          <div className="text-[11px] font-medium text-muted">
            ArcXBT {asset} Receiving Address
          </div>
          {activeAddress ? (
            <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-hairline bg-canvas px-3 py-2">
              <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs font-medium text-ink">
                {activeAddress}
              </code>
              <button
                id="copy-deposit-address-btn"
                type="button"
                onClick={() => void handleCopy("address", activeAddress)}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-hairline bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-baton hover:text-baton"
              >
                {copiedKey === "address" ? (
                  <>
                    <Check className="h-3 w-3 text-status-healthy" aria-hidden="true" />
                    <span className="text-status-healthy">Copied ✓</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <p className="mt-1.5 rounded-lg border border-status-maturing/30 bg-status-maturing/10 px-3 py-2 text-xs text-status-maturing">
              {asset} receiving address is not configured yet.
            </p>
          )}
        </div>

        <form onSubmit={handleSubmit} className="border-t border-hairline pt-3 space-y-3">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="wallet-deposit-txid-input"
              className="block text-xs font-medium text-muted"
            >
              Transaction ID (TXID)
            </label>
            <input
              id="wallet-deposit-txid-input"
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder={`Paste ${asset} TXID after sending`}
              value={txid}
              onChange={(e) => setTxid(e.target.value)}
              className="h-9 w-full rounded-lg border border-hairline bg-canvas px-3 font-mono text-xs text-ink placeholder:text-muted focus:border-baton focus:bg-surface-elevated focus:outline-none"
            />
          </div>

          {localError && (
            <p role="alert" className="text-xs font-medium text-status-critical">
              {localError}
            </p>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted">
              Credited after verification · ${MAX_PREPAID_BALANCE_USD} hard cap
            </span>
            <button
              id="wallet-deposit-submit-btn"
              type="submit"
              disabled={submitting || !activeAddress || !quote || exceedsRoom}
              className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg bg-baton px-4 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-baton-hover disabled:opacity-50"
            >
              {submitting ? "Submitting..." : "Submit Pre-Fund TXID"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export interface TideHashTopupInvoiceCardProps {
  invoice: TideHashTopupInvoice;
  onCheckSettlement?: () => void;
  onDismiss?: () => void;
}

/**
 * Payment Card for live Operator TideHash Master Top-Up Invoices (copyable invoice ID, verified BTCPay link, strict host allowlist).
 */
export function TideHashTopupInvoiceCard({
  invoice,
  onCheckSettlement,
  onDismiss,
}: TideHashTopupInvoiceCardProps) {
  const [copiedKey, setCopiedKey] = useState<"address" | "amount" | "invoice" | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy(key: "address" | "amount" | "invoice", value: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const input = document.createElement("input");
      input.value = value;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
    }
    setCopiedKey(key);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => setCopiedKey(null), 2000);
  }

  const invoiceId = invoice.invoice_id ?? invoice.id;
  const displayPayMethod = invoice.pay_method ?? invoice.currency;
  const rawCheckoutUrl = invoice.checkout_url ?? invoice.payment_url;
  const checkoutValidation = validateCheckoutUrl(
    rawCheckoutUrl,
    getAllowedTideHashCheckoutHosts()
  );
  const isCheckoutSuppressed =
    Boolean(invoice.checkout_url_suppressed) || checkoutValidation.blocked;
  const safeCheckoutUrl =
    !isCheckoutSuppressed && checkoutValidation.safeUrl ? checkoutValidation.safeUrl : null;
  const blockedHost =
    invoice.suppressed_checkout_host ?? checkoutValidation.rejectedHost ?? "untrusted host";

  let safeCheckoutHost: string | null = null;
  if (safeCheckoutUrl) {
    try {
      safeCheckoutHost = new URL(safeCheckoutUrl).hostname.toLowerCase();
    } catch {
      safeCheckoutHost = null;
    }
  }
  const isVerifiedSisterBtcPayHost =
    safeCheckoutHost === VERIFIED_TIDEHASH_SISTER_BTCPAY_HOST;
  const isSettled = (invoice.status ?? "").toLowerCase() === "settled";

  return (
    <div
      id="tidehash-topup-payment-card"
      className="rounded-xl border border-hairline bg-surface-elevated p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-ink">TideHash Top-Up Invoice</span>
            {invoice.status && (
              <span
                className={`font-mono text-[11px] font-medium uppercase ${
                  isSettled ? "text-status-healthy" : "text-status-maturing"
                }`}
              >
                · {invoice.status}
              </span>
            )}
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-ink tabular-nums">
            {invoice.payment_amount !== null
              ? `${invoice.payment_amount} ${displayPayMethod ?? ""}`.trim()
              : invoice.amount_usd !== null
                ? `$${invoice.amount_usd.toFixed(2)} · ${displayPayMethod ?? "BTC"}`
                : "Invoice Generated"}
          </div>
          {invoice.expires_at && (
            <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
              Expires {formatUtcTimestamp(invoice.expires_at)}
              {invoice.expires_at_estimated ? " (~60m window)" : ""}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {invoice.payment_amount !== null && (
            <button
              type="button"
              onClick={() => void handleCopy("amount", String(invoice.payment_amount))}
              className="inline-flex items-center gap-1 rounded-md border border-hairline bg-canvas px-2 py-1 text-[11px] font-medium text-ink hover:border-baton hover:text-baton"
            >
              {copiedKey === "amount" ? (
                <span className="text-status-healthy">Copied ✓</span>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>Copy Amt</span>
                </>
              )}
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              aria-label="Dismiss payment invoice"
              onClick={onDismiss}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-hairline bg-canvas text-muted hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {invoiceId && (
        <div
          id="tidehash-topup-invoice-id"
          className="flex items-center justify-between gap-2 rounded-lg border border-hairline bg-canvas px-3 py-2"
        >
          <div className="min-w-0">
            <div className="text-[10px] font-medium text-muted">Invoice ID</div>
            <code className="block truncate font-mono text-xs font-medium text-ink">
              {invoiceId}
            </code>
          </div>
          <button
            id="copy-tidehash-invoice-id-btn"
            type="button"
            onClick={() => void handleCopy("invoice", invoiceId)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-hairline bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink hover:border-baton hover:text-baton"
          >
            {copiedKey === "invoice" ? (
              <span className="text-status-healthy">Copied ✓</span>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span>Copy ID</span>
              </>
            )}
          </button>
        </div>
      )}

      {isVerifiedSisterBtcPayHost && (
        <div
          id="tidehash-topup-verified-host-note"
          className="flex items-start gap-2 rounded-lg border border-status-healthy/30 bg-status-healthy/10 px-3 py-2.5 text-xs text-ink"
        >
          <ShieldCheck
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-status-healthy"
            aria-hidden="true"
          />
          <p className="leading-relaxed text-muted">
            <span className="font-semibold text-ink">Verified TideHash BTCPay checkout</span> (
            <code className="font-mono text-[11px] text-ink">pay.infinity-hash.io</code> —
            TideHash&apos;s sister BTCPay host). 1 confirmation (~60 min expiry). Send exact
            invoice amount; expired, underpaid, or overpaid invoices require TideHash support with
            the invoice ID above.
          </p>
        </div>
      )}

      {isCheckoutSuppressed && (
        <div
          id="tidehash-topup-checkout-warning"
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-status-maturing/40 bg-status-maturing/10 px-3 py-2.5 text-xs text-status-maturing"
        >
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <div className="space-y-0.5">
            <div className="font-semibold">
              Checkout link blocked ({blockedHost})
            </div>
            <p className="opacity-95">
              {invoice.warning ??
                `The upstream checkout link (${blockedHost}) is not in the approved TideHash checkout host allowlist. Do not send funds to unapproved hosts; verify with TideHash before paying.`}
            </p>
          </div>
        </div>
      )}

      {invoice.payment_address && (
        <div className="flex items-center gap-2 rounded-lg border border-hairline bg-canvas px-3 py-2">
          <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-ink">
            {invoice.payment_address}
          </code>
          <button
            type="button"
            onClick={() => void handleCopy("address", invoice.payment_address!)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-hairline bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink hover:border-baton hover:text-baton"
          >
            {copiedKey === "address" ? (
              <span className="text-status-healthy">Copied ✓</span>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        {safeCheckoutUrl ? (
          <a
            href={safeCheckoutUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-baton px-3 text-xs font-semibold text-white transition-colors hover:bg-baton-hover"
          >
            <span>Open TideHash Checkout</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        ) : (
          <span className="font-mono text-[11px] text-muted">
            {invoiceId ? `Ref #${invoiceId}` : "Awaiting approved checkout host"}
          </span>
        )}

        {onCheckSettlement && (
          <button
            type="button"
            onClick={onCheckSettlement}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-3 text-xs font-medium text-ink transition-colors hover:border-baton hover:text-baton"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>Check Settlement</span>
          </button>
        )}
      </div>
    </div>
  );
}
