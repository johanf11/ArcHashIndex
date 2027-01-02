"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Unlock,
} from "lucide-react";
import { SpotPriceUtilityBar } from "@/components/SpotPriceUtilityBar";
import { TopNavHeader } from "@/components/TopNavHeader";
import {
  clampEfficiencyPct,
  computeHashArbitrage,
  type CalculatorRegimeSignal,
} from "@/lib/arbitrage";
import type { Locale } from "@/lib/i18n";
import {
  DEFAULT_INDIFFERENCE_BUFFER_PCT,
  isPlaceholderPaymentValue,
  MAX_EFFICIENCY_PCT,
  MIN_EFFICIENCY_PCT,
  PLACEHOLDER_BTC_PAYMENT_ADDRESS,
  SATS_PER_BTC,
  type SatPassPaymentAsset,
} from "@/lib/constants";
import {
  formatBtc,
  formatHashrateTh,
  formatPct,
  formatSats,
  formatSignedPct,
  formatUsd,
  formatUtcTimestamp,
} from "@/lib/format";
import type { PricingPayload } from "@/lib/pricing";
import { withLiveProSpotPrices } from "@/lib/spot-ticker";
import type {
  LatestIndexPayload,
  PartnerCancelPreview,
  PartnerDeskOverviewPayload,
  ProExecutionOverviewPayload,
  ProLiveIndexPayload,
  ProLockedPayload,
  ProOrderInvoiceRecord,
  ProSubscriptionInfo,
  ProVerifySuccessPayload,
  SpotPriceSummary,
  TideHashLastClearedDto,
  TideHashTopupInvoice,
  WalletDepositAsset,
} from "@/lib/types";
import { ExecutionWalletDrawer, type WalletDrawerTab } from "./ExecutionWalletDrawer";
import { ImportDataModal } from "./ImportDataModal";
import { OneClickTideHashBar, type OneClickOrderParams } from "./OneClickTideHashBar";
import { ProRigScanner } from "./ProRigScanner";
import { TideHashPartnerDesk } from "./TideHashPartnerDesk";

interface ProCalculatorWorkspaceProps {
  initialDelayed: LatestIndexPayload;
  initialSpotSummary: SpotPriceSummary;
  initialPricing: PricingPayload;
  isPreview: boolean;
  siteUrl: string;
  googleSheetUrl: string;
  xbtPaymentAddress: string;
  btcPaymentAddress?: string;
  mrrMarketplaceUrl: string;
  hasMrrReferral: boolean;
}

const REGIME_BADGE_MAP: Record<
  CalculatorRegimeSignal,
  { label: string; headline: string; dotClass: string; className: string }
> = {
  RENT_HASH: {
    label: "RENT_HASH",
    headline: "Favorable hash rental arbitrage — renting beats spot above your buffer.",
    dotClass: "bg-status-healthy",
    className: "border-status-healthy/30 bg-status-healthy/10 text-status-healthy",
  },
  NEUTRAL: {
    label: "NEUTRAL",
    headline: "Within indifference buffer — marginal spread between spot and rental.",
    dotClass: "bg-status-maturing",
    className: "border-status-maturing/30 bg-status-maturing/10 text-status-maturing",
  },
  BUY_SPOT_XBT: {
    label: "BUY_SPOT_XBT",
    headline: "Rental overpriced after fees & delivery haircut — favor buying spot XBT.",
    dotClass: "bg-status-critical",
    className: "border-status-critical/30 bg-status-critical/10 text-status-critical",
  },
};

const EFFICIENCY_SCALE_PRESETS = [
  { value: MIN_EFFICIENCY_PCT, caption: "Stressed", align: "left" as const },
  { value: 85, caption: "Baseline", align: "center" as const },
  { value: MAX_EFFICIENCY_PCT, caption: "Optimized", align: "right" as const },
] as const;

function makeExecutionIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`.slice(0, 128);
}

function normalizeAdminTopupInvoice(
  raw: Record<string, unknown>,
  fallbackAmountUsd: number,
  fallbackPayMethod: string
): TideHashTopupInvoice {
  const str = (keys: string[]): string | null => {
    for (const k of keys) {
      const v = raw[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return null;
  };
  const num = (keys: string[]): number | null => {
    for (const k of keys) {
      const v = raw[k];
      if (v === null || v === undefined || v === "") continue;
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
    return null;
  };
  const boolVal = (keys: string[]): boolean => {
    for (const k of keys) {
      if (typeof raw[k] === "boolean") return raw[k] as boolean;
    }
    return false;
  };
  const invoiceId = str(["invoice_id", "id", "topup_id"]) ?? `topup_${Date.now()}`;
  const amountCents = num(["amount_cents"]);
  const amountUsd =
    num(["amount_usd", "usd_amount", "amount"]) ??
    (amountCents !== null ? Number((amountCents / 100).toFixed(2)) : fallbackAmountUsd);
  const payMethod = str(["pay_method", "currency", "asset", "pay_currency"]) ?? fallbackPayMethod;
  const checkoutUrl = str(["checkout_url", "payment_url", "invoice_url", "url"]);
  return {
    id: invoiceId,
    invoice_id: invoiceId,
    amount_cents: amountCents ?? Math.round(amountUsd * 100),
    amount_usd: amountUsd,
    pay_method: payMethod,
    currency: payMethod,
    network: str(["network"]),
    status: str(["status", "state"]) ?? "New",
    payment_address: str(["payment_address", "deposit_address", "pay_address", "address", "wallet_address"]),
    payment_amount: num(["payment_amount", "pay_amount", "crypto_amount", "expected_amount"]),
    payment_url: checkoutUrl,
    checkout_url: checkoutUrl,
    checkout_url_suppressed: boolVal(["checkout_url_suppressed"]),
    suppressed_checkout_host: str(["suppressed_checkout_host"]),
    warning: str(["warning"]),
    expires_at: str(["expires_at", "valid_until"]),
    expires_at_estimated: boolVal(["expires_at_estimated"]),
    created_at: str(["created_at"]) ?? new Date().toISOString(),
  };
}

export function ProCalculatorWorkspace({
  initialDelayed,
  initialSpotSummary,
  initialPricing,
  isPreview,
  siteUrl,
  googleSheetUrl,
  xbtPaymentAddress,
  btcPaymentAddress = PLACEHOLDER_BTC_PAYMENT_ADDRESS,
  mrrMarketplaceUrl,
  hasMrrReferral,
}: ProCalculatorWorkspaceProps) {
  // Theme-aware header language state
  const [locale, setLocale] = useState<Locale>("en");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("arcxbt-locale");
      if (saved === "en" || saved === "es" || saved === "fr") {
        setLocale(saved);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  function handleLocaleChange(next: Locale) {
    setLocale(next);
    try {
      window.localStorage.setItem("arcxbt-locale", next);
    } catch {
      // ignore
    }
  }

  // Pro pass & early access unlock state (strictly verified server-side)
  const [walletInput, setWalletInput] = useState("");
  const [subscription, setSubscription] = useState<ProSubscriptionInfo | null>(null);
  const [verifiedAddress, setVerifiedAddress] = useState<string | null>(null);
  const [adminCodeSession, setAdminCodeSession] = useState<string | null>(null);
  const [proLive, setProLive] = useState<ProLiveIndexPayload | null>(null);
  const [lockedPayload, setLockedPayload] = useState<ProLockedPayload | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [sheetModalOpen, setSheetModalOpen] = useState(false);
  const [scannerExpanded, setScannerExpanded] = useState(false);
  const [scannerNonce, setScannerNonce] = useState(0);

  // Dual-mode execution wallet, one-click TideHash bar, and streamlined desk state
  // Pro execution bearer token is kept strictly in React memory (never persisted to storage)
  const [walletDrawerOpen, setWalletDrawerOpen] = useState(false);
  const [walletDrawerTab, setWalletDrawerTab] = useState<WalletDrawerTab>("invoice");
  const [walletPreferredAsset, setWalletPreferredAsset] = useState<WalletDepositAsset>("USDC");
  const [prefundSuggestedUsd, setPrefundSuggestedUsd] = useState<number | null>(null);
  const [selectedInvoice, setSelectedInvoice] = useState<ProOrderInvoiceRecord | null>(null);
  const [proAuthStatus, setProAuthStatus] = useState<{
    has_account: boolean;
    schema_ready: boolean;
    tidehash_configured: boolean;
  } | null>(null);
  const [proExecutionToken, setProExecutionToken] = useState<string | null>(null);
  const [proOverview, setProOverview] = useState<ProExecutionOverviewPayload | null>(null);
  const [proLoading, setProLoading] = useState(false);
  const [proAuthBusy, setProAuthBusy] = useState(false);
  const [proAuthError, setProAuthError] = useState<string | null>(null);

  const [adminOverview, setAdminOverview] = useState<PartnerDeskOverviewPayload | null>(null);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminTopupInvoice, setAdminTopupInvoice] = useState<TideHashTopupInvoice | null>(null);
  const [adminTopupBusy, setAdminTopupBusy] = useState(false);

  const [drawerNotice, setDrawerNotice] = useState<{
    tone: "info" | "success" | "warn" | "error";
    title: string;
    detail?: string;
  } | null>(null);
  const [oneClickBusy, setOneClickBusy] = useState(false);
  const [oneClickResult, setOneClickResult] = useState<{
    tone: "success" | "warn" | "error";
    message: string;
  } | null>(null);
  const [tideHashTicker, setTideHashTicker] = useState<TideHashLastClearedDto | null>(null);
  const [deskExpanded, setDeskExpanded] = useState(false);
  const [deskNewOrderOpen, setDeskNewOrderOpen] = useState(false);
  const [deskPrefill, setDeskPrefill] = useState<{
    bidUsd: number | null;
    speedThs: number | null;
    asset: WalletDepositAsset;
    nonce: number;
  }>({ bidUsd: null, speedThs: null, asset: "USDC", nonce: 0 });

  // Payment rail & instant TXID claim state
  const [paymentAsset, setPaymentAsset] = useState<SatPassPaymentAsset>("XBT");
  const [copiedPaymentAddr, setCopiedPaymentAddr] = useState(false);
  const [copiedTierAmountId, setCopiedTierAmountId] = useState<string | null>(null);
  const [claimAddress, setClaimAddress] = useState("");
  const [claimTxid, setClaimTxid] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  // Calculator configurable parameters
  const [dailyTargetXbt, setDailyTargetXbt] = useState<number>(1.0);
  const [rawAskSatsThDay, setRawAskSatsThDay] = useState<number>(
    Math.round(initialDelayed.rent_p50_median)
  );
  const [marketplaceFeePct, setMarketplaceFeePct] = useState<number>(3.0);
  const [deliveryEfficiencyPct, setDeliveryEfficiencyPct] = useState<number>(85.0);
  const [indifferenceBufferPct, setIndifferenceBufferPct] = useState<number>(
    DEFAULT_INDIFFERENCE_BUFFER_PCT
  );

  const isProUnlocked = subscription !== null;
  const isAdminSession = subscription?.tier === "admin";

  // Market telemetry source: live Pro when unlocked, delayed fallback if awaiting first live snapshot
  const activeBtcUsd = proLive?.btc_usd ?? initialDelayed.btc_usd ?? 50000;
  const activeXbtUsd = proLive?.xbt_usd ?? initialDelayed.xbt_usd ?? 175;
  const activeSpotRatio =
    proLive?.xbt_btc_spot ??
    initialDelayed.xbt_btc_spot ??
    (activeBtcUsd > 0 ? activeXbtUsd / activeBtcUsd : 0.0035);
  const activeBlockReward = proLive?.xbt_block_reward ?? initialDelayed.xbt_block_reward ?? 3.125;
  const activeNetHashThs = proLive?.xbt_net_hash_ths ?? initialDelayed.xbt_net_hash_ths ?? 38863.69;
  const activeSnapshotTs = proLive?.snapshot_ts ?? initialDelayed.snapshot_ts;

  const outputs = useMemo(
    () =>
      computeHashArbitrage({
        dailyTargetXbt,
        rawAskSatsThDay,
        marketplaceFeePct,
        deliveryEfficiencyPct,
        indifferenceBufferPct,
        btcUsd: activeBtcUsd,
        xbtUsd: activeXbtUsd,
        xbtBtcSpot: activeSpotRatio,
        xbtBlockReward: activeBlockReward,
        xbtNetHashThs: activeNetHashThs,
      }),
    [
      dailyTargetXbt,
      rawAskSatsThDay,
      marketplaceFeePct,
      deliveryEfficiencyPct,
      indifferenceBufferPct,
      activeBtcUsd,
      activeXbtUsd,
      activeSpotRatio,
      activeBlockReward,
      activeNetHashThs,
    ]
  );

  const breakevenRawAskSats = useMemo(() => {
    const feeRate = Math.max(0, Number.isFinite(marketplaceFeePct) ? marketplaceFeePct : 0) / 100;
    const eta = outputs.clampedEfficiencyPct / 100;
    if (outputs.thPerXbtDay <= 0 || outputs.spotXbtBtc <= 0) return 0;
    return (outputs.spotXbtBtc * SATS_PER_BTC * eta) / ((1 + feeRate) * outputs.thPerXbtDay);
  }, [marketplaceFeePct, outputs.clampedEfficiencyPct, outputs.thPerXbtDay, outputs.spotXbtBtc]);

  const regimeMeta = REGIME_BADGE_MAP[outputs.regimeSignal];

  function applyLiveDefaults(live: ProLiveIndexPayload) {
    setRawAskSatsThDay(Math.round(live.rent_p50_median));
    if (live.avg_delivery_eff_pct !== null && live.avg_delivery_eff_pct > 0) {
      setDeliveryEfficiencyPct(Number(clampEfficiencyPct(live.avg_delivery_eff_pct).toFixed(1)));
    }
  }

  async function handleVerifyWallet(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = walletInput.trim();
    if (!trimmed) {
      setAuthError("Enter a public Bitcoin XBT wallet address to verify your Pro sat pass.");
      return;
    }

    setVerifying(true);
    setAuthError(null);
    setLockedPayload(null);

    try {
      const response = await fetch("/api/v1/pro/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ xbt_address: trimmed }),
        cache: "no-store",
      });

      const body = await response.json();

      if (response.status === 403) {
        setSubscription(null);
        setProLive(null);
        setVerifiedAddress(null);
        setAdminCodeSession(null);
        setLockedPayload(body as ProLockedPayload);
        return;
      }

      if (!response.ok) {
        setAuthError(body?.error ?? `Verification failed (${response.status})`);
        return;
      }

      const data = body as ProVerifySuccessPayload;
      setSubscription(data.subscription);
      setLockedPayload(null);
      if (data.subscription.tier === "admin") {
        setAdminCodeSession(trimmed);
        setVerifiedAddress(null);
      } else {
        setVerifiedAddress(data.subscription.xbt_address);
        setAdminCodeSession(null);
      }

      if (data.live) {
        setProLive(data.live);
        applyLiveDefaults(data.live);
      } else {
        setProLive(null);
      }
      setWalletInput("");
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Unable to reach Pro verification API.");
    } finally {
      setVerifying(false);
    }
  }

  async function handleRefreshLive() {
    if (!verifiedAddress && !adminCodeSession) return;
    setRefreshing(true);
    setAuthError(null);
    try {
      const response = adminCodeSession
        ? await fetch("/api/v1/pro/index", {
            headers: { "x-admin-code": adminCodeSession },
            cache: "no-store",
          })
        : await fetch(
            `/api/v1/pro/index?xbt_address=${encodeURIComponent(verifiedAddress!)}`,
            { cache: "no-store" }
          );
      const body = await response.json();
      if (response.status === 403) {
        setSubscription(null);
        setProLive(null);
        setVerifiedAddress(null);
        setAdminCodeSession(null);
        setLockedPayload(body as ProLockedPayload);
        return;
      }
      if (!response.ok) {
        setAuthError(body?.error ?? `Refresh failed (${response.status})`);
        return;
      }
      const live = body as ProLiveIndexPayload;
      setProLive(live);
      applyLiveDefaults(live);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Failed to refresh live Pro feed.");
    } finally {
      setRefreshing(false);
    }
  }

  const clearExecutionState = useCallback(() => {
    setWalletDrawerOpen(false);
    setWalletDrawerTab("invoice");
    setPrefundSuggestedUsd(null);
    setSelectedInvoice(null);
    setProAuthStatus(null);
    setProExecutionToken(null);
    setProOverview(null);
    setProAuthError(null);
    setAdminOverview(null);
    setAdminTopupInvoice(null);
    setDrawerNotice(null);
    setOneClickResult(null);
    setTideHashTicker(null);
    setDeskExpanded(false);
    setDeskNewOrderOpen(false);
  }, []);

  const refreshProOverview = useCallback(
    async (tokenOverride?: string | null) => {
      const token = tokenOverride ?? proExecutionToken;
      if (!token) return;
      setProLoading(true);
      try {
        const res = await fetch("/api/v1/pro/execution/overview", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const body = await res.json().catch(() => ({}));
        if (res.status === 401) {
          setProExecutionToken(null);
          setProOverview(null);
          setProAuthError("Execution session expired. Re-enter your passphrase to unlock.");
          return;
        }
        if (!res.ok) {
          setDrawerNotice({
            tone: "error",
            title: "Unable to refresh execution wallet",
            detail: body?.error ?? `HTTP ${res.status}`,
          });
          return;
        }
        const nextOverview = body as ProExecutionOverviewPayload;
        setProOverview(nextOverview);
        setSelectedInvoice((prev) => {
          if (!prev) return null;
          const updated = nextOverview.invoices.find((inv) => inv.id === prev.id);
          return updated && updated.status === "awaiting_payment" ? updated : null;
        });
      } catch (err) {
        setDrawerNotice({
          tone: "error",
          title: "Execution wallet refresh error",
          detail: err instanceof Error ? err.message : "Network error",
        });
      } finally {
        setProLoading(false);
      }
    },
    [proExecutionToken]
  );

  const refreshAdminOverview = useCallback(async () => {
    if (!isAdminSession || !adminCodeSession) return;
    setAdminLoading(true);
    try {
      const res = await fetch("/api/v1/admin/tidehash/overview", {
        headers: { "x-admin-code": adminCodeSession },
        cache: "no-store",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDrawerNotice({
          tone: "error",
          title: "Unable to refresh TideHash overview",
          detail: body?.error ?? `HTTP ${res.status}`,
        });
        return;
      }
      setAdminOverview(body as PartnerDeskOverviewPayload);
    } catch (err) {
      setDrawerNotice({
        tone: "error",
        title: "TideHash overview error",
        detail: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      setAdminLoading(false);
    }
  }, [isAdminSession, adminCodeSession]);

  // Check Pro execution account status when a Pro wallet unlocks
  useEffect(() => {
    if (!isProUnlocked || isAdminSession || !verifiedAddress) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/v1/pro/execution/auth?xbt_address=${encodeURIComponent(verifiedAddress)}`,
          { cache: "no-store" }
        );
        const body = await res.json().catch(() => null);
        if (!cancelled && res.ok && body) {
          setProAuthStatus({
            has_account: Boolean(body.has_account),
            schema_ready: Boolean(body.schema_ready),
            tidehash_configured: Boolean(body.tidehash_configured),
          });
        }
      } catch {
        // Ignore transient status lookup errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isProUnlocked, isAdminSession, verifiedAddress]);

  // Load Operator Master TideHash overview once admin session unlocks
  useEffect(() => {
    if (isAdminSession && adminCodeSession) {
      void refreshAdminOverview();
    }
  }, [isAdminSession, adminCodeSession, refreshAdminOverview]);

  async function handleUnlockOrSetupPro(
    passphrase: string,
    mode: "setup" | "unlock"
  ): Promise<boolean> {
    if (!verifiedAddress) return false;
    setProAuthBusy(true);
    setProAuthError(null);
    setDrawerNotice(null);
    try {
      const res = await fetch("/api/v1/pro/execution/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          xbt_address: verifiedAddress,
          passphrase,
          mode,
        }),
        cache: "no-store",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setProAuthError(body?.error ?? `Passphrase verification failed (${res.status})`);
        return false;
      }
      const token = typeof body?.token === "string" ? body.token : null;
      if (!token) {
        setProAuthError("Execution session token missing in response.");
        return false;
      }
      setProExecutionToken(token);
      setProAuthStatus((prev) => ({
        has_account: true,
        schema_ready: prev?.schema_ready ?? true,
        tidehash_configured: prev?.tidehash_configured ?? true,
      }));
      await refreshProOverview(token);
      return true;
    } catch (err) {
      setProAuthError(err instanceof Error ? err.message : "Unable to unlock execution wallet.");
      return false;
    } finally {
      setProAuthBusy(false);
    }
  }

  async function handleSubmitInvoicePayment(payload: {
    invoiceId: string;
    asset: WalletDepositAsset;
    expectedAssetAmount: number;
    spotRateUsd: number;
    txid: string;
  }): Promise<boolean> {
    if (!proExecutionToken) return false;
    setDrawerNotice(null);
    try {
      const res = await fetch(
        `/api/v1/pro/execution/orders/${encodeURIComponent(payload.invoiceId)}/pay`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${proExecutionToken}`,
          },
          body: JSON.stringify({
            asset: payload.asset,
            expected_asset_amount: payload.expectedAssetAmount,
            spot_rate_usd: payload.spotRateUsd,
            txid: payload.txid,
          }),
          cache: "no-store",
        }
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDrawerNotice({
          tone: "error",
          title: "Payment TXID submission rejected",
          detail: body?.error ?? `HTTP ${res.status}`,
        });
        return false;
      }
      setDrawerNotice({
        tone: "success",
        title: `${payload.asset} payment submitted for dispatch`,
        detail: "Once the Operator verifies your TXID, this locked order dispatches straight to TideHash.",
      });
      setSelectedInvoice(null);
      await refreshProOverview();
      return true;
    } catch (err) {
      setDrawerNotice({
        tone: "error",
        title: "Payment submission failed",
        detail: err instanceof Error ? err.message : "Network error",
      });
      return false;
    }
  }

  async function handleCancelUnpaidInvoice(invoiceId: string): Promise<void> {
    if (!proExecutionToken) return;
    try {
      const res = await fetch(
        `/api/v1/pro/execution/orders/${encodeURIComponent(invoiceId)}/cancel`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${proExecutionToken}`,
          },
          body: JSON.stringify({ reason: "Cancelled by user prior to payment" }),
          cache: "no-store",
        }
      );
      if (res.ok) {
        if (selectedInvoice?.id === invoiceId) {
          setSelectedInvoice(null);
        }
        await refreshProOverview();
      }
    } catch {
      // ignore transient cancel error
    }
  }

  async function handleSubmitPrepaidDeposit(payload: {
    asset: WalletDepositAsset;
    quotedUsd: number;
    expectedAssetAmount: number;
    spotRateUsd: number;
    txid: string;
  }): Promise<boolean> {
    if (!proExecutionToken) return false;
    setDrawerNotice(null);
    try {
      const res = await fetch("/api/v1/pro/execution/deposits", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${proExecutionToken}`,
        },
        body: JSON.stringify({
          asset: payload.asset,
          quoted_usd: payload.quotedUsd,
          expected_asset_amount: payload.expectedAssetAmount,
          spot_rate_usd: payload.spotRateUsd,
          txid: payload.txid,
        }),
        cache: "no-store",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDrawerNotice({
          tone: "error",
          title: "Pre-fund deposit rejected",
          detail: body?.error ?? `HTTP ${res.status}`,
        });
        return false;
      }
      setDrawerNotice({
        tone: "success",
        title: `$${payload.quotedUsd.toFixed(2)} ${payload.asset} pre-fund submitted`,
        detail: "Pending Operator verification. Once credited, you can execute instant TideHash orders.",
      });
      setPrefundSuggestedUsd(null);
      await refreshProOverview();
      return true;
    } catch (err) {
      setDrawerNotice({
        tone: "error",
        title: "Pre-fund submission failed",
        detail: err instanceof Error ? err.message : "Network error",
      });
      return false;
    }
  }

  async function handleSavePoolDefaults(poolUrl: string, worker: string): Promise<boolean> {
    if (!proExecutionToken) return false;
    try {
      const res = await fetch("/api/v1/pro/execution/overview", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${proExecutionToken}`,
        },
        body: JSON.stringify({
          default_pool_url: poolUrl,
          default_worker: worker,
        }),
        cache: "no-store",
      });
      if (!res.ok) return false;
      await refreshProOverview();
      return true;
    } catch {
      return false;
    }
  }

  async function handleRequestAdminTopup(amountUsd: number, payMethod: string): Promise<void> {
    if (!isAdminSession || !adminCodeSession) return;
    setAdminTopupBusy(true);
    setDrawerNotice(null);
    try {
      const amountCents = Math.round(amountUsd * 100);
      const res = await fetch("/api/v1/admin/tidehash/topup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-code": adminCodeSession,
        },
        body: JSON.stringify({ amount_cents: amountCents, pay_method: payMethod }),
        cache: "no-store",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDrawerNotice({
          tone: "error",
          title: "Top-up invoice failed",
          detail: body?.error ?? `HTTP ${res.status}`,
        });
        return;
      }
      const invoice = normalizeAdminTopupInvoice(
        body as Record<string, unknown>,
        amountUsd,
        payMethod
      );
      setAdminTopupInvoice(invoice);
      if (invoice.checkout_url_suppressed) {
        setDrawerNotice({
          tone: "warn",
          title: `Checkout link blocked (${invoice.suppressed_checkout_host ?? "untrusted host"})`,
          detail:
            invoice.warning ??
            "Upstream checkout link was blocked because it is not in the approved TideHash checkout host allowlist.",
        });
      } else {
        setDrawerNotice({
          tone: "success",
          title: `Master TideHash invoice created ($${(invoice.amount_usd ?? amountUsd).toFixed(2)} ${invoice.pay_method ?? payMethod})`,
          detail: "Open the BTCPay checkout link below to pay on-chain (1 confirmation, 60-min window).",
        });
      }
      await refreshAdminOverview();
    } catch (err) {
      setDrawerNotice({
        tone: "error",
        title: "Top-up invoice error",
        detail: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      setAdminTopupBusy(false);
    }
  }

  async function handleCheckAdminTopupSettlement(
    invoiceId?: string | null
  ): Promise<{ settled: boolean; message: string } | null> {
    if (!isAdminSession || !adminCodeSession) return null;
    const cleanInvoiceId = invoiceId?.trim() || null;
    try {
      const qs = cleanInvoiceId ? `?invoice_id=${encodeURIComponent(cleanInvoiceId)}` : "";
      const res = await fetch(`/api/v1/admin/tidehash/balance${qs}`, {
        headers: { "x-admin-code": adminCodeSession },
        cache: "no-store",
      });
      const body = await res.json().catch(() => ({}));
      await refreshAdminOverview();
      if (!res.ok) {
        const errDetail = body?.error ?? `HTTP ${res.status}`;
        setDrawerNotice({
          tone: "error",
          title: "Settlement check failed",
          detail: errDetail,
        });
        return { settled: false, message: errDetail };
      }

      const settlement = body?.topup_settlement as
        | { invoice_id: string; settled: boolean; entry: { amount_usd?: number | null } | null }
        | undefined;
      if (settlement?.settled) {
        setAdminTopupInvoice((prev) =>
          prev && (prev.invoice_id === settlement.invoice_id || prev.id === settlement.invoice_id)
            ? { ...prev, status: "Settled" }
            : prev
        );
        const credited =
          typeof settlement.entry?.amount_usd === "number"
            ? ` (+$${settlement.entry.amount_usd.toFixed(2)})`
            : "";
        const msg = `Invoice ${settlement.invoice_id} settled${credited} — master balance updated.`;
        setDrawerNotice({
          tone: "success",
          title: "Top-up settled",
          detail: msg,
        });
        return { settled: true, message: msg };
      }

      const pendingMsg = cleanInvoiceId
        ? `Invoice ${cleanInvoiceId} not settled yet — TideHash reconciles every ~2 min after 1 on-chain confirmation.`
        : "Balance refreshed.";
      setDrawerNotice({
        tone: "info",
        title: cleanInvoiceId ? "Awaiting settlement" : "Balance refreshed",
        detail: pendingMsg,
      });
      return { settled: false, message: pendingMsg };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Network error";
      setDrawerNotice({
        tone: "error",
        title: "Settlement check error",
        detail: errMsg,
      });
      return { settled: false, message: errMsg };
    }
  }

  async function handleOneClickExecute(params: OneClickOrderParams): Promise<boolean> {
    setOneClickBusy(true);
    setOneClickResult(null);
    try {
      if (isAdminSession && adminCodeSession) {
        const res = await fetch("/api/v1/admin/tidehash/orders", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-admin-code": adminCodeSession,
            "Idempotency-Key": makeExecutionIdempotencyKey("th_1click"),
          },
          body: JSON.stringify({
            price_usd_th_day: params.priceUsdThDay,
            speed_ths: params.speedThs,
            duration_hours: params.durationHours,
            pool_url: params.poolUrl,
            ...(params.worker ? { worker: params.worker } : {}),
          }),
          cache: "no-store",
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          setOneClickResult({
            tone: "error",
            message: body?.error ?? `TideHash order rejected (${res.status})`,
          });
          return false;
        }
        const orderId = body?.id ? `#${String(body.id).slice(0, 12)}` : "confirmed";
        setOneClickResult({
          tone: "success",
          message: `TideHash order ${orderId} placed (${params.speedThs.toFixed(1)} TH/s @ $${params.priceUsdThDay.toFixed(2)}/TH/d).`,
        });
        await refreshAdminOverview();
        return true;
      }

      if (!proExecutionToken) {
        setWalletDrawerTab("prepaid");
        setWalletDrawerOpen(true);
        return false;
      }

      const res = await fetch("/api/v1/pro/execution/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${proExecutionToken}`,
          "Idempotency-Key": makeExecutionIdempotencyKey("pro_1click"),
        },
        body: JSON.stringify({
          payment_mode: params.paymentMode,
          source: "one_click",
          price_usd_th_day: params.priceUsdThDay,
          speed_ths: params.speedThs,
          duration_hours: params.durationHours,
          pool_url: params.poolUrl,
          ...(params.worker ? { worker: params.worker } : {}),
        }),
        cache: "no-store",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOneClickResult({
          tone: "error",
          message: body?.error ?? `Order submission failed (${res.status})`,
        });
        return false;
      }

      if (body?.dispatched_order) {
        const orderId = String(body.dispatched_order.id ?? "").slice(0, 12);
        setOneClickResult({
          tone: "success",
          message: `Dispatched instantly from Prepaid Balance (#${orderId} · ${params.speedThs.toFixed(1)} TH/s @ $${params.priceUsdThDay.toFixed(2)}).`,
        });
        await refreshProOverview();
        return true;
      }

      if (body?.invoice) {
        const inv = body.invoice as ProOrderInvoiceRecord;
        const asset = params.preferredAsset ?? "USDC";
        setWalletPreferredAsset(asset);
        setSelectedInvoice(inv);
        setWalletDrawerTab("invoice");
        setWalletDrawerOpen(true);
        setOneClickResult({
          tone: "success",
          message: `Order invoice locked ($${inv.total_usd.toFixed(2)}). Complete ${asset} payment in the Wallet drawer to dispatch.`,
        });
        await refreshProOverview();
        return true;
      }

      await refreshProOverview();
      return true;
    } catch (err) {
      setOneClickResult({
        tone: "error",
        message: err instanceof Error ? err.message : "Network error while placing TideHash order.",
      });
      return false;
    } finally {
      setOneClickBusy(false);
    }
  }

  async function handleInlinePreviewCancel(orderId: string): Promise<PartnerCancelPreview | null> {
    try {
      const res =
        isAdminSession && adminCodeSession
          ? await fetch(
              `/api/v1/admin/tidehash/orders/${encodeURIComponent(orderId)}/cancel?dry_run=1`,
              {
                method: "POST",
                headers: { "x-admin-code": adminCodeSession },
                cache: "no-store",
              }
            )
          : proExecutionToken
            ? await fetch(
                `/api/v1/pro/execution/orders/${encodeURIComponent(orderId)}/cancel?dry_run=1`,
                {
                  method: "POST",
                  headers: { Authorization: `Bearer ${proExecutionToken}` },
                  cache: "no-store",
                }
              )
            : null;
      if (!res || !res.ok) return null;
      return (await res.json()) as PartnerCancelPreview;
    } catch {
      return null;
    }
  }

  async function handleInlineConfirmCancel(orderId: string): Promise<boolean> {
    try {
      const res =
        isAdminSession && adminCodeSession
          ? await fetch(`/api/v1/admin/tidehash/orders/${encodeURIComponent(orderId)}/cancel`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-admin-code": adminCodeSession,
                "Idempotency-Key": makeExecutionIdempotencyKey("th_cancel"),
              },
              body: JSON.stringify({ reason: "Cancelled from inline status bar" }),
              cache: "no-store",
            })
          : proExecutionToken
            ? await fetch(`/api/v1/pro/execution/orders/${encodeURIComponent(orderId)}/cancel`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${proExecutionToken}`,
                  "Idempotency-Key": makeExecutionIdempotencyKey("pro_cancel"),
                },
                body: JSON.stringify({ reason: "Cancelled from inline status bar" }),
                cache: "no-store",
              })
            : null;
      if (!res || !res.ok) {
        setOneClickResult({
          tone: "error",
          message: "Unable to cancel order right now.",
        });
        return false;
      }
      setOneClickResult({
        tone: "success",
        message: `Cancelled TideHash order #${orderId.slice(0, 10)}.`,
      });
      if (isAdminSession) {
        await refreshAdminOverview();
      } else {
        await refreshProOverview();
      }
      return true;
    } catch {
      return false;
    }
  }

  function handleOpenWallet(
    tab: WalletDrawerTab,
    suggestedUsd?: number | null,
    preferredAsset?: WalletDepositAsset
  ) {
    setWalletDrawerTab(tab);
    if (suggestedUsd !== undefined) {
      setPrefundSuggestedUsd(suggestedUsd);
    }
    if (preferredAsset) {
      setWalletPreferredAsset(preferredAsset);
    }
    setWalletDrawerOpen(true);
  }

  function handleCustomizeFromOneClick(
    suggestedBidUsdThDay: number | null,
    suggestedSpeedThs: number,
    preferredAsset?: WalletDepositAsset
  ) {
    setDeskPrefill((prev) => ({
      bidUsd: suggestedBidUsdThDay,
      speedThs: suggestedSpeedThs,
      asset: preferredAsset ?? prev.asset,
      nonce: prev.nonce + 1,
    }));
    setDeskExpanded(true);
    setDeskNewOrderOpen(true);
    window.setTimeout(() => {
      document
        .getElementById("partner-execution-desk")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  }

  function handleLockSession() {
    setSubscription(null);
    setProLive(null);
    setVerifiedAddress(null);
    setAdminCodeSession(null);
    setLockedPayload(null);
    setAuthError(null);
    setClaimError(null);
    setSheetModalOpen(false);
    setScannerExpanded(false);
    clearExecutionState();
    setRawAskSatsThDay(Math.round(initialDelayed.rent_p50_median));
    setDeliveryEfficiencyPct(85.0);
  }

  const handleScannerSessionLocked = useCallback(
    (locked: ProLockedPayload) => {
      setSubscription(null);
      setProLive(null);
      setVerifiedAddress(null);
      setAdminCodeSession(null);
      setScannerExpanded(false);
      clearExecutionState();
      setLockedPayload(locked);
    },
    [clearExecutionState]
  );

  async function handleCopyPaymentAddress(value: string) {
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
    setCopiedPaymentAddr(true);
    window.setTimeout(() => setCopiedPaymentAddr(false), 2000);
  }

  async function handleCopyTierAmount(tierId: string, satsValue: number) {
    const text = String(satsValue);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const input = document.createElement("input");
      input.value = text;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
    }
    setCopiedTierAmountId(tierId);
    window.setTimeout(() => {
      setCopiedTierAmountId((prev) => (prev === tierId ? null : prev));
    }, 2000);
  }

  async function handleClaimPayment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const addr = claimAddress.trim();
    const txid = claimTxid.trim();
    if (!addr || !txid) {
      setClaimError(
        `Enter both your public XBT address to unlock and your 64-character ${paymentAsset} payment TXID.`
      );
      return;
    }

    if (paymentAsset === "BTC" && hasAddressReuseConflict) {
      setClaimError(
        "BTC treasury address cannot match the XBT treasury address. Use XBT or configure a distinct BTC receiving address."
      );
      return;
    }

    setClaiming(true);
    setClaimError(null);

    try {
      const response = await fetch("/api/v1/pro/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ xbt_address: addr, txid, payment_asset: paymentAsset }),
        cache: "no-store",
      });
      const body = await response.json();

      if (!response.ok) {
        setClaimError(body?.error ?? `Payment verification failed (${response.status})`);
        return;
      }

      const data = body as ProVerifySuccessPayload;
      setSubscription(data.subscription);
      setVerifiedAddress(data.subscription.xbt_address);
      setAdminCodeSession(null);
      setLockedPayload(null);
      setAuthError(null);
      setClaimError(null);
      if (data.live) {
        setProLive(data.live);
        applyLiveDefaults(data.live);
      } else {
        setProLive(null);
      }
      setClaimTxid("");
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : "Unable to verify payment right now.");
    } finally {
      setClaiming(false);
    }
  }

  const profitPositive = outputs.netDailyProfitUsd >= 0;
  const isFoundingPhase = initialPricing.active_phase === "founding";
  const activePricingTiers = initialPricing.tiers;
  const phase2Tiers = initialPricing.upcoming_phase2_tiers;
  const refXbtUsdFormatted = Math.round(
    initialPricing.reference_xbt_usd_30d ?? initialPricing.reference_btc_usd_30d
  ).toLocaleString("en-US");
  const refBtcSpotFormatted = Math.round(
    initialPricing.reference_btc_spot_usd ?? activeBtcUsd
  ).toLocaleString("en-US");
  const p2OneMonth = phase2Tiers.find((t) => t.id === "1_month");
  const p2ThreeMonths = phase2Tiers.find((t) => t.id === "3_months");
  const p2SixMonths = phase2Tiers.find((t) => t.id === "6_months");
  const hasAddressReuseConflict =
    !isPlaceholderPaymentValue(xbtPaymentAddress) &&
    !isPlaceholderPaymentValue(btcPaymentAddress) &&
    xbtPaymentAddress.trim().toLowerCase() === btcPaymentAddress.trim().toLowerCase();
  const activePayAddress =
    paymentAsset === "BTC"
      ? hasAddressReuseConflict
        ? PLACEHOLDER_BTC_PAYMENT_ADDRESS
        : btcPaymentAddress
      : xbtPaymentAddress;
  const activePayIsPlaceholder = isPlaceholderPaymentValue(activePayAddress);

  const activeSpotSummary = useMemo(
    () =>
      isProUnlocked && proLive
        ? withLiveProSpotPrices(initialSpotSummary, proLive)
        : initialSpotSummary,
    [initialSpotSummary, isProUnlocked, proLive]
  );

  // Live benchmark comparisons for the Best-of-Market One-Click TideHash Bar
  const mrrP50UsdThDay =
    proLive?.rent_usd_th_day_p50 ??
    (proLive && activeBtcUsd > 0
      ? (proLive.rent_p50_median / SATS_PER_BTC) * activeBtcUsd
      : initialDelayed.rent_usd_th_day_p50 ??
        (activeBtcUsd > 0 ? (initialDelayed.rent_p50_median / SATS_PER_BTC) * activeBtcUsd : null));

  const mrrP25UsdThDay =
    proLive?.rent_p25 != null && activeBtcUsd > 0
      ? (proLive.rent_p25 / SATS_PER_BTC) * activeBtcUsd
      : null;

  const tidehashFillUsdThDay =
    tideHashTicker?.last_cleared_usd_th_day ??
    tideHashTicker?.base_price_usd_th_day ??
    proOverview?.market?.base_price_usd_th_day ??
    adminOverview?.market?.base_price_usd_th_day ??
    null;

  const proUnpaidCount = proOverview
    ? proOverview.account.awaiting_payment_count + proOverview.account.pending_verification_count
    : 0;

  const activeInlineOrders = isAdminSession
    ? (adminOverview?.orders ?? [])
    : (proOverview?.orders ?? []);

  const calculatorTargetBidUsdThDay =
    activeBtcUsd > 0 && rawAskSatsThDay > 0
      ? (rawAskSatsThDay / SATS_PER_BTC) * activeBtcUsd
      : null;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <TopNavHeader
        locale={locale}
        onLocaleChange={handleLocaleChange}
        sectionLabel="Pro Calculator"
        showBackToIndex
        showProButton={false}
        isProActive={isProUnlocked}
        onLockSession={isProUnlocked ? handleLockSession : undefined}
        onOpenWallet={
          isProUnlocked
            ? () => handleOpenWallet(proUnpaidCount > 0 ? "invoice" : "prepaid")
            : undefined
        }
        walletBalanceUsd={
          isProUnlocked
            ? isAdminSession
              ? (adminOverview?.balance?.balance_usd ?? null)
              : (proOverview?.account?.balance_usd ?? null)
            : null
        }
        walletLabel={
          isProUnlocked && !isAdminSession
            ? proOverview
              ? `$${proOverview.account.balance_usd.toFixed(2)}`
              : "Wallet"
            : undefined
        }
        walletBadgeCount={isProUnlocked && !isAdminSession ? proUnpaidCount : 0}
      />
      <SpotPriceUtilityBar summary={activeSpotSummary} locale={locale} />

      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        {!isProUnlocked ? (
          /* LOCKED PRO ACCESS GATE */
          <main className="mx-auto max-w-4xl space-y-6">
            {/* Clean Hero (Flat on Canvas, No Black Banner) */}
            <section aria-label="Pro Calculator Overview" className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-baton/25 bg-baton/10 px-3 py-1 text-xs font-medium text-baton">
                  <span className="h-1.5 w-1.5 rounded-full bg-baton" aria-hidden="true" />
                  <span>
                    {isFoundingPhase ? "Founding Miner Rate" : "Standard Rate"} · Wallet-Gated
                  </span>
                </span>
                <span className="text-xs text-muted">
                  Feed:{" "}
                  <span className="font-mono text-ink tabular-nums">
                    {formatUtcTimestamp(activeSnapshotTs)}
                  </span>
                </span>
              </div>

              <h1 className="mt-4 text-3xl font-bold tracking-[-0.03em] text-ink sm:text-[38px] sm:leading-[1.12]">
                Pro Hash Arbitrage Calculator
              </h1>
              <p className="mt-2 max-w-2xl text-sm text-muted sm:text-[15px]">
                Enter your public XBT address to unlock live P10–P90 rates, break-even modeling,
                and the Pro Google Sheet.
              </p>
            </section>

            {/* Unlock Card */}
            <section
              aria-label="Pro XBT Wallet Verification"
              className="rounded-2xl border border-hairline bg-surface-elevated p-6 shadow-subtle sm:p-8"
            >
              <div className="flex items-start gap-3.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-baton/25 bg-baton/10 text-baton">
                  <Lock className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
                      Unlock with your XBT wallet
                    </h2>
                    <span className="rounded-full border border-hairline bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted">
                      No passwords
                    </span>
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-muted">
                    Verify your public XBT address with an active sat pass for zero-delay order-book
                    rates and live rig scanning.
                  </p>
                </div>
              </div>

              <form onSubmit={handleVerifyWallet} className="mt-6 flex flex-col gap-3 sm:flex-row">
                <label htmlFor="xbt-wallet-input" className="sr-only">
                  Public XBT Wallet Address
                </label>
                <div className="relative flex-1">
                  <KeyRound
                    className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted"
                    aria-hidden="true"
                  />
                  <input
                    id="xbt-wallet-input"
                    type="text"
                    value={walletInput}
                    onChange={(e) => setWalletInput(e.target.value)}
                    placeholder="Enter public XBT address (e.g. bc1q...)"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-xl border border-hairline bg-canvas py-2.5 pr-4 pl-10 font-mono text-xs text-ink placeholder:text-muted focus:border-baton focus:bg-surface-elevated focus:ring-2 focus:ring-baton/20 focus:outline-none"
                  />
                </div>
                <button
                  id="verify-pro-wallet-btn"
                  type="submit"
                  disabled={verifying}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-baton px-6 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-baton-hover focus:ring-2 focus:ring-baton/30 focus:outline-none disabled:opacity-50"
                >
                  <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{verifying ? "Verifying..." : "Unlock Pro"}</span>
                </button>
              </form>

              {authError && (
                <p
                  id="pro-auth-error"
                  role="alert"
                  className="mt-3 rounded-xl border border-status-critical/30 bg-status-critical/10 px-3.5 py-2.5 text-xs font-medium text-status-critical"
                >
                  {authError}
                </p>
              )}

              {lockedPayload && (
                <div
                  id="pro-locked-banner"
                  role="status"
                  className="mt-4 rounded-xl border border-status-maturing/30 bg-status-maturing/10 px-4 py-3"
                >
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs font-semibold text-status-maturing">
                      {lockedPayload.error}
                    </p>
                    <span className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
                      {lockedPayload.code}
                    </span>
                  </div>
                </div>
              )}
            </section>

            {/* Locked Monthly Sat Pass Tiers */}
            <section aria-label="Sat Pass Access Tiers" className="pt-2">
              <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
                      Sat Pass Access Tiers
                    </h2>
                    {isFoundingPhase ? (
                      <span
                        id="founding-miner-rate-badge"
                        className="rounded-full border border-baton/30 bg-baton/10 px-2.5 py-0.5 text-[11px] font-semibold text-baton"
                      >
                        Founding Miner Rate
                      </span>
                    ) : (
                      <span className="rounded-full border border-hairline bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted">
                        Standard Rate
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    Pay in XBT (Bitcoin Blake2b) or BTC (Bitcoin) sats to activate instant
                    wallet-bound access — zero recurring billing.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div
                    role="group"
                    aria-label="Sat Pass payment rail"
                    className="inline-flex items-center rounded-full border border-[#E2DFD7] bg-[#F8F7F4] p-0.5 dark:border-hairline dark:bg-surface"
                  >
                    <button
                      id="satpass-rail-xbt"
                      type="button"
                      onClick={() => {
                        setPaymentAsset("XBT");
                        setClaimError(null);
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                        paymentAsset === "XBT"
                          ? "bg-surface-elevated text-ink shadow-subtle"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      XBT (Bitcoin Blake2b)
                    </button>
                    <button
                      id="satpass-rail-btc"
                      type="button"
                      onClick={() => {
                        setPaymentAsset("BTC");
                        setClaimError(null);
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                        paymentAsset === "BTC"
                          ? "bg-surface-elevated text-ink shadow-subtle"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      BTC (Bitcoin)
                    </button>
                  </div>
                  <span className="text-xs text-muted">
                    Locked{" "}
                    <span className="font-mono text-ink tabular-nums">
                      {initialPricing.reset_cycle.locked_month}
                    </span>{" "}
                    · {isFoundingPhase ? "1-Month · 3-Month" : "1-Month · 3-Month · 6-Month"}
                  </span>
                </div>
              </div>

              <div
                className={`mt-4 grid grid-cols-1 gap-4 ${
                  activePricingTiers.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"
                }`}
              >
                {activePricingTiers.map((tier) => {
                  const isBestValue = tier.badge === "Best Value";
                  const displaySats =
                    paymentAsset === "BTC" ? tier.btc_price_sats : tier.price_sats;
                  const displayCoins =
                    paymentAsset === "BTC"
                      ? tier.btc_price_btc
                      : tier.price_xbt ?? tier.price_btc;
                  const satsPerMonthDisplay = Math.round(displaySats / tier.months);
                  const isTierCopied = copiedTierAmountId === tier.id;
                  return (
                    <div
                      key={tier.id}
                      className={`flex flex-col justify-between rounded-2xl border p-6 shadow-subtle transition-colors ${
                        isBestValue
                          ? "border-baton bg-surface-elevated"
                          : "border-[#E2DFD7] bg-surface-elevated dark:border-hairline"
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-ink">{tier.label}</span>
                          {tier.badge && (
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                isBestValue
                                  ? "bg-[#FF5700] text-white"
                                  : "border border-[#E2DFD7] bg-[#F8F7F4] text-ink dark:border-hairline dark:bg-surface"
                              }`}
                            >
                              {tier.badge}
                            </span>
                          )}
                        </div>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-baseline gap-1.5">
                            <span className="font-mono text-2xl font-semibold tracking-tight text-[#FF5700] tabular-nums">
                              {displaySats.toLocaleString("en-US")}
                            </span>
                            <span className="text-xs font-medium text-muted">
                              {paymentAsset} sats
                            </span>
                          </div>
                          <button
                            id={`copy-tier-amount-${tier.id}`}
                            type="button"
                            onClick={() => handleCopyTierAmount(tier.id, displaySats)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#E2DFD7] bg-[#F8F7F4] px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-[#FF5700] hover:text-[#FF5700] dark:border-hairline dark:bg-surface"
                          >
                            {isTierCopied ? (
                              <>
                                <Check
                                  className="h-3 w-3 text-status-healthy"
                                  aria-hidden="true"
                                />
                                <span className="text-status-healthy">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" aria-hidden="true" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                          {tier.months === 1 ? (
                            <>
                              ~${tier.usd_anchor}/mo
                              {isFoundingPhase && " · Save vs. $50/mo standard"}
                            </>
                          ) : (
                            <>
                              ~${tier.usd_anchor} total · ~
                              {satsPerMonthDisplay.toLocaleString("en-US")} {paymentAsset} sats/mo
                            </>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                          {displayCoins.toFixed(5)} {paymentAsset} · {tier.duration_days} days
                        </div>
                        <p className="mt-3 text-xs leading-relaxed text-muted">{tier.summary}</p>
                      </div>

                      <div className="mt-5 border-t border-[#E2DFD7] pt-4 dark:border-hairline">
                        <ul className="space-y-2 text-xs text-ink">
                          <li className="flex items-center gap-2">
                            <CheckCircle2
                              className="h-3.5 w-3.5 shrink-0 text-status-healthy"
                              aria-hidden="true"
                            />
                            <span>Live P10–P90 &amp; P25 bargain rates</span>
                          </li>
                          <li className="flex items-center gap-2">
                            <CheckCircle2
                              className="h-3.5 w-3.5 shrink-0 text-status-healthy"
                              aria-hidden="true"
                            />
                            <span>Pro Rig Scanner &amp; 1-click MRR deep links</span>
                          </li>
                          <li className="flex items-center gap-2">
                            <CheckCircle2
                              className="h-3.5 w-3.5 shrink-0 text-status-healthy"
                              aria-hidden="true"
                            />
                            <span>Pro Google Sheet &amp; API access</span>
                          </li>
                        </ul>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Quiet Centered Monthly Reset Caption */}
              <p
                id="pricing-reset-note"
                className="mt-4 text-center text-xs leading-relaxed text-muted"
              >
                {paymentAsset === "BTC" ? (
                  <>
                    BTC sat tiers are derived from the USD pass anchor at current BTC spot (
                    <span className="font-mono font-medium text-ink tabular-nums">
                      ~${refBtcSpotFormatted}
                    </span>
                    ).
                  </>
                ) : (
                  <>
                    XBT sat prices are locked for the calendar month and reset on the 1st using the
                    30-day trailing avg XBT/USD from Arc Hash Index (currently{" "}
                    <span className="font-mono font-medium text-ink tabular-nums">
                      ~${refXbtUsdFormatted}
                    </span>
                    ).
                  </>
                )}{" "}
                {isFoundingPhase && p2OneMonth && p2ThreeMonths && p2SixMonths && (
                  <>
                    Founding Miner rates lock in early access ahead of standard pricing (
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {(paymentAsset === "BTC"
                        ? p2OneMonth.btc_price_sats
                        : p2OneMonth.price_sats
                      ).toLocaleString("en-US")}{" "}
                      {paymentAsset} sats/mo
                    </span>{" "}
                    ·{" "}
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {(paymentAsset === "BTC"
                        ? p2ThreeMonths.btc_price_sats
                        : p2ThreeMonths.price_sats
                      ).toLocaleString("en-US")}{" "}
                      {paymentAsset} sats/3 mo
                    </span>{" "}
                    ·{" "}
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {(paymentAsset === "BTC"
                        ? p2SixMonths.btc_price_sats
                        : p2SixMonths.price_sats
                      ).toLocaleString("en-US")}{" "}
                      {paymentAsset} sats/6 mo
                    </span>
                    ).
                  </>
                )}
              </p>
            </section>

            {/* Pay & Activate Pass Section (Dual Rail: XBT Blake2b or BTC Bitcoin) */}
            <section
              aria-label="Pay and Activate Pass"
              className="rounded-2xl border border-[#E2DFD7] bg-surface-elevated p-6 shadow-subtle dark:border-hairline sm:p-8"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
                    Pay &amp; Activate Pass
                  </h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Send the {paymentAsset} sat tier amount above (add a unique sat suffix, e.g. +1
                    to +99 sats, if desired for unambiguous on-chain TXID matching), then paste
                    your TXID for instant unlock.
                  </p>
                </div>

                <span
                  id="active-payment-rail-badge"
                  className="inline-flex shrink-0 items-center rounded-full border border-[#E2DFD7] bg-[#F8F7F4] px-3 py-1 text-xs font-medium text-ink dark:border-hairline dark:bg-surface"
                >
                  {paymentAsset === "BTC" ? "BTC (Bitcoin) On-Chain" : "XBT (Blake2b) On-Chain"}
                </span>
              </div>

              {/* Critical Cross-Chain Safety Warning (3px Baton Orange left bar) */}
              <div
                id="cross-chain-safety-warning"
                role="note"
                className="mt-4 flex items-start gap-2.5 rounded-r-xl border border-[#E2DFD7] border-l-[3px] border-l-[#FF5700] bg-[#F8F7F4] px-4 py-3 text-xs leading-relaxed text-ink dark:border-hairline dark:border-l-[#FF5700] dark:bg-surface"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#FF5700]"
                  aria-hidden="true"
                />
                <div>
                  <span className="font-semibold">
                    Verify network before sending (
                    {paymentAsset === "BTC" ? "BTC — Bitcoin" : "XBT — Bitcoin Blake2b"}):
                  </span>{" "}
                  XBT and BTC share identical address formats (
                  <span className="font-mono">bc1q...</span>,{" "}
                  <span className="font-mono">bc1p...</span>,{" "}
                  <span className="font-mono">1...</span>,{" "}
                  <span className="font-mono">3...</span>). Do{" "}
                  <span className="font-semibold">not</span> send BTC to an XBT address or XBT to a
                  BTC address — cross-chain sends can result in lost funds.
                </div>
              </div>

              {/* Copyable Public Receiving Address Pill */}
              <div className="mt-4 rounded-xl border border-[#E2DFD7] bg-[#F8F7F4] p-4 dark:border-hairline dark:bg-canvas">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted">
                    {paymentAsset === "BTC"
                      ? "Public BTC (Bitcoin) Treasury Address"
                      : "Public XBT (Blake2b) Treasury Address"}
                  </span>
                  {paymentAsset === "BTC" && hasAddressReuseConflict ? (
                    <span className="rounded-full border border-status-critical/30 bg-status-critical/10 px-2.5 py-0.5 text-[11px] font-medium text-status-critical">
                      Separate BTC Address Required
                    </span>
                  ) : activePayIsPlaceholder ? (
                    <span className="rounded-full border border-status-maturing/30 bg-status-maturing/10 px-2.5 py-0.5 text-[11px] font-medium text-status-maturing">
                      Placeholder · Pending Live Address
                    </span>
                  ) : null}
                </div>

                <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-[#E2DFD7] bg-surface-elevated px-3.5 py-2.5 dark:border-hairline">
                  <code
                    id="pro-payment-address-text"
                    className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs font-medium text-ink tabular-nums"
                  >
                    {activePayAddress}
                  </code>
                  <button
                    id="copy-payment-address-btn"
                    type="button"
                    disabled={paymentAsset === "BTC" && hasAddressReuseConflict}
                    onClick={() => handleCopyPaymentAddress(activePayAddress)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#E2DFD7] bg-[#F8F7F4] px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-[#FF5700] hover:text-[#FF5700] disabled:opacity-40 dark:border-hairline dark:bg-surface"
                  >
                    {copiedPaymentAddr ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-status-healthy" aria-hidden="true" />
                        <span className="text-status-healthy">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>

                <form
                  onSubmit={handleClaimPayment}
                  className="mt-4 border-t border-[#E2DFD7] pt-4 dark:border-hairline"
                >
                  <div className="text-xs font-semibold text-ink">
                    Already sent {paymentAsset}? Verify TXID for instant unlock
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    Checks the{" "}
                    {paymentAsset === "BTC" ? "Bitcoin (BTC)" : "XBT (Blake2b)"} chain
                    immediately and activates your Sat Pass for the submitted public XBT address.
                  </p>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      id="claim-xbt-address"
                      type="text"
                      value={claimAddress}
                      onChange={(e) => setClaimAddress(e.target.value)}
                      placeholder="Your public XBT address to unlock"
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full rounded-xl border border-[#E2DFD7] bg-surface-elevated px-3.5 py-2.5 font-mono text-xs text-ink tabular-nums placeholder:text-muted focus:border-[#FF5700] focus:ring-2 focus:ring-[#FF5700]/20 focus:outline-none dark:border-hairline"
                    />
                    <input
                      id="claim-xbt-txid"
                      type="text"
                      value={claimTxid}
                      onChange={(e) => setClaimTxid(e.target.value)}
                      placeholder={`64-character ${paymentAsset} transaction ID (TXID)`}
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full rounded-xl border border-[#E2DFD7] bg-surface-elevated px-3.5 py-2.5 font-mono text-xs text-ink tabular-nums placeholder:text-muted focus:border-[#FF5700] focus:ring-2 focus:ring-[#FF5700]/20 focus:outline-none dark:border-hairline"
                    />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      {activePricingTiers
                        .map((t) => {
                          const s = paymentAsset === "BTC" ? t.btc_price_sats : t.price_sats;
                          return `${s.toLocaleString("en-US")} ${paymentAsset} sats = ${t.duration_days}d`;
                        })
                        .join(" · ")}
                    </span>
                    <button
                      id="verify-payment-claim-btn"
                      type="submit"
                      disabled={claiming || (paymentAsset === "BTC" && hasAddressReuseConflict)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#FF5700] px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#E04D00] disabled:opacity-50"
                    >
                      <span>
                        {claiming ? "Verifying On-Chain..." : "Verify Payment & Unlock"}
                      </span>
                    </button>
                  </div>
                  {claimError && (
                    <p
                      id="pro-claim-error"
                      role="alert"
                      className="mt-3 rounded-xl border border-status-critical/30 bg-status-critical/10 px-3.5 py-2.5 text-xs font-medium text-status-critical"
                    >
                      {claimError}
                    </p>
                  )}
                </form>
              </div>
            </section>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-muted">
              <span>Looking for delayed public clearing rates?</span>
              <Link
                href="/"
                className="inline-flex items-center gap-1 font-medium text-baton transition-colors hover:text-baton-hover hover:underline"
              >
                ← Return to Public Arc Hash Index
              </Link>
            </div>
          </main>
        ) : (
          /* UNLOCKED PRO WORKSPACE */
          <>
            {isPreview && !proLive && (
              <div
                role="status"
                className="mb-6 rounded-xl border border-status-maturing/30 bg-status-maturing/10 px-4 py-3 text-xs font-medium text-status-maturing"
              >
                Unlocked in preview mode — displaying delayed P50 defaults until live Supabase Pro
                credentials are configured.
              </div>
            )}

            {/* Active Session Bar */}
            <section
              aria-label="Active Pro Session"
              className="rounded-2xl border border-hairline bg-surface-elevated p-5 shadow-subtle sm:px-6"
            >
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-start gap-3">
                  <ShieldCheck
                    className="mt-0.5 h-5 w-5 shrink-0 text-status-healthy"
                    aria-hidden="true"
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-base font-semibold tracking-[-0.015em] text-ink">
                        Pro Hash Arbitrage Calculator
                      </h1>
                      <span className="rounded-full border border-status-healthy/30 bg-status-healthy/10 px-2.5 py-0.5 text-[11px] font-medium text-status-healthy">
                        {isAdminSession ? "Early Access · Live" : `${subscription.tier} · Live`}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {isAdminSession
                        ? "Early access verified · Full Pro Calculator & live P10–P90 telemetry enabled."
                        : (
                          <>
                            Verified{" "}
                            <span className="font-mono text-ink">{subscription.xbt_address}</span> ·
                            Pass valid through{" "}
                            <span className="font-mono tabular-nums">
                              {formatUtcTimestamp(subscription.expires_at)}
                            </span>
                          </>
                        )}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    id="open-importdata-modal-btn"
                    type="button"
                    onClick={() => setSheetModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-baton hover:text-baton"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-baton" aria-hidden="true" />
                    <span>Pro Sheet</span>
                  </button>
                  <button
                    id="refresh-pro-live-btn"
                    type="button"
                    disabled={refreshing}
                    onClick={handleRefreshLive}
                    className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-baton hover:text-baton disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                      aria-hidden="true"
                    />
                    <span>{refreshing ? "Syncing..." : "Refresh Live"}</span>
                  </button>
                  <button
                    id="lock-pro-session-btn"
                    type="button"
                    onClick={handleLockSession}
                    className="rounded-full border border-hairline bg-surface px-3.5 py-1.5 text-xs font-medium text-muted transition-colors hover:border-hairline-strong hover:text-ink"
                  >
                    Lock Session
                  </button>
                </div>
              </div>

              {authError && (
                <p
                  id="pro-auth-error"
                  role="alert"
                  className="mt-3 rounded-xl border border-status-critical/30 bg-status-critical/10 px-3.5 py-2.5 text-xs font-medium text-status-critical"
                >
                  {authError}
                </p>
              )}
            </section>

            {/* Unlocked Live Pro Percentile Matrix */}
            {proLive && (
              <section
                aria-label="Live Pro Percentile Distribution"
                className="mt-6 rounded-2xl border border-hairline bg-surface-elevated p-5 shadow-subtle sm:p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">
                      Live XBT (Blake2b) Order-Book Percentiles
                    </h2>
                    <p className="mt-0.5 text-xs text-muted">
                      Click any benchmark pill to load its live rate directly into the calculator
                      below
                    </p>
                  </div>
                  <span className="font-mono text-xs text-muted tabular-nums">
                    {proLive.provider_count}{" "}
                    {proLive.provider_count === 1 ? "marketplace" : "marketplaces"} ·{" "}
                    {proLive.unique_owners_count !== null
                      ? `${proLive.unique_owners_count.toLocaleString("en-US")} owners · `
                      : ""}
                    {proLive.active_rigs_count.toLocaleString("en-US")} rigs · Listed{" "}
                    {formatHashrateTh(proLive.total_listed_th)} · Avail{" "}
                    {formatHashrateTh(proLive.available_th)} · Util{" "}
                    {formatPct(proLive.utilization_pct, 1)} · Eff{" "}
                    {formatPct(proLive.avg_delivery_eff_pct, 1)}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  {[
                    { id: "p10", label: "P10 Floor", val: proLive.rent_p10 },
                    { id: "p25", label: "P25 Bargain", val: proLive.rent_p25 },
                    { id: "p50", label: "P50 Median", val: proLive.rent_p50_median },
                    { id: "p75", label: "P75 Upper", val: proLive.rent_p75 },
                    { id: "p90", label: "P90 Burst", val: proLive.rent_p90 },
                    { id: "cap", label: "Cap-Weighted", val: proLive.rent_mean_cap_weighted },
                  ].map((item) => {
                    const isSelected =
                      item.val !== null && Math.round(item.val) === rawAskSatsThDay;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={item.val === null}
                        onClick={() => {
                          if (item.val !== null) {
                            setRawAskSatsThDay(Math.round(item.val));
                            setScannerExpanded(true);
                            setScannerNonce((n) => n + 1);
                          }
                        }}
                        className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-all disabled:opacity-40 ${
                          isSelected
                            ? "border-baton/50 bg-baton/5 ring-1 ring-baton/30"
                            : "border-hairline bg-canvas/60 hover:border-baton/40 hover:bg-surface-elevated"
                        }`}
                      >
                        <span className="text-xs font-medium text-muted">{item.label}</span>
                        <span className="mt-1 font-mono text-sm font-semibold text-ink tabular-nums">
                          {formatSats(item.val, 0)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Main Arbitrage Calculator Grid */}
            <main className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left: Configurable Inputs */}
              <section
                aria-label="Calculator Parameters"
                className="flex flex-col rounded-2xl border border-hairline bg-surface-elevated p-6 shadow-subtle lg:col-span-5"
              >
                <div>
                  <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
                    Rental &amp; Execution Assumptions
                  </h2>
                  <p className="mt-1 text-xs text-muted">
                    Adjust parameters to model real-world Stratum haircuts and bid discipline.
                  </p>

                  <div className="mt-5 space-y-4">
                    {/* Daily Target (XBT) */}
                    <div>
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="input-daily-target"
                          className="text-xs font-medium text-ink"
                        >
                          Daily Target (XBT)
                        </label>
                        <span className="font-mono text-xs text-muted tabular-nums">
                          {formatUsd(dailyTargetXbt * activeXbtUsd, 2)} spot value
                        </span>
                      </div>
                      <input
                        id="input-daily-target"
                        type="number"
                        min="0.01"
                        step="0.1"
                        value={dailyTargetXbt}
                        onChange={(e) => setDailyTargetXbt(Math.max(0, Number(e.target.value) || 0))}
                        className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas/50 px-3.5 py-2.5 font-mono text-sm font-medium text-ink tabular-nums transition-colors focus:border-baton focus:bg-surface-elevated focus:ring-2 focus:ring-baton/20 focus:outline-none"
                      />
                    </div>

                    {/* Raw Rental Ask (sats/TH/day) */}
                    <div>
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="input-raw-ask"
                          className="text-xs font-medium text-ink"
                        >
                          Marketplace Ask (sats/TH/day)
                        </label>
                        <span className="font-mono text-xs text-muted tabular-nums">
                          {formatBtc(rawAskSatsThDay / 100_000_000, 8)}
                        </span>
                      </div>
                      <input
                        id="input-raw-ask"
                        type="number"
                        min="1"
                        step="10"
                        value={rawAskSatsThDay}
                        onChange={(e) => setRawAskSatsThDay(Math.max(0, Number(e.target.value) || 0))}
                        className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas/50 px-3.5 py-2.5 font-mono text-sm font-medium text-ink tabular-nums transition-colors focus:border-baton focus:bg-surface-elevated focus:ring-2 focus:ring-baton/20 focus:outline-none"
                      />
                    </div>

                    {/* Marketplace Fee (%) & Indifference Buffer (±%) */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="input-marketplace-fee"
                          className="text-xs font-medium text-ink"
                        >
                          Marketplace Fee (%)
                        </label>
                        <input
                          id="input-marketplace-fee"
                          type="number"
                          min="0"
                          max="25"
                          step="0.25"
                          value={marketplaceFeePct}
                          onChange={(e) =>
                            setMarketplaceFeePct(Math.max(0, Number(e.target.value) || 0))
                          }
                          className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas/50 px-3.5 py-2.5 font-mono text-sm font-medium text-ink tabular-nums transition-colors focus:border-baton focus:bg-surface-elevated focus:ring-2 focus:ring-baton/20 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="input-indifference-buffer"
                          className="text-xs font-medium text-ink"
                        >
                          Indifference Buffer (±%)
                        </label>
                        <input
                          id="input-indifference-buffer"
                          type="number"
                          min="0"
                          max="50"
                          step="1"
                          value={indifferenceBufferPct}
                          onChange={(e) =>
                            setIndifferenceBufferPct(Math.max(0, Number(e.target.value) || 0))
                          }
                          className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas/50 px-3.5 py-2.5 font-mono text-sm font-medium text-ink tabular-nums transition-colors focus:border-baton focus:bg-surface-elevated focus:ring-2 focus:ring-baton/20 focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Delivered Efficiency (75%–95%) */}
                    <div className="rounded-xl border border-hairline bg-canvas/60 p-3.5">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="input-delivery-eff"
                          className="text-xs font-medium text-ink"
                        >
                          Delivered Efficiency ({MIN_EFFICIENCY_PCT}%–{MAX_EFFICIENCY_PCT}%)
                        </label>
                        <span className="font-mono text-xs font-semibold text-baton tabular-nums">
                          {outputs.clampedEfficiencyPct.toFixed(1)}%
                        </span>
                      </div>
                      <input
                        id="input-delivery-eff"
                        type="range"
                        min={MIN_EFFICIENCY_PCT}
                        max={MAX_EFFICIENCY_PCT}
                        step="0.5"
                        value={outputs.clampedEfficiencyPct}
                        onChange={(e) => setDeliveryEfficiencyPct(Number(e.target.value))}
                        className="mt-2.5 w-full cursor-pointer accent-[#FF5700]"
                      />
                      {/* Mathematically aligned tick notches (thumb-compensated 8px inset) */}
                      <div className="relative mt-1 h-1.5 w-full" aria-hidden="true">
                        {EFFICIENCY_SCALE_PRESETS.map((preset) => {
                          const ratio =
                            (preset.value - MIN_EFFICIENCY_PCT) /
                            (MAX_EFFICIENCY_PCT - MIN_EFFICIENCY_PCT);
                          const isActive =
                            Math.abs(outputs.clampedEfficiencyPct - preset.value) < 0.01;
                          return (
                            <span
                              key={`tick-${preset.value}`}
                              style={{ left: `calc(8px + (100% - 16px) * ${ratio})` }}
                              className={`absolute top-0 h-1.5 w-px -translate-x-1/2 transition-colors ${
                                isActive ? "bg-baton" : "bg-hairline-strong"
                              }`}
                            />
                          );
                        })}
                      </div>
                      {/* Clickable quick-snap scale labels aligned to true track coordinates */}
                      <div
                        id="delivery-eff-scale"
                        className="relative mt-1 h-8 w-full text-[11px]"
                      >
                        {EFFICIENCY_SCALE_PRESETS.map((preset) => {
                          const ratio =
                            (preset.value - MIN_EFFICIENCY_PCT) /
                            (MAX_EFFICIENCY_PCT - MIN_EFFICIENCY_PCT);
                          const isActive =
                            Math.abs(outputs.clampedEfficiencyPct - preset.value) < 0.01;
                          const positionStyle =
                            preset.align === "center"
                              ? { left: `calc(8px + (100% - 16px) * ${ratio})` }
                              : undefined;
                          const alignClass =
                            preset.align === "left"
                              ? "left-0 items-start text-left"
                              : preset.align === "right"
                                ? "right-0 items-end text-right"
                                : "-translate-x-1/2 items-center text-center";
                          return (
                            <button
                              key={preset.value}
                              id={`eff-preset-${preset.value}`}
                              type="button"
                              aria-pressed={isActive}
                              aria-label={`Set delivered efficiency to ${preset.value}% (${preset.caption})`}
                              onClick={() => setDeliveryEfficiencyPct(preset.value)}
                              style={positionStyle}
                              className={`absolute top-0 flex cursor-pointer flex-col leading-tight whitespace-nowrap rounded-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-baton/40 ${alignClass} ${
                                isActive ? "text-baton" : "text-muted hover:text-ink"
                              }`}
                            >
                              <span className="font-mono text-[11px] font-medium tabular-nums">
                                {preset.value}%
                              </span>
                              <span className="font-sans text-[10px] opacity-85">
                                {preset.caption}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Reference Network & Marketplace Telemetry Footer */}
                <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-hairline pt-4 text-xs text-muted">
                  <div className="flex items-center justify-between">
                    <span>BTC/USD</span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {formatUsd(activeBtcUsd, 0)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>XBT/USD</span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {formatUsd(activeXbtUsd, 2)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Spot XBT/BTC</span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {activeSpotRatio.toFixed(8)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Net Hash</span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {(activeNetHashThs / 1000).toFixed(2)} PH/s
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Marketplaces</span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {proLive ? proLive.provider_count : (initialDelayed.provider_count ?? "—")}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Rig Owners</span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {(() => {
                        const owners = proLive
                          ? proLive.unique_owners_count
                          : initialDelayed.unique_owners_count;
                        return owners !== null ? owners.toLocaleString("en-US") : "—";
                      })()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Listed</span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {formatHashrateTh(
                        proLive ? proLive.total_listed_th : initialDelayed.total_listed_th
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Available</span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {formatHashrateTh(
                        proLive ? proLive.available_th : initialDelayed.available_th
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Active Rigs</span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {proLive
                        ? proLive.active_rigs_count.toLocaleString("en-US")
                        : initialDelayed.active_rigs_count !== null
                          ? initialDelayed.active_rigs_count.toLocaleString("en-US")
                          : "—"}
                    </span>
                  </div>
                </div>
              </section>

              {/* Right: Arbitrage Outputs & Regime Signal */}
              <section
                aria-label="Arbitrage Execution Outputs"
                className="flex flex-col justify-between rounded-2xl border border-hairline bg-surface-elevated p-6 shadow-subtle lg:col-span-7"
              >
                <div>
                  {/* Regime Signal Banner */}
                  <div className="flex flex-col gap-3 border-b border-hairline pb-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <span className="text-xs font-medium text-muted">
                        Execution Regime Signal · Effective @ {outputs.clampedEfficiencyPct}% Eff ·{" "}
                        {proLive ? "LIVE PRO" : `DELAYED PUBLIC ≥${initialDelayed.delay_minutes}m`}
                      </span>
                      <p className="mt-1 text-xs text-muted">{regimeMeta.headline}</p>
                    </div>
                    <span
                      id="calculator-regime-badge"
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${regimeMeta.className}`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${regimeMeta.dotClass}`}
                        aria-hidden="true"
                      />
                      {regimeMeta.label}
                    </span>
                  </div>

                  {/* Primary Output Metrics (Flattened Tiles) */}
                  <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div className="rounded-xl border border-hairline bg-canvas/60 p-4">
                      <div className="text-xs font-medium text-muted">Effective Rate (All-In)</div>
                      <div className="mt-1.5 font-mono text-xl font-semibold text-baton tabular-nums">
                        {formatSats(outputs.effectiveRateSatsThDay, 0)} / TH/d
                      </div>
                      <div className="mt-1 font-mono text-xs text-muted tabular-nums">
                        {formatBtc(outputs.effectiveRateBtcThDay, 8)} / TH/d ·{" "}
                        {formatUsd(outputs.effectiveRateBtcThDay * activeBtcUsd, 2)} / TH/d
                      </div>
                    </div>

                    <div className="rounded-xl border border-hairline bg-canvas/60 p-4">
                      <div className="text-xs font-medium text-muted">
                        Required Hashrate (Posted)
                      </div>
                      <div className="mt-1.5 font-mono text-xl font-semibold text-ink tabular-nums">
                        {outputs.requiredHashrateThs.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{" "}
                        TH/s
                      </div>
                      <div className="mt-1 font-mono text-xs text-muted tabular-nums">
                        {outputs.thPerXbtDay.toFixed(2)} eff TH/s per 1 XBT/day
                      </div>
                    </div>

                    <div className="rounded-xl border border-hairline bg-canvas/60 p-4">
                      <div className="text-xs font-medium text-muted">
                        Break-Even XBT / BTC &amp; USD
                      </div>
                      <div className="mt-1.5 font-mono text-xl font-semibold text-ink tabular-nums">
                        {outputs.breakevenXbtBtc.toFixed(8)} BTC
                      </div>
                      <div className="mt-1 font-mono text-xs text-muted tabular-nums">
                        {formatUsd(outputs.breakevenXbtUsd, 2)} / XBT (Spot:{" "}
                        {formatUsd(activeXbtUsd, 2)})
                      </div>
                    </div>

                    <div className="rounded-xl border border-hairline bg-canvas/60 p-4">
                      <div className="text-xs font-medium text-muted">Arbitrage Spread %</div>
                      <div
                        className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
                          outputs.arbSpreadPct > indifferenceBufferPct
                            ? "text-status-healthy"
                            : outputs.arbSpreadPct < -indifferenceBufferPct
                              ? "text-status-critical"
                              : "text-status-maturing"
                        }`}
                      >
                        {formatSignedPct(outputs.arbSpreadPct, 2)}
                      </div>
                      <div className="mt-1 font-mono text-xs text-muted tabular-nums">
                        Buffer threshold: ±{indifferenceBufferPct.toFixed(0)}%
                      </div>
                    </div>
                  </div>

                  {/* Net Daily Profit Highlight */}
                  <div className="mt-4 rounded-xl border border-hairline bg-canvas p-4 sm:p-5">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
                      <div>
                        <div className="text-xs font-medium text-muted">
                          Net Daily Profit vs. Buying Spot ({dailyTargetXbt} XBT/day)
                        </div>
                        <div
                          className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
                            profitPositive ? "text-status-healthy" : "text-status-critical"
                          }`}
                        >
                          {profitPositive ? "+" : "-"}
                          {formatUsd(Math.abs(outputs.netDailyProfitUsd), 2)} / day
                        </div>
                      </div>
                      <div className="font-mono text-xs text-ink tabular-nums sm:text-right">
                        <div className="font-medium">
                          {outputs.netDailyProfitBtc >= 0 ? "+" : "-"}
                          {Math.abs(outputs.netDailyProfitBtc).toFixed(8)} BTC
                        </div>
                        <div className="text-muted">
                          ({outputs.netDailyProfitSats >= 0 ? "+" : "-"}
                          {Math.round(Math.abs(outputs.netDailyProfitSats)).toLocaleString("en-US")}{" "}
                          sats)
                        </div>
                      </div>
                    </div>
                    <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3 text-xs text-muted">
                      <span>
                        Daily Rental Spend:{" "}
                        <span className="font-mono font-medium text-ink tabular-nums">
                          {formatUsd(outputs.dailyRentalCostUsd, 2)}
                        </span>
                      </span>
                      <span>
                        Equivalent Spot Cost:{" "}
                        <span className="font-mono font-medium text-ink tabular-nums">
                          {formatUsd(outputs.dailySpotCostUsd, 2)}
                        </span>
                      </span>
                    </div>

                    {/* Sleek Inline TideHash Order Trigger & Confirmation Modal */}
                    <OneClickTideHashBar
                      tidehashFillUsdThDay={tidehashFillUsdThDay}
                      mrrP50UsdThDay={mrrP50UsdThDay}
                      mrrP25UsdThDay={mrrP25UsdThDay}
                      calculatorBidUsdThDay={calculatorTargetBidUsdThDay}
                      btcUsd={activeBtcUsd}
                      xbtUsd={activeXbtUsd}
                      requiredHashrateThs={outputs.requiredHashrateThs}
                      remainingCapUsd={
                        isAdminSession
                          ? (adminOverview?.balance?.daily_remaining_usd ?? null)
                          : (proOverview?.account?.daily_remaining_usd ?? null)
                      }
                      prepaidBalanceUsd={
                        isAdminSession
                          ? (adminOverview?.balance?.balance_usd ?? 0)
                          : (proOverview?.account?.balance_usd ?? 0)
                      }
                      isAdminSession={isAdminSession}
                      walletUnlocked={isAdminSession || Boolean(proExecutionToken)}
                      apiConfigured={
                        isAdminSession
                          ? (adminOverview?.configured ?? null)
                          : (proOverview?.configured ?? proAuthStatus?.tidehash_configured ?? null)
                      }
                      defaultPoolUrl={proOverview?.account?.default_pool_url}
                      defaultWorker={proOverview?.account?.default_worker}
                      activeOrders={activeInlineOrders}
                      submitting={oneClickBusy}
                      lastResult={oneClickResult}
                      onExecuteOrder={handleOneClickExecute}
                      onOpenWallet={(tab, suggestedUsd, preferredAsset) =>
                        handleOpenWallet(tab, suggestedUsd, preferredAsset)
                      }
                      onCustomizeOrder={handleCustomizeFromOneClick}
                      onPreviewCancelOrder={handleInlinePreviewCancel}
                      onConfirmCancelOrder={handleInlineConfirmCancel}
                    />
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3.5 text-xs text-muted">
                  <span className="font-mono text-[11px]">
                    Formula: Effective Rate = (Raw Ask × (1 + Fee)) / Efficiency
                  </span>
                  <button
                    type="button"
                    onClick={() => setSheetModalOpen(true)}
                    className="font-medium text-baton transition-colors hover:text-baton-hover hover:underline"
                  >
                    Export to Pro Google Sheet →
                  </button>
                </div>
              </section>
            </main>

            <ProRigScanner
              maxAskSats={rawAskSatsThDay}
              minEfficiencyPct={outputs.clampedEfficiencyPct}
              requiredHashrateThs={outputs.requiredHashrateThs}
              breakevenRawAskSats={breakevenRawAskSats}
              targetBidUsdThDay={calculatorTargetBidUsdThDay}
              verifiedAddress={verifiedAddress}
              adminCodeSession={adminCodeSession}
              expanded={scannerExpanded}
              onExpandedChange={setScannerExpanded}
              scanNonce={scannerNonce}
              mrrMarketplaceUrl={mrrMarketplaceUrl}
              hasMrrReferral={hasMrrReferral}
              onLowerEfficiency={(eff) => setDeliveryEfficiencyPct(clampEfficiencyPct(eff))}
              onSessionLocked={handleScannerSessionLocked}
              onTideHashTickerChange={setTideHashTicker}
            />

            {((isAdminSession && adminCodeSession) || verifiedAddress) && (
              <TideHashPartnerDesk
                mode={isAdminSession ? "operator" : "pro"}
                adminCodeSession={adminCodeSession}
                verifiedAddress={verifiedAddress}
                btcUsd={activeBtcUsd}
                xbtUsd={activeXbtUsd}
                targetBidUsdThDay={calculatorTargetBidUsdThDay}
                requiredHashrateThs={outputs.requiredHashrateThs}
                expanded={deskExpanded}
                onExpandedChange={setDeskExpanded}
                newOrderOpen={deskNewOrderOpen}
                onNewOrderOpenChange={setDeskNewOrderOpen}
                prefillBidUsd={deskPrefill.bidUsd}
                prefillSpeedThs={deskPrefill.speedThs}
                prefillAsset={deskPrefill.asset}
                prefillNonce={deskPrefill.nonce}
                proAuthStatus={proAuthStatus}
                proExecutionToken={proExecutionToken}
                proOverview={proOverview}
                proLoading={proLoading}
                onRefreshProOverview={() => refreshProOverview()}
                onSubmitProDeposit={handleSubmitPrepaidDeposit}
                onOpenWallet={(tab, suggestedUsd, preferredAsset) =>
                  handleOpenWallet(tab, suggestedUsd, preferredAsset)
                }
                onSelectInvoiceForCheckout={(inv, preferredAsset) => {
                  if (preferredAsset) {
                    setWalletPreferredAsset(preferredAsset);
                  }
                  setSelectedInvoice(inv);
                  setWalletDrawerTab("invoice");
                  setWalletDrawerOpen(true);
                }}
                onCancelUnpaidInvoice={handleCancelUnpaidInvoice}
                adminOverview={adminOverview}
                adminLoading={adminLoading}
                adminTopupInvoice={adminTopupInvoice}
                adminTopupBusy={adminTopupBusy}
                onRefreshAdminOverview={refreshAdminOverview}
                onRequestAdminTopup={handleRequestAdminTopup}
                onCheckAdminTopupSettlement={handleCheckAdminTopupSettlement}
                onDismissAdminInvoice={() => setAdminTopupInvoice(null)}
              />
            )}
          </>
        )}
      </div>

      {isProUnlocked && (
        <ExecutionWalletDrawer
          open={walletDrawerOpen}
          initialTab={walletDrawerTab}
          onClose={() => setWalletDrawerOpen(false)}
          isAdminSession={isAdminSession}
          verifiedAddress={verifiedAddress}
          btcUsd={activeBtcUsd}
          xbtUsd={activeXbtUsd}
          prefundSuggestedUsd={prefundSuggestedUsd}
          preferredAsset={walletPreferredAsset}
          selectedInvoice={selectedInvoice}
          onSelectInvoice={setSelectedInvoice}
          proAuthStatus={proAuthStatus}
          proExecutionToken={proExecutionToken}
          proOverview={proOverview}
          proLoading={proLoading}
          proAuthBusy={proAuthBusy}
          proAuthError={proAuthError}
          onUnlockOrSetupPro={handleUnlockOrSetupPro}
          onRefreshProOverview={() => refreshProOverview()}
          onSubmitInvoicePayment={handleSubmitInvoicePayment}
          onCancelUnpaidInvoice={handleCancelUnpaidInvoice}
          onSubmitPrepaidDeposit={handleSubmitPrepaidDeposit}
          onSavePoolDefaults={handleSavePoolDefaults}
          adminOverview={adminOverview}
          adminTopupInvoice={adminTopupInvoice}
          adminTopupBusy={adminTopupBusy}
          onRequestAdminTopup={handleRequestAdminTopup}
          onCheckAdminTopupSettlement={handleCheckAdminTopupSettlement}
          onRefreshAdminOverview={refreshAdminOverview}
          onDismissAdminInvoice={() => setAdminTopupInvoice(null)}
          drawerNotice={drawerNotice}
        />
      )}

      {isProUnlocked && (
        <ImportDataModal
          open={sheetModalOpen}
          onClose={() => setSheetModalOpen(false)}
          siteUrl={siteUrl}
          googleSheetUrl={googleSheetUrl}
        />
      )}
    </div>
  );
}
