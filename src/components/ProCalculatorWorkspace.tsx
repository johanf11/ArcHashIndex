"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowLeft,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  ShieldCheck,
  Unlock,
} from "lucide-react";
import { ArcLogo } from "@/components/ArcLogo";
import {
  clampEfficiencyPct,
  computeHashArbitrage,
  type CalculatorRegimeSignal,
} from "@/lib/arbitrage";
import {
  DEFAULT_INDIFFERENCE_BUFFER_PCT,
  MAX_EFFICIENCY_PCT,
  MIN_EFFICIENCY_PCT,
  PRO_PASS_OPTIONS,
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
import type {
  LatestIndexPayload,
  ProLiveIndexPayload,
  ProLockedPayload,
  ProVerifySuccessPayload,
} from "@/lib/types";
import { ImportDataModal } from "./ImportDataModal";

interface ProCalculatorWorkspaceProps {
  initialDelayed: LatestIndexPayload;
  isPreview: boolean;
  siteUrl: string;
  googleSheetUrl: string;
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
  isPreview,
  siteUrl,
  googleSheetUrl,
}: ProCalculatorWorkspaceProps) {
  // Wallet authentication state (public address only — zero passwords)
  const [walletInput, setWalletInput] = useState("");
  const [verifiedAddress, setVerifiedAddress] = useState<string | null>(null);
  const [proLive, setProLive] = useState<ProLiveIndexPayload | null>(null);
  const [lockedPayload, setLockedPayload] = useState<ProLockedPayload | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [sheetModalOpen, setSheetModalOpen] = useState(false);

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

  const isProUnlocked = proLive !== null;

  // Market telemetry source: live Pro when unlocked, delayed public otherwise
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
        setProLive(null);
        setVerifiedAddress(null);
        setLockedPayload(body as ProLockedPayload);
        return;
      }

      if (!response.ok) {
        setAuthError(body?.error ?? `Verification failed (${response.status})`);
        return;
      }

      const data = body as ProVerifySuccessPayload;
      setVerifiedAddress(data.subscription.xbt_address);
      setLockedPayload(null);
      if (data.live) {
        setProLive(data.live);
        applyLiveDefaults(data.live);
      } else {
        setAuthError("Wallet verified, awaiting the first live xbt_blake2b snapshot.");
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Unable to reach Pro verification API.");
    } finally {
      setVerifying(false);
    }
  }

  async function handleRefreshLive() {
    if (!verifiedAddress) return;
    setRefreshing(true);
    setAuthError(null);
    try {
      const response = await fetch(
        `/api/v1/pro/index?xbt_address=${encodeURIComponent(verifiedAddress)}`,
        { cache: "no-store" }
      );
      const body = await response.json();
      if (response.status === 403) {
        setProLive(null);
        setVerifiedAddress(null);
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
    setProLive(null);
    setVerifiedAddress(null);
    setLockedPayload(null);
    setAuthError(null);
    setRawAskSatsThDay(Math.round(initialDelayed.rent_p50_median));
    setDeliveryEfficiencyPct(85.0);
  }

  const profitPositive = outputs.netDailyProfitUsd >= 0;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Charcoal Hero / Top Nav Contrast Strip with 3px Baton Orange bottom border */}
      <header className="border-b-[3px] border-baton bg-charcoal text-white">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <Link href="/" className="focus:outline-none">
                  <ArcLogo variant="dark" />
                </Link>
                <span className="h-4 w-px bg-charcoal-border" aria-hidden="true" />
                <Link
                  href="/"
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[#9BA1AA] transition-colors hover:text-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Public Index</span>
                </Link>
                <span className="text-charcoal-border" aria-hidden="true">
                  /
                </span>
                <span className="font-mono text-[11px] font-semibold tracking-[0.1em] text-baton uppercase">
                  xbt_blake2b · Arbitrage Terminal
                </span>
              </div>

              <h1 className="mt-4 text-2xl font-bold tracking-[-0.03em] text-white sm:text-[32px] sm:leading-[1.15]">
                Hash Arbitrage Calculator
              </h1>
              <p className="mt-1.5 text-sm text-[#D1D5DB]">
                {isProUnlocked
                  ? "Live real-time P10–P90 feed unlocked via verified XBT sat pass"
                  : "Pre-filled with 30-min delayed public P50 · Verify a Pro XBT wallet for real-time P10–P90"}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                id="open-importdata-modal-btn"
                type="button"
                onClick={() => setSheetModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-charcoal-border bg-charcoal-surface px-3.5 py-2 font-mono text-xs font-medium text-white transition-colors hover:border-baton hover:text-baton"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-baton" aria-hidden="true" />
                <span>Free Sheet =IMPORTDATA</span>
              </button>

              <span className="font-mono text-xs text-[#9BA1AA] tabular-nums">
                Feed: {formatUtcTimestamp(activeSnapshotTs)}
              </span>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        {isPreview && !isProUnlocked && (
          <div
            role="status"
            className="mb-6 rounded-lg border border-status-maturing/30 bg-status-maturing/10 px-4 py-3 text-xs font-medium text-status-maturing"
          >
            Using preview delayed P50 defaults until Supabase public credentials are configured.
          </div>
        )}

        {/* Wallet Login Bar (Public XBT Address Only — No Passwords) */}
        <section aria-label="Pro XBT Wallet Verification" className="panel p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3">
              {isProUnlocked ? (
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-status-healthy" aria-hidden="true" />
              ) : (
                <Lock className="mt-0.5 h-5 w-5 shrink-0 text-baton" aria-hidden="true" />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">
                    {isProUnlocked ? "Pro Live Feed Unlocked" : "Public XBT Wallet Address Login"}
                  </h2>
                  <span
                    className={`rounded-lg border px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.06em] uppercase ${
                      isProUnlocked
                        ? "border-status-healthy/30 bg-status-healthy/10 text-status-healthy"
                        : "border-hairline bg-surface text-muted"
                    }`}
                  >
                    {isProUnlocked ? `${proLive.subscription.tier} · LIVE` : "DELAYED PUBLIC TIER"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted">
                  {isProUnlocked
                    ? `Verified ${proLive.subscription.xbt_address} · Pass valid through ${formatUtcTimestamp(proLive.subscription.expires_at)}`
                    : "No passwords or custodial accounts. Enter your public XBT wallet address with an active sat pass."}
                </p>
              </div>
            </div>

            {isProUnlocked ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  id="refresh-pro-live-btn"
                  type="button"
                  disabled={refreshing}
                  onClick={handleRefreshLive}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface-elevated px-3.5 py-2 font-mono text-xs font-medium text-ink transition-colors hover:border-baton hover:text-baton disabled:opacity-50"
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
                  className="rounded-lg border border-hairline bg-surface px-3.5 py-2 font-mono text-xs font-medium text-muted transition-colors hover:border-hairline-strong hover:text-ink"
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <form
                onSubmit={handleVerifyWallet}
                className="flex w-full flex-col gap-2 sm:flex-row lg:w-auto lg:min-w-[420px]"
              >
                <label htmlFor="xbt-wallet-input" className="sr-only">
                  Public XBT Wallet Address
                </label>
                <input
                  id="xbt-wallet-input"
                  type="text"
                  value={walletInput}
                  onChange={(e) => setWalletInput(e.target.value)}
                  placeholder="Enter public XBT address (e.g. bc1q...)"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full flex-1 rounded-lg border border-hairline bg-surface-elevated px-3 py-2 font-mono text-xs text-ink placeholder:text-muted focus:border-baton focus:ring-2 focus:ring-baton/20 focus:outline-none"
                />
                <button
                  id="verify-pro-wallet-btn"
                  type="submit"
                  disabled={verifying}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-baton px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-baton-hover focus:ring-2 focus:ring-baton/30 focus:outline-none disabled:opacity-50"
                >
                  <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{verifying ? "Verifying..." : "Unlock Pro"}</span>
                </button>
              </form>
            )}
          </div>

          {authError && (
            <p
              id="pro-auth-error"
              role="alert"
              className="mt-3 rounded-lg border border-status-critical/30 bg-status-critical/10 px-3 py-2 text-xs font-medium text-status-critical"
            >
              {authError}
            </p>
          )}

          {/* Graceful Pro-Locked Banner (403 response) */}
          {lockedPayload && (
            <div
              id="pro-locked-banner"
              role="status"
              className="mt-4 rounded-xl border border-hairline bg-surface p-4"
            >
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs font-semibold text-status-maturing">{lockedPayload.error}</p>
                <span className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
                  {lockedPayload.code}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(lockedPayload.pass_options ?? PRO_PASS_OPTIONS).map((pass) => (
                  <div
                    key={pass.id}
                    className="flex flex-col justify-between rounded-lg border border-hairline bg-surface-elevated p-3.5"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">{pass.label}</span>
                      <span className="font-mono text-sm font-semibold text-baton tabular-nums">
                        {pass.price_sats.toLocaleString("en-US")} sats
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                      {pass.summary}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Unlocked Live Pro Percentile Matrix */}
        {isProUnlocked && (
          <section
            aria-label="Live Pro Percentile Distribution"
            className="panel mt-6 p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-ink">
                  Live XBT (Blake2b) Order-Book Percentiles
                </h2>
                <p className="text-xs text-muted">
                  Click any benchmark pill to load its live rate directly into the calculator below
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
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={item.val === null}
                  onClick={() => {
                    if (item.val !== null) {
                      setRawAskSatsThDay(Math.round(item.val));
                    }
                  }}
                  className="panel-subtle flex flex-col items-start p-3 text-left transition-colors hover:border-baton hover:bg-surface-elevated disabled:opacity-40"
                >
                  <span className="font-mono text-[10px] font-medium tracking-[0.06em] text-muted uppercase">
                    {item.label}
                  </span>
                  <span className="mt-1 font-mono text-sm font-semibold text-ink tabular-nums">
                    {formatSats(item.val, 0)}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Main Arbitrage Calculator Grid */}
        <main className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Configurable Inputs */}
          <section
            aria-label="Calculator Parameters"
            className="panel flex flex-col justify-between p-5 sm:p-6 lg:col-span-5"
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
                      className="text-xs font-semibold text-ink"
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
                    className="mt-1.5 w-full rounded-lg border border-hairline bg-surface-elevated px-3 py-2 font-mono text-sm font-medium text-ink tabular-nums transition-colors focus:border-baton focus:ring-2 focus:ring-baton/20 focus:outline-none"
                  />
                </div>

                {/* Raw Rental Ask (sats/TH/day) */}
                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="input-raw-ask"
                      className="text-xs font-semibold text-ink"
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
                    className="mt-1.5 w-full rounded-lg border border-hairline bg-surface-elevated px-3 py-2 font-mono text-sm font-medium text-ink tabular-nums transition-colors focus:border-baton focus:ring-2 focus:ring-baton/20 focus:outline-none"
                  />
                </div>

                {/* Marketplace Fee (%) & Indifference Buffer (±%) */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="input-marketplace-fee"
                      className="text-xs font-semibold text-ink"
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
                      onChange={(e) => setMarketplaceFeePct(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-1.5 w-full rounded-lg border border-hairline bg-surface-elevated px-3 py-2 font-mono text-sm font-medium text-ink tabular-nums transition-colors focus:border-baton focus:ring-2 focus:ring-baton/20 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="input-indifference-buffer"
                      className="text-xs font-semibold text-ink"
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
                      className="mt-1.5 w-full rounded-lg border border-hairline bg-surface-elevated px-3 py-2 font-mono text-sm font-medium text-ink tabular-nums transition-colors focus:border-baton focus:ring-2 focus:ring-baton/20 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Delivered Efficiency (75%–90%) */}
                <div className="rounded-lg border border-hairline bg-canvas p-3.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="input-delivery-eff"
                      className="text-xs font-semibold text-ink"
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
                  <div className="mt-1.5 flex justify-between font-mono text-[10px] text-muted">
                    <span>75% (Stressed Stratum)</span>
                    <span>85% (Baseline)</span>
                    <span>90% (Optimized)</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Reference Network & Marketplace Telemetry Footer */}
            <div className="mt-6 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-hairline pt-4 font-mono text-[11px] text-muted tabular-nums">
              <div>
                BTC/USD: <span className="font-medium text-ink">{formatUsd(activeBtcUsd, 0)}</span>
              </div>
              <div>
                XBT/USD: <span className="font-medium text-ink">{formatUsd(activeXbtUsd, 2)}</span>
              </div>
              <div>
                Spot XBT/BTC: <span className="font-medium text-ink">{activeSpotRatio.toFixed(8)}</span>
              </div>
              <div>
                Net Hash:{" "}
                <span className="font-medium text-ink">{(activeNetHashThs / 1000).toFixed(2)} PH/s</span>
              </div>
              <div>
                Marketplaces:{" "}
                <span className="font-medium text-ink">
                  {proLive ? proLive.provider_count : (initialDelayed.provider_count ?? "—")}
                </span>
              </div>
              <div>
                Rig Owners:{" "}
                <span className="font-medium text-ink">
                  {(() => {
                    const owners = proLive
                      ? proLive.unique_owners_count
                      : initialDelayed.unique_owners_count;
                    return owners !== null ? owners.toLocaleString("en-US") : "—";
                  })()}
                </span>
              </div>
              <div>
                Listed:{" "}
                <span className="font-medium text-ink">
                  {formatHashrateTh(proLive ? proLive.total_listed_th : initialDelayed.total_listed_th)}
                </span>
              </div>
              <div>
                Available:{" "}
                <span className="font-medium text-ink">
                  {formatHashrateTh(proLive ? proLive.available_th : initialDelayed.available_th)}
                </span>
              </div>
              <div>
                Active Rigs:{" "}
                <span className="font-medium text-ink">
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
            className="panel flex flex-col justify-between p-5 sm:p-6 lg:col-span-7"
          >
            <div>
              {/* Regime Signal Banner */}
              <div className="flex flex-col gap-3 border-b border-hairline pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <span className="font-mono text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
                    Execution Regime Signal
                  </span>
                  <p className="mt-1 text-xs text-muted">{regimeMeta.headline}</p>
                </div>
                <span
                  id="calculator-regime-badge"
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold tracking-[0.06em] uppercase ${regimeMeta.className}`}
                >
                  <span className={`h-2 w-2 rounded-full ${regimeMeta.dotClass}`} aria-hidden="true" />
                  {regimeMeta.label}
                </span>
              </div>

              {/* Primary Output Metrics */}
              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-hairline bg-surface-elevated p-4 shadow-subtle">
                  <div className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
                    Effective Rate (All-In)
                  </div>
                  <div className="mt-2 font-mono text-xl font-semibold text-baton tabular-nums">
                    {formatSats(outputs.effectiveRateSatsThDay, 0)} / TH/d
                  </div>
                  <div className="mt-1 font-mono text-xs text-muted tabular-nums">
                    {formatBtc(outputs.effectiveRateBtcThDay, 8)} / TH/d
                  </div>
                </div>

                <div className="rounded-xl border border-hairline bg-surface-elevated p-4 shadow-subtle">
                  <div className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
                    Required Hashrate (Posted)
                  </div>
                  <div className="mt-2 font-mono text-xl font-semibold text-ink tabular-nums">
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

                <div className="rounded-xl border border-hairline bg-surface-elevated p-4 shadow-subtle">
                  <div className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
                    Break-Even XBT / BTC &amp; USD
                  </div>
                  <div className="mt-2 font-mono text-xl font-semibold text-ink tabular-nums">
                    {outputs.breakevenXbtBtc.toFixed(8)} BTC
                  </div>
                  <div className="mt-1 font-mono text-xs text-muted tabular-nums">
                    {formatUsd(outputs.breakevenXbtUsd, 2)} / XBT (Spot:{" "}
                    {formatUsd(activeXbtUsd, 2)})
                  </div>
                </div>

                <div className="rounded-xl border border-hairline bg-surface-elevated p-4 shadow-subtle">
                  <div className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
                    Arbitrage Spread %
                  </div>
                  <div
                    className={`mt-2 font-mono text-xl font-semibold tabular-nums ${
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
              <div className="mt-4 rounded-xl border border-hairline bg-surface p-4 sm:p-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
                  <div>
                    <div className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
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
                      {Math.round(Math.abs(outputs.netDailyProfitSats)).toLocaleString("en-US")} sats)
                    </div>
                  </div>
                </div>
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3 font-mono text-[11px] text-muted tabular-nums">
                  <span>
                    Daily Rental Spend:{" "}
                    <span className="font-medium text-ink">
                      {formatUsd(outputs.dailyRentalCostUsd, 2)}
                    </span>
                  </span>
                  <span>
                    Equivalent Spot Cost:{" "}
                    <span className="font-medium text-ink">
                      {formatUsd(outputs.dailySpotCostUsd, 2)}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3.5 text-[11px] text-muted">
              <span className="font-mono">
                Formula: Effective Rate = (Raw Ask × (1 + Fee)) / Efficiency
              </span>
              <button
                type="button"
                onClick={() => setSheetModalOpen(true)}
                className="font-mono font-semibold text-baton transition-colors hover:text-baton-hover hover:underline"
              >
                Export to Google Sheets →
              </button>
            </div>
          </section>
        </main>
      </div>

      <ImportDataModal
        open={sheetModalOpen}
        onClose={() => setSheetModalOpen(false)}
        siteUrl={siteUrl}
        googleSheetUrl={googleSheetUrl}
      />
    </div>
  );
}
