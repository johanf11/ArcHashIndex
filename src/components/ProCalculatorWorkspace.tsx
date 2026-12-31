"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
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
  SATS_PER_BTC,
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
import type {
  LatestIndexPayload,
  ProLiveIndexPayload,
  ProLockedPayload,
  ProSubscriptionInfo,
  ProVerifySuccessPayload,
} from "@/lib/types";
import { ImportDataModal } from "./ImportDataModal";
import { ProRigScanner } from "./ProRigScanner";
import { TideHashPartnerDesk } from "./TideHashPartnerDesk";

interface ProCalculatorWorkspaceProps {
  initialDelayed: LatestIndexPayload;
  initialPricing: PricingPayload;
  isPreview: boolean;
  siteUrl: string;
  googleSheetUrl: string;
  xbtPaymentAddress: string;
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

export function ProCalculatorWorkspace({
  initialDelayed,
  initialPricing,
  isPreview,
  siteUrl,
  googleSheetUrl,
  xbtPaymentAddress,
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

  // Payment rail & instant TXID claim state
  const [copiedPaymentAddr, setCopiedPaymentAddr] = useState(false);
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
    setRawAskSatsThDay(Math.round(initialDelayed.rent_p50_median));
    setDeliveryEfficiencyPct(85.0);
  }

  function handleScannerSessionLocked(locked: ProLockedPayload) {
    setSubscription(null);
    setProLive(null);
    setVerifiedAddress(null);
    setAdminCodeSession(null);
    setScannerExpanded(false);
    setLockedPayload(locked);
  }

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

  async function handleClaimPayment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const addr = claimAddress.trim();
    const txid = claimTxid.trim();
    if (!addr || !txid) {
      setClaimError("Enter both your public XBT wallet address and 64-character payment TXID.");
      return;
    }

    setClaiming(true);
    setClaimError(null);

    try {
      const response = await fetch("/api/v1/pro/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ xbt_address: addr, txid }),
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
  const p2OneMonth = phase2Tiers.find((t) => t.id === "1_month");
  const p2ThreeMonths = phase2Tiers.find((t) => t.id === "3_months");
  const p2SixMonths = phase2Tiers.find((t) => t.id === "6_months");
  const activePayAddress = xbtPaymentAddress;
  const activePayIsPlaceholder = isPlaceholderPaymentValue(activePayAddress);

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
      />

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
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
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
                    Pay in XBT sats to activate instant wallet-bound access — zero recurring billing.
                  </p>
                </div>
                <span className="text-xs text-muted">
                  Locked{" "}
                  <span className="font-mono text-ink tabular-nums">
                    {initialPricing.reset_cycle.locked_month}
                  </span>{" "}
                  · {isFoundingPhase ? "1-Month · 3-Month" : "1-Month · 3-Month · 6-Month"}
                </span>
              </div>

              <div
                className={`mt-4 grid grid-cols-1 gap-4 ${
                  activePricingTiers.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"
                }`}
              >
                {activePricingTiers.map((tier) => {
                  const isBestValue = tier.badge === "Best Value";
                  return (
                    <div
                      key={tier.id}
                      className={`flex flex-col justify-between rounded-2xl border p-6 shadow-subtle transition-colors ${
                        isBestValue
                          ? "border-baton bg-surface-elevated"
                          : "border-hairline bg-surface-elevated"
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-ink">{tier.label}</span>
                          {tier.badge && (
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                isBestValue
                                  ? "bg-baton text-white"
                                  : "border border-hairline bg-surface text-ink"
                              }`}
                            >
                              {tier.badge}
                            </span>
                          )}
                        </div>
                        <div className="mt-3 flex items-baseline gap-1.5">
                          <span className="font-mono text-2xl font-semibold tracking-tight text-baton tabular-nums">
                            {tier.price_sats.toLocaleString("en-US")}
                          </span>
                          <span className="text-xs font-medium text-muted">XBT sats</span>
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
                              {tier.sats_per_month.toLocaleString("en-US")} XBT sats/mo
                            </>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                          {(tier.price_xbt ?? tier.price_btc).toFixed(5)} XBT ·{" "}
                          {tier.duration_days} days
                        </div>
                        <p className="mt-3 text-xs leading-relaxed text-muted">{tier.summary}</p>
                      </div>

                      <div className="mt-5 border-t border-hairline pt-4">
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
                XBT sat prices are locked for the calendar month and reset on the 1st using the
                30-day trailing avg XBT/USD from Arc Hash Index (currently{" "}
                <span className="font-mono font-medium text-ink tabular-nums">
                  ~${refXbtUsdFormatted}
                </span>
                ).{" "}
                {isFoundingPhase && p2OneMonth && p2ThreeMonths && p2SixMonths && (
                  <>
                    Founding Miner rates lock in early access ahead of standard pricing (
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {p2OneMonth.price_sats.toLocaleString("en-US")} XBT sats/mo
                    </span>{" "}
                    ·{" "}
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {p2ThreeMonths.price_sats.toLocaleString("en-US")} XBT sats/3 mo
                    </span>{" "}
                    ·{" "}
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {p2SixMonths.price_sats.toLocaleString("en-US")} XBT sats/6 mo
                    </span>
                    ).
                  </>
                )}
              </p>
            </section>

            {/* Pay & Activate Pass Section (XBT On-Chain) */}
            <section
              aria-label="Pay and Activate Pass"
              className="rounded-2xl border border-hairline bg-surface-elevated p-6 shadow-subtle sm:p-8"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
                    Pay &amp; Activate Pass
                  </h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Send the locked XBT sat tier amount below (add a unique sat suffix, e.g. +1 to
                    +99 sats, if desired for unambiguous on-chain TXID matching), then paste your
                    TXID for instant unlock.
                  </p>
                </div>

                <span className="inline-flex shrink-0 items-center rounded-full border border-hairline bg-surface px-3 py-1 text-xs font-medium text-ink">
                  XBT (Blake2b) On-Chain
                </span>
              </div>

              {/* Copyable Public Receiving Address Pill */}
              <div className="mt-4 rounded-xl border border-hairline bg-canvas p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted">
                    Public XBT (Blake2b) Treasury Address
                  </span>
                  {activePayIsPlaceholder && (
                    <span className="rounded-full border border-status-maturing/30 bg-status-maturing/10 px-2.5 py-0.5 text-[11px] font-medium text-status-maturing">
                      Placeholder · Pending Live Address
                    </span>
                  )}
                </div>

                <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-hairline bg-surface-elevated px-3.5 py-2.5">
                  <code
                    id="pro-payment-address-text"
                    className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs font-medium text-ink"
                  >
                    {activePayAddress}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopyPaymentAddress(activePayAddress)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-hairline bg-surface px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-baton hover:text-baton"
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

                <form onSubmit={handleClaimPayment} className="mt-4 border-t border-hairline pt-4">
                  <div className="text-xs font-semibold text-ink">
                    Already sent XBT? Verify TXID for instant unlock
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    Checks the XBT (Blake2b) chain immediately and whitelists your wallet based on
                    the locked monthly sat tier sent.
                  </p>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      id="claim-xbt-address"
                      type="text"
                      value={claimAddress}
                      onChange={(e) => setClaimAddress(e.target.value)}
                      placeholder="Your public XBT address to whitelist"
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full rounded-xl border border-hairline bg-surface-elevated px-3.5 py-2.5 font-mono text-xs text-ink placeholder:text-muted focus:border-baton focus:ring-2 focus:ring-baton/20 focus:outline-none"
                    />
                    <input
                      id="claim-xbt-txid"
                      type="text"
                      value={claimTxid}
                      onChange={(e) => setClaimTxid(e.target.value)}
                      placeholder="64-character XBT transaction ID (TXID)"
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full rounded-xl border border-hairline bg-surface-elevated px-3.5 py-2.5 font-mono text-xs text-ink placeholder:text-muted focus:border-baton focus:ring-2 focus:ring-baton/20 focus:outline-none"
                    />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      {activePricingTiers
                        .map(
                          (t) =>
                            `${t.price_sats.toLocaleString("en-US")} sats = ${t.duration_days}d`
                        )
                        .join(" · ")}
                    </span>
                    <button
                      id="verify-payment-claim-btn"
                      type="submit"
                      disabled={claiming}
                      className="inline-flex items-center gap-1.5 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas transition-colors hover:bg-baton hover:text-white disabled:opacity-50"
                    >
                      <span>{claiming ? "Verifying On-Chain..." : "Verify Payment & Unlock"}</span>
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
                className="flex flex-col justify-between rounded-2xl border border-hairline bg-surface-elevated p-6 shadow-subtle lg:col-span-5"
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

                    {/* Delivered Efficiency (75%–90%) */}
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
                      <div className="mt-1.5 flex justify-between text-[11px] text-muted">
                        <span>75% (Stressed)</span>
                        <span>85% (Baseline)</span>
                        <span>90% (Optimized)</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Reference Network & Marketplace Telemetry Footer */}
                <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-hairline pt-4 text-xs text-muted">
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
              targetBidUsdThDay={
                activeBtcUsd > 0 && rawAskSatsThDay > 0
                  ? (rawAskSatsThDay / SATS_PER_BTC) * activeBtcUsd
                  : null
              }
              verifiedAddress={verifiedAddress}
              adminCodeSession={adminCodeSession}
              expanded={scannerExpanded}
              onExpandedChange={setScannerExpanded}
              scanNonce={scannerNonce}
              mrrMarketplaceUrl={mrrMarketplaceUrl}
              hasMrrReferral={hasMrrReferral}
              onLowerEfficiency={(eff) => setDeliveryEfficiencyPct(clampEfficiencyPct(eff))}
              onSessionLocked={handleScannerSessionLocked}
            />

            {isAdminSession && adminCodeSession && (
              <TideHashPartnerDesk
                adminCodeSession={adminCodeSession}
                targetBidUsdThDay={
                  activeBtcUsd > 0 && rawAskSatsThDay > 0
                    ? (rawAskSatsThDay / SATS_PER_BTC) * activeBtcUsd
                    : null
                }
                requiredHashrateThs={outputs.requiredHashrateThs}
              />
            )}
          </>
        )}
      </div>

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
