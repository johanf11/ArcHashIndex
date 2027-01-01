"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Info,
  RefreshCw,
  Search,
} from "lucide-react";
import { MIN_EFFICIENCY_PCT } from "@/lib/constants";
import { formatHashrateTh, formatPct, formatUtcTimestamp } from "@/lib/format";
import {
  MRR_MARKETPLACE_URL,
  TIDEHASH_MARKETPLACE_URL,
} from "@/lib/mrr-links";
import { ARC_POOL_CONFIG, type ArcPoolConfig } from "@/lib/pool-config";
import { filterScannerListings, type RigFilterMode } from "@/lib/rig-scanner";
import type {
  ProListingDto,
  ProListingsPayload,
  ProListingsStatusFilter,
  ProLockedPayload,
  TideHashLastClearedDto,
} from "@/lib/types";

function RpiHeaderTooltip() {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const tooltipId = useId();

  const isOpen = hoverOpen || pinnedOpen || focusOpen;

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const popoverWidth = Math.min(280, window.innerWidth - 24);
    const preferredLeft = rect.right - popoverWidth;
    const clampedLeft = Math.max(12, Math.min(preferredLeft, window.innerWidth - popoverWidth - 12));
    setCoords({
      top: rect.bottom + 8,
      left: clampedLeft,
    });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();

    function handlePointerDown(event: MouseEvent | TouchEvent) {
      const target = event.target as Node;
      const inButton = buttonRef.current?.contains(target);
      const inPopover = popoverRef.current?.contains(target);
      if (!inButton && !inPopover) {
        setPinnedOpen(false);
        setHoverOpen(false);
        setFocusOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPinnedOpen(false);
        setHoverOpen(false);
        setFocusOpen(false);
      }
    }

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown, { passive: true });
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, updatePosition]);

  return (
    <span
      className="inline-flex shrink-0 items-center"
      onMouseEnter={() => setHoverOpen(true)}
      onMouseLeave={() => setHoverOpen(false)}
    >
      <button
        ref={buttonRef}
        id="rpi-header-info-btn"
        type="button"
        aria-label="Info about Rig Performance Index (RPI)"
        aria-expanded={isOpen}
        aria-controls={tooltipId}
        onClick={() => setPinnedOpen((prev) => !prev)}
        onFocus={() => setFocusOpen(true)}
        onBlur={(event) => {
          if (!popoverRef.current?.contains(event.relatedTarget as Node | null)) {
            setFocusOpen(false);
            setPinnedOpen(false);
          }
        }}
        className={`inline-flex h-4 w-4 items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-baton/30 ${
          isOpen ? "text-baton" : "text-muted hover:text-baton"
        }`}
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {isOpen &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            id={tooltipId}
            role="tooltip"
            style={{ top: coords.top, left: coords.left }}
            onMouseEnter={() => setHoverOpen(true)}
            onMouseLeave={() => setHoverOpen(false)}
            className="fixed z-50 w-[280px] max-w-[calc(100vw-24px)] rounded-xl border border-hairline bg-surface-elevated p-3.5 text-left shadow-[0_6px_20px_rgba(12,13,15,0.08)]"
          >
            <div className="font-sans text-xs font-semibold text-ink normal-case tracking-normal">
              Rig Performance Index (RPI)
            </div>
            <p className="mt-1.5 font-sans text-[12px] leading-relaxed font-normal text-ink normal-case tracking-normal">
              MiningRigRentals&apos; historical reliability and uptime score (
              <span className="font-mono tabular-nums">0–100</span>). Higher is steadier — rigs at{" "}
              <span className="font-mono tabular-nums">90+</span> tend to run closer to advertised
              hashrate with fewer disconnects, while scores below{" "}
              <span className="font-mono tabular-nums">80</span> carry higher downtime risk.
            </p>
            <p className="mt-2 border-t border-hairline pt-2 font-sans text-[11px] leading-snug text-muted normal-case tracking-normal">
              Pair with Delivered Eff % to estimate real-world effective cost.
            </p>
          </div>,
          document.body
        )}
    </span>
  );
}

export function ArcPoolStrip({
  config = ARC_POOL_CONFIG,
  defaultExpanded = false,
}: {
  config?: ArcPoolConfig;
  defaultExpanded?: boolean;
}) {
  const [workerOpen, setWorkerOpen] = useState(defaultExpanded);
  const [copiedField, setCopiedField] = useState<"stratum" | "datum" | "worker" | "password" | null>(
    null
  );
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy(field: "stratum" | "datum" | "worker" | "password", value: string) {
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
    setCopiedField(field);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => setCopiedField(null), 2000);
  }

  const hasExternalGuide = /^https?:\/\//i.test(config.SETUP_GUIDE_URL);

  return (
    <div
      id="arc-pool-setup"
      aria-label="Arc Pool Stratum Quick-Setup"
      className="border-t border-hairline bg-surface-elevated/90 px-4 py-2.5 sm:px-5"
    >
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        {/* Left: Orange dot + prompt + Arc Pool fee badge */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-sans text-xs font-semibold text-ink">
            <span className="h-2 w-2 shrink-0 rounded-full bg-baton" aria-hidden="true" />
            <span>Where to point this hash?</span>
          </span>
          <span className="rounded-md border border-baton/25 bg-baton/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-[0.04em] text-baton">
            {config.POOL_NAME} · {config.POOL_FEE_LABEL}
          </span>
        </div>

        {/* Middle: public Stratum and DATUM pointers + 1-click Copy */}
        <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1">
            <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-[0.04em] text-muted">
              Stratum
            </span>
            <code
              id="arc-pool-stratum-url"
              className="min-w-0 truncate font-mono text-[11px] font-medium text-ink"
            >
              {config.STRATUM_URL}
            </code>
            <button
              id="copy-arc-pool-stratum-btn"
              type="button"
              onClick={() => void handleCopy("stratum", config.STRATUM_URL)}
              className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                copiedField === "stratum"
                  ? "border-status-healthy/30 bg-status-healthy/10 text-status-healthy"
                  : "border-hairline bg-surface-elevated text-ink hover:border-baton hover:text-baton"
              }`}
            >
              {copiedField === "stratum" ? (
                <>
                  <Check className="h-3 w-3" aria-hidden="true" />
                  <span>Copied ✓</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
          <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1">
            <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-[0.04em] text-muted">
              DATUM
            </span>
            <code
              id="arc-pool-datum-url"
              className="min-w-0 truncate font-mono text-[11px] font-medium text-ink"
            >
              {config.DATUM_URL}
            </code>
            <button
              id="copy-arc-pool-datum-btn"
              type="button"
              onClick={() => void handleCopy("datum", config.DATUM_URL)}
              className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                copiedField === "datum"
                  ? "border-status-healthy/30 bg-status-healthy/10 text-status-healthy"
                  : "border-hairline bg-surface-elevated text-ink hover:border-baton hover:text-baton"
              }`}
            >
              {copiedField === "datum" ? (
                <>
                  <Check className="h-3 w-3" aria-hidden="true" />
                  <span>Copied ✓</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right: Subtle Worker Format expand toggle */}
        <div className="flex shrink-0 items-center gap-2">
          {hasExternalGuide && (
            <a
              href={config.SETUP_GUIDE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-mono text-[11px] font-medium text-muted transition-colors hover:text-baton hover:underline"
            >
              <span>Guide</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
          <button
            id="toggle-worker-format-btn"
            type="button"
            aria-expanded={workerOpen}
            onClick={() => setWorkerOpen((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-md border border-hairline bg-canvas px-2.5 py-1 font-mono text-[11px] font-medium text-muted transition-colors hover:border-hairline-strong hover:text-ink"
          >
            <span>Worker Format</span>
            {workerOpen ? (
              <ChevronUp className="h-3 w-3" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Expandable Worker & Password Details */}
      {workerOpen && (
        <div className="mt-2 flex flex-col gap-2 border-t border-hairline/70 pt-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-canvas px-2 py-1 font-mono text-[11px]">
              <span className="text-muted">Worker:</span>
              <code className="font-medium text-ink">{config.WORKER_FORMAT}</code>
              <button
                id="copy-arc-pool-worker-btn"
                type="button"
                onClick={() => void handleCopy("worker", config.WORKER_FORMAT)}
                className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                  copiedField === "worker"
                    ? "border-status-healthy/30 bg-status-healthy/10 text-status-healthy"
                    : "border-hairline bg-surface-elevated text-ink hover:border-baton hover:text-baton"
                }`}
              >
                {copiedField === "worker" ? "Copied ✓" : "Copy"}
              </button>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-canvas px-2 py-1 font-mono text-[11px]">
              <span className="text-muted">Password:</span>
              <code className="font-medium text-ink">{config.POOL_PASSWORD}</code>
              <button
                id="copy-arc-pool-password-btn"
                type="button"
                onClick={() => void handleCopy("password", config.POOL_PASSWORD)}
                className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                  copiedField === "password"
                    ? "border-status-healthy/30 bg-status-healthy/10 text-status-healthy"
                    : "border-hairline bg-surface-elevated text-ink hover:border-baton hover:text-baton"
                }`}
              >
                {copiedField === "password" ? "Copied ✓" : "Copy"}
              </button>
            </div>
          </div>

          <span className="font-sans text-[11px] text-muted">
            Paste into MiningRigRentals or TideHash after clicking{" "}
            <span className="font-mono font-semibold text-baton">Rent →</span>.
          </span>
        </div>
      )}
    </div>
  );
}

export interface ProRigScannerProps {
  maxAskSats: number;
  minEfficiencyPct: number;
  requiredHashrateThs: number;
  breakevenRawAskSats: number;
  targetBidUsdThDay?: number | null;
  verifiedAddress: string | null;
  adminCodeSession: string | null;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  scanNonce: number;
  mrrMarketplaceUrl?: string;
  hasMrrReferral?: boolean;
  onLowerEfficiency?: (effPct: number) => void;
  onSessionLocked?: (locked: ProLockedPayload) => void;
  onTideHashTickerChange?: (ticker: TideHashLastClearedDto | null) => void;
}

function tideHashStateBadgeClass(state: string): string {
  const s = state.toLowerCase();
  if (s === "running") {
    return "border-status-healthy/30 bg-status-healthy/10 text-status-healthy";
  }
  if (s === "queued" || s === "pinned") {
    return "border-status-maturing/30 bg-status-maturing/10 text-status-maturing";
  }
  if (s === "bid_too_low") {
    return "border-status-critical/30 bg-status-critical/10 text-status-critical";
  }
  return "border-baton/30 bg-baton/10 text-baton";
}

export function TideHashRowContextLine({
  listing,
  ticker,
}: {
  listing: ProListingDto;
  ticker?: TideHashLastClearedDto | null;
}) {
  const ctx = listing.tidehash_context;
  const availableThs = ctx?.available_ths ?? ticker?.available_ths ?? null;
  const basePriceUsd = ctx?.base_price_usd_th_day ?? ticker?.base_price_usd_th_day ?? null;
  const state = (ctx?.state ?? listing.status ?? "running").toLowerCase();
  const soldOut =
    ctx?.sold_out ??
    (availableThs !== null ? availableThs <= 0 : ticker?.last_cleared_state === "pinned");

  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-muted tabular-nums">
      <span
        className={`rounded-full border px-1.5 py-0.5 text-[9px] font-semibold lowercase ${tideHashStateBadgeClass(state)}`}
      >
        {state}
      </span>
      {soldOut ? (
        <span>
          Sold out (pinned)
          {basePriceUsd !== null ? ` · Base $${basePriceUsd.toFixed(2)}/TH/d` : ""}
        </span>
      ) : (
        <span>
          {availableThs !== null ? `${availableThs.toFixed(1)} TH avail` : "Live book"}
          {basePriceUsd !== null ? ` · Base $${basePriceUsd.toFixed(2)}/TH/d` : ""}
        </span>
      )}
    </div>
  );
}

export function TideHashRowAction({
  deepLink,
  targetBidUsdThDay,
  copied,
  onCopyBid,
}: {
  deepLink: string;
  targetBidUsdThDay?: number | null;
  copied?: boolean;
  onCopyBid?: (value: string) => void;
}) {
  const href = deepLink && deepLink.includes("ref=") ? deepLink : TIDEHASH_MARKETPLACE_URL;
  const hasBid =
    targetBidUsdThDay !== undefined &&
    targetBidUsdThDay !== null &&
    Number.isFinite(targetBidUsdThDay) &&
    targetBidUsdThDay > 0;
  const bidString = hasBid ? targetBidUsdThDay!.toFixed(2) : null;

  return (
    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
      {bidString && (
        <button
          type="button"
          onClick={() => onCopyBid?.(bidString)}
          title={`Copy target bid $${bidString}/TH/d for TideHash`}
          aria-label={`Copy target bid $${bidString} per TH per day`}
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 font-mono text-[10px] font-medium tabular-nums transition-colors ${
            copied
              ? "border-status-healthy/30 bg-status-healthy/10 text-status-healthy"
              : "border-hairline bg-canvas text-muted hover:border-baton hover:text-baton"
          }`}
        >
          {copied ? (
            <>
              <Check className="h-2.5 w-2.5" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-2.5 w-2.5" aria-hidden="true" />
              <span>Bid ${bidString}</span>
            </>
          )}
        </button>
      )}
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 rounded-full bg-baton px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-baton-hover"
      >
        <span>Rent on TideHash →</span>
      </a>
    </div>
  );
}

function formatRigHours(minHours: number | null, maxHours: number | null): string {
  if (minHours === null && maxHours === null) return "—";
  if (minHours !== null && maxHours !== null) {
    return `${minHours}–${maxHours}h`;
  }
  if (minHours !== null) return `≥${minHours}h`;
  return `≤${maxHours}h`;
}

function formatRigLabel(listing: ProListingDto): string {
  const src = listing.source.toLowerCase();
  if (src === "mrr") {
    return `MRR #${listing.rig_id}`;
  }
  if (src === "tidehash") {
    return listing.rig_id === "tidehash-base-avail"
      ? "TideHash Base"
      : `TideHash #${listing.rig_id.replace(/^order-/, "")}`;
  }
  return `${listing.source.toUpperCase()} #${listing.rig_id}`;
}

export function ProRigScanner({
  maxAskSats,
  minEfficiencyPct,
  requiredHashrateThs,
  breakevenRawAskSats,
  targetBidUsdThDay = null,
  verifiedAddress,
  adminCodeSession,
  expanded,
  onExpandedChange,
  scanNonce,
  mrrMarketplaceUrl = MRR_MARKETPLACE_URL,
  hasMrrReferral = false,
  onLowerEfficiency,
  onSessionLocked,
  onTideHashTickerChange,
}: ProRigScannerProps) {
  const [statusFilter, setStatusFilter] = useState<ProListingsStatusFilter>("available");
  const [filterMode, setFilterMode] = useState<RigFilterMode>("both");
  const [data, setData] = useState<ProListingsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedBidKey, setCopiedBidKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);
  const onSessionLockedRef = useRef(onSessionLocked);
  const onTideHashTickerChangeRef = useRef(onTideHashTickerChange);
  const lastTickerJsonRef = useRef<string | null>(null);

  useEffect(() => {
    onSessionLockedRef.current = onSessionLocked;
  }, [onSessionLocked]);

  useEffect(() => {
    onTideHashTickerChangeRef.current = onTideHashTickerChange;
  }, [onTideHashTickerChange]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  async function handleCopyTargetBid(rowKey: string, value: string) {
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
    setCopiedBidKey(rowKey);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedBidKey(null), 2000);
  }

  const hasCredentials = Boolean(adminCodeSession || verifiedAddress);
  const normalizedMaxAsk =
    Number.isFinite(maxAskSats) && maxAskSats > 0 ? Math.round(maxAskSats) : 0;
  const normalizedMinEff = Number.isFinite(minEfficiencyPct) ? minEfficiencyPct : 85;
  const effLabel = Number.isInteger(normalizedMinEff)
    ? String(normalizedMinEff)
    : normalizedMinEff.toFixed(1);

  const fetchListings = useCallback(
    async (askCap: number, status: ProListingsStatusFilter, forceRefresh = false) => {
      if (!adminCodeSession && !verifiedAddress) return;
      const reqId = ++requestIdRef.current;
      setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams();
        if (askCap > 0) {
          params.set("max_sats", String(askCap));
        }
        params.set("status", status);
        params.set("limit", "100");
        if (forceRefresh) {
          params.set("refresh", "1");
        }

        let url = `/api/v1/pro/listings?${params.toString()}`;
        const headers: Record<string, string> = {};

        if (adminCodeSession) {
          headers["x-admin-code"] = adminCodeSession;
        } else if (verifiedAddress) {
          params.set("xbt_address", verifiedAddress);
          url = `/api/v1/pro/listings?${params.toString()}`;
        }

        const response = await fetch(url, {
          headers,
          cache: "no-store",
        });

        const body = await response.json();
        if (reqId !== requestIdRef.current) return;

        if (response.status === 403) {
          setData(null);
          if (lastTickerJsonRef.current !== "null") {
            lastTickerJsonRef.current = "null";
            onTideHashTickerChangeRef.current?.(null);
          }
          onSessionLockedRef.current?.(body as ProLockedPayload);
          return;
        }

        if (!response.ok) {
          setError(body?.error ?? `Failed to load marketplace listings (${response.status})`);
          return;
        }

        const payload = body as ProListingsPayload;
        setData(payload);
        const nextTicker = payload.tidehash_ticker ?? null;
        const nextTickerJson = JSON.stringify(nextTicker);
        if (nextTickerJson !== lastTickerJsonRef.current) {
          lastTickerJsonRef.current = nextTickerJson;
          onTideHashTickerChangeRef.current?.(nextTicker);
        }
      } catch (err) {
        if (reqId !== requestIdRef.current) return;
        setError(
          err instanceof Error ? err.message : "Unable to reach Pro rig scanner endpoint."
        );
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
        }
      }
    },
    [adminCodeSession, verifiedAddress]
  );

  // Auto-fetch whenever expanded and ask/status/nonce changes (slider eff filters client-side with zero extra fetches)
  useEffect(() => {
    if (!expanded || !hasCredentials) return;
    const timer = window.setTimeout(() => {
      void fetchListings(normalizedMaxAsk, statusFilter, false);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [expanded, hasCredentials, normalizedMaxAsk, statusFilter, scanNonce, fetchListings]);

  const supportedListings = useMemo(
    () => (data?.listings ?? []).filter((item) => item.source.toLowerCase() !== "nicehash"),
    [data]
  );

  const filtered = useMemo(
    () =>
      filterScannerListings({
        listings: supportedListings,
        maxAskSats: normalizedMaxAsk,
        minEfficiencyPct: normalizedMinEff,
        mode: filterMode,
      }),
    [supportedListings, normalizedMaxAsk, normalizedMinEff, filterMode]
  );

  const hasExcludedUnsupported = (data?.listings.length ?? 0) !== supportedListings.length;
  const displayedListings = filtered.listings;
  const matchingRigs =
    filterMode === "price_only" && data && !hasExcludedUnsupported
      ? data.summary.matching_rigs
      : filtered.matchingRigs;
  const matchingAvailTh =
    filterMode === "price_only" && data && !hasExcludedUnsupported
      ? data.summary.matching_available_th
      : filtered.matchingAvailableTh;
  const cheapestSats =
    filterMode === "price_only" && data && !hasExcludedUnsupported
      ? data.summary.cheapest_sats
      : filtered.cheapestSats;

  const sufficientLiquidity =
    matchingRigs > 0 && (requiredHashrateThs <= 0 || matchingAvailTh >= requiredHashrateThs);

  // Step down cleanly to nearest 0.5% below bestAvailableEffPct if within slider bounds
  const suggestedLowerEff =
    filtered.bestAvailableEffPct !== null &&
    filtered.bestAvailableEffPct < normalizedMinEff &&
    filtered.bestAvailableEffPct >= MIN_EFFICIENCY_PCT
      ? Math.max(MIN_EFFICIENCY_PCT, Math.floor(filtered.bestAvailableEffPct * 2) / 2)
      : null;

  function handlePrimaryToggle() {
    if (!expanded) {
      onExpandedChange(true);
    } else {
      void fetchListings(normalizedMaxAsk, statusFilter, true);
    }
  }

  return (
    <section
      id="pro-rig-scanner"
      aria-label="Available Rigs and Order-Book Scanner"
      className="mt-6 overflow-hidden rounded-2xl border border-hairline bg-surface-elevated shadow-subtle"
    >
      {/* Header Bar */}
      <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
              Available Rigs &amp; Order-Book Scanner
            </h2>
            <span className="text-xs text-muted">
              {data?.price_freshness === "live_mrr" ? "Live MRR" : "15m snapshot"}
            </span>
            {data && (
              <>
                <span className="text-hairline-strong" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-[11px] text-muted tabular-nums">
                  {formatUtcTimestamp(data.snapshot_ts)}
                </span>
              </>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
            <span className="font-mono text-[11px] tabular-nums">
              Target ≤ {normalizedMaxAsk.toLocaleString("en-US")} sats
              {filterMode === "both" ? ` · ≥ ${effLabel}% eff` : ""}
            </span>
            <span className="text-hairline-strong" aria-hidden="true">
              ·
            </span>
            <span className="inline-flex items-center gap-2 text-[11px]">
              <a
                href={mrrMarketplaceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 text-muted underline-offset-2 transition-colors hover:text-baton hover:underline"
              >
                <span>MRR BLAKE2b</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
              <span className="text-hairline-strong" aria-hidden="true">
                ·
              </span>
              <a
                href={TIDEHASH_MARKETPLACE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 text-muted underline-offset-2 transition-colors hover:text-baton hover:underline"
              >
                <span>TideHash</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            id="scan-available-rigs-btn"
            type="button"
            disabled={!hasCredentials || loading}
            onClick={handlePrimaryToggle}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-baton px-3.5 py-2 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-baton-hover focus:ring-2 focus:ring-baton/30 focus:outline-none disabled:opacity-50"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{expanded ? "Rescan" : "Scan Rigs"}</span>
          </button>

          <button
            id="toggle-rig-scanner-btn"
            type="button"
            aria-expanded={expanded}
            onClick={() => onExpandedChange(!expanded)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-canvas/60 px-3 py-2 text-xs font-medium whitespace-nowrap text-muted transition-colors hover:border-hairline-strong hover:text-ink"
          >
            <span>{expanded ? "Hide" : "Expand"}</span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Collapsible Body */}
      {expanded && (
        <div className="border-t border-hairline">
          {/* Sub-bar: Streamlined Liquidity Summary + Segmented Controls + Quiet TideHash Strip */}
          <div className="bg-canvas/50">
            <div className="flex flex-col gap-3 px-5 py-3 lg:flex-row lg:items-center lg:justify-between sm:px-6">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs">
                {data ? (
                  matchingRigs === 0 && filterMode === "both" ? (
                    <>
                      <span
                        id="liquidity-coverage-pill"
                        className="inline-flex items-center gap-1.5 font-semibold text-status-maturing"
                      >
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-status-maturing"
                          aria-hidden="true"
                        />
                        <span>No matching rigs</span>
                      </span>
                      <span className="text-hairline-strong" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-muted tabular-nums">
                        ≥ {effLabel}% eff at ≤ {normalizedMaxAsk.toLocaleString("en-US")} sats
                      </span>

                      {suggestedLowerEff !== null && onLowerEfficiency && (
                        <button
                          id="lower-eff-btn"
                          type="button"
                          onClick={() => onLowerEfficiency(suggestedLowerEff)}
                          className="rounded-md border border-baton/35 bg-baton/10 px-2.5 py-0.5 text-[11px] font-medium text-baton transition-colors hover:bg-baton hover:text-white"
                        >
                          Lower Eff to{" "}
                          <span className="font-mono tabular-nums">
                            {suggestedLowerEff.toFixed(1)}%
                          </span>
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <span
                        id="liquidity-coverage-pill"
                        className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5"
                      >
                        <span
                          className={`inline-flex items-center gap-1.5 font-semibold ${
                            sufficientLiquidity ? "text-status-healthy" : "text-status-maturing"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              sufficientLiquidity ? "bg-status-healthy" : "bg-status-maturing"
                            }`}
                            aria-hidden="true"
                          />
                          <span>
                            {sufficientLiquidity ? "Sufficient Liquidity" : "Partial Liquidity"}
                          </span>
                        </span>
                        <span className="text-hairline-strong" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-[11px] tabular-nums">
                          <span className="font-medium text-ink">
                            {formatHashrateTh(matchingAvailTh)}
                          </span>{" "}
                          <span className="text-muted">
                            / {formatHashrateTh(requiredHashrateThs)} needed
                          </span>
                        </span>
                        <span className="text-hairline-strong" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-[11px] text-muted tabular-nums">
                          {matchingRigs.toLocaleString("en-US")}{" "}
                          {matchingRigs === 1 ? "rig" : "rigs"}
                        </span>
                      </span>

                      {cheapestSats !== null && (
                        <>
                          <span className="text-hairline-strong" aria-hidden="true">
                            ·
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                            <span>Floor</span>
                            <span className="font-mono font-semibold text-ink tabular-nums">
                              {Math.round(cheapestSats).toLocaleString("en-US")} sats
                            </span>
                          </span>
                        </>
                      )}
                    </>
                  )
                ) : (
                  <span className="text-xs text-muted">
                    {loading ? (
                      <>
                        Scanning order book{" "}
                        <span className="font-mono tabular-nums">
                          ≤ {normalizedMaxAsk.toLocaleString("en-US")} sats/TH/d
                        </span>
                        ...
                      </>
                    ) : (
                      "Ready to scan latest 15-minute order-book snapshot."
                    )}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
                <div
                  role="group"
                  aria-label="Filter mode toggle"
                  className="inline-flex rounded-lg border border-hairline bg-surface p-0.5"
                >
                  <button
                    id="scanner-mode-both"
                    type="button"
                    onClick={() => setFilterMode("both")}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                      filterMode === "both"
                        ? "bg-surface-elevated text-ink shadow-subtle"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    Match Both
                  </button>
                  <button
                    id="scanner-mode-price-only"
                    type="button"
                    onClick={() => setFilterMode("price_only")}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                      filterMode === "price_only"
                        ? "bg-surface-elevated text-ink shadow-subtle"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    Price Only
                  </button>
                </div>

                <div
                  role="group"
                  aria-label="Listing status filter"
                  className="inline-flex rounded-lg border border-hairline bg-surface p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => setStatusFilter("available")}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                      statusFilter === "available"
                        ? "bg-surface-elevated text-ink shadow-subtle"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    Available
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter("all")}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                      statusFilter === "all"
                        ? "bg-surface-elevated text-ink shadow-subtle"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    All
                  </button>
                </div>

                <button
                  type="button"
                  disabled={loading || !hasCredentials}
                  onClick={() => void fetchListings(normalizedMaxAsk, statusFilter, true)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-surface-elevated px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-ink transition-colors hover:border-baton hover:text-baton disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${loading ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {data?.tidehash_ticker && data.tidehash_ticker.last_cleared_usd_th_day !== null && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-hairline/70 bg-surface/40 px-5 py-2 text-xs sm:px-6">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-semibold text-ink">TideHash</span>
                  <span className="text-[11px] text-muted">Last cleared</span>
                  <span className="font-mono text-[11px] font-semibold text-ink tabular-nums">
                    ${data.tidehash_ticker.last_cleared_usd_th_day.toFixed(2)}/TH/d
                  </span>
                  {data.tidehash_ticker.last_cleared_sats_th_day !== null && (
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      (
                      {Math.round(data.tidehash_ticker.last_cleared_sats_th_day).toLocaleString(
                        "en-US"
                      )}{" "}
                      sats)
                    </span>
                  )}
                  <span className="text-hairline-strong" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono text-[11px] text-muted tabular-nums">
                    {data.tidehash_ticker.last_cleared_state === "pinned"
                      ? `Sold out (pinned)${
                          data.tidehash_ticker.base_price_usd_th_day != null
                            ? ` · Base $${data.tidehash_ticker.base_price_usd_th_day.toFixed(2)}`
                            : ""
                        }`
                      : data.tidehash_ticker.last_cleared_state ?? "running"}
                    {data.tidehash_ticker.available_ths !== null &&
                    data.tidehash_ticker.last_cleared_state !== "pinned"
                      ? ` · ${data.tidehash_ticker.available_ths.toFixed(0)} TH avail`
                      : ""}
                  </span>
                </div>

                <a
                  id="tidehash-last-cleared-pill"
                  href={data.tidehash_ticker.deep_link || TIDEHASH_MARKETPLACE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={
                    data.tidehash_ticker.last_cleared_ts
                      ? `TideHash order book updated ${data.tidehash_ticker.last_cleared_ts}`
                      : `As of snapshot ${data.snapshot_ts} (no explicit trade timestamp reported)`
                  }
                  className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium whitespace-nowrap text-baton underline-offset-2 transition-colors hover:underline"
                >
                  <span>TideHash Order Book</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            )}
          </div>

          {/* Compact "Where to Point Your Hash" Arc Pool Strip */}
          <ArcPoolStrip />

          {error && (
            <div className="px-4 py-3 sm:px-5">
              <p
                role="alert"
                className="rounded-lg border border-status-critical/30 bg-status-critical/10 px-3.5 py-2.5 text-xs font-medium text-status-critical"
              >
                {error}
              </p>
            </div>
          )}

          {/* Responsive Listings Table */}
          {!error && data && displayedListings.length === 0 && !loading && (
            <div className="px-4 py-8 text-center sm:px-5">
              <p className="text-sm font-medium text-ink">
                No {statusFilter === "available" ? "available " : ""}rigs matching{" "}
                <span className="font-mono tabular-nums">
                  ≤ {normalizedMaxAsk.toLocaleString("en-US")} sats/TH/d
                </span>
                {filterMode === "both" && (
                  <>
                    {" "}
                    and{" "}
                    <span className="font-mono tabular-nums">≥ {effLabel}% delivered eff</span>
                  </>
                )}
                .
              </p>
              <p className="mt-1 text-xs text-muted">
                {filterMode === "both" && filtered.priceOnlyCount > 0
                  ? `${filtered.priceOnlyCount} rigs match your ask ceiling at lower delivered efficiency.`
                  : "Raise the Marketplace Ask or click a higher percentile pill (e.g. P50 or P75) to widen the order-book scan."}
              </p>
              {filterMode === "both" && (filtered.priceOnlyCount > 0 || suggestedLowerEff !== null) && (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  {filtered.priceOnlyCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilterMode("price_only")}
                      className="rounded-lg border border-hairline bg-surface-elevated px-3 py-1.5 font-mono text-xs font-semibold text-ink transition-colors hover:border-baton hover:text-baton"
                    >
                      Switch to Price Only ({filtered.priceOnlyCount})
                    </button>
                  )}
                  {suggestedLowerEff !== null && onLowerEfficiency && (
                    <button
                      type="button"
                      onClick={() => onLowerEfficiency(suggestedLowerEff)}
                      className="rounded-lg bg-baton px-3 py-1.5 font-mono text-xs font-semibold text-white transition-colors hover:bg-baton-hover"
                    >
                      Lower Eff to {suggestedLowerEff.toFixed(1)}%
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {data && displayedListings.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left">
                <thead>
                  <tr className="border-y border-hairline bg-surface/50 font-sans text-xs font-medium text-muted">
                    <th className="px-5 py-3 sm:px-6">Rig</th>
                    <th className="px-3 py-3 text-right">Ask (sats/TH/d)</th>
                    <th className="px-3 py-3 text-right">Posted TH/s</th>
                    <th className="px-3 py-3 text-right">Delivered Eff %</th>
                    <th className="px-3 py-3 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        <span>RPI</span>
                        <RpiHeaderTooltip />
                      </span>
                    </th>
                    <th className="px-3 py-3 text-right">Min–Max Hours</th>
                    <th className="px-5 py-3 text-right sm:px-6">Action</th>
                  </tr>
                </thead>
                <tbody className="text-xs">
                  {displayedListings.map((listing) => {
                    const belowBreakeven =
                      breakevenRawAskSats > 0 && listing.ask_sats_th_day <= breakevenRawAskSats;
                    const meetsEffTarget =
                      listing.delivered_eff_pct !== null &&
                      listing.delivered_eff_pct >= normalizedMinEff;
                    const belowEffTarget =
                      listing.delivered_eff_pct !== null &&
                      listing.delivered_eff_pct < normalizedMinEff;
                    return (
                      <tr
                        key={`${listing.source}:${listing.rig_id}`}
                        className="border-b border-hairline/70 transition-colors last:border-b-0 hover:bg-surface/60"
                      >
                        <td className="px-5 py-3 sm:px-6">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-ink">
                              {formatRigLabel(listing)}
                            </span>
                            {listing.source.toLowerCase() === "tidehash" && (
                              <span className="rounded-full border border-baton/30 bg-baton/10 px-2 py-0.5 text-[10px] font-semibold text-baton">
                                TideHash
                              </span>
                            )}
                            {listing.region && (
                              <span className="rounded-full border border-hairline bg-surface px-2 py-0.5 text-[10px] font-medium text-muted">
                                {listing.region}
                              </span>
                            )}
                            {listing.status !== "available" && (
                              <span className="rounded-full border border-status-maturing/30 bg-status-maturing/10 px-2 py-0.5 text-[10px] font-medium text-status-maturing uppercase">
                                {listing.status}
                              </span>
                            )}
                          </div>
                          {listing.source.toLowerCase() === "tidehash" && (
                            <TideHashRowContextLine
                              listing={listing}
                              ticker={data?.tidehash_ticker}
                            />
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-ink tabular-nums">
                          <span className="inline-flex items-center justify-end gap-1.5">
                            {belowBreakeven && (
                              <span
                                title="At or below calculator break-even raw ask"
                                className="h-2 w-2 rounded-full bg-status-healthy"
                                aria-label="Below break-even"
                              />
                            )}
                            <span>
                              {Math.round(listing.ask_sats_th_day).toLocaleString("en-US")}
                            </span>
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-ink tabular-nums">
                          {listing.posted_hash_th.toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          {meetsEffTarget ? (
                            <span className="inline-flex items-center justify-end gap-1 font-semibold text-status-healthy">
                              <Check className="h-3 w-3" aria-hidden="true" />
                              <span>{formatPct(listing.delivered_eff_pct, 1)}</span>
                            </span>
                          ) : belowEffTarget ? (
                            <span className="font-medium text-status-maturing">
                              {formatPct(listing.delivered_eff_pct, 1)}
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-ink tabular-nums">
                          {listing.rpi_score !== null ? listing.rpi_score.toFixed(1) : "—"}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-muted tabular-nums">
                          {formatRigHours(listing.min_hours, listing.max_hours)}
                        </td>
                        <td className="px-5 py-3 text-right sm:px-6">
                          {listing.source.toLowerCase() === "tidehash" ? (
                            <TideHashRowAction
                              deepLink={listing.deep_link}
                              targetBidUsdThDay={targetBidUsdThDay}
                              copied={copiedBidKey === `${listing.source}:${listing.rig_id}`}
                              onCopyBid={(value) =>
                                void handleCopyTargetBid(
                                  `${listing.source}:${listing.rig_id}`,
                                  value
                                )
                              }
                            />
                          ) : (
                            <a
                              href={listing.deep_link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-full bg-baton px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-baton-hover"
                            >
                              <span>Rent →</span>
                            </a>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {data && matchingRigs > displayedListings.length && (
            <div className="border-t border-hairline bg-canvas/50 px-4 py-2.5 text-right font-mono text-[11px] text-muted sm:px-5">
              Showing lowest {displayedListings.length} of{" "}
              {matchingRigs.toLocaleString("en-US")} matching rigs (sorted by ask ascending, posted
              TH/s descending).
            </div>
          )}
        </div>
      )}

      {hasMrrReferral && (
        <div className="border-t border-hairline bg-canvas/40 px-4 py-2 text-[11px] text-muted sm:px-5">
          MRR links include our referral code — no extra cost to you, and it helps keep Arc Hash
          Index independent.
        </div>
      )}
    </section>
  );
}
