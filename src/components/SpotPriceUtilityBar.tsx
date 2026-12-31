"use client";

import { formatHashrateTh, formatSignedPct, formatUsd } from "@/lib/format";
import { DASHBOARD_COPY, type Locale } from "@/lib/i18n";
import type { SpotPriceSummary } from "@/lib/types";

interface SpotPriceUtilityBarProps {
  summary: SpotPriceSummary;
  locale?: Locale;
}

export function SpotPriceUtilityBar({ summary, locale = "en" }: SpotPriceUtilityBarProps) {
  const copy = DASHBOARD_COPY[locale];

  const xbtPrice = formatUsd(summary.xbt_usd, 2);
  const btcPrice = formatUsd(summary.btc_usd, 0);
  const xbtDelta =
    summary.xbt_usd_24h_pct !== null ? formatSignedPct(summary.xbt_usd_24h_pct, 1) : null;
  const btcDelta =
    summary.btc_usd_24h_pct !== null ? formatSignedPct(summary.btc_usd_24h_pct, 1) : null;
  const netHashLabel =
    summary.xbt_net_hash_ths !== null ? formatHashrateTh(summary.xbt_net_hash_ths) : null;

  return (
    <div
      id="spot-price-utility-bar"
      role="region"
      aria-label="Spot reference prices"
      className="border-b border-hairline bg-surface"
    >
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 overflow-x-auto px-4 py-2 text-xs whitespace-nowrap sm:px-6 lg:px-8">
        {/* Left: Quiet operational state + network hashrate */}
        <div className="flex shrink-0 items-center gap-2 text-muted">
          {summary.is_live ? (
            <span className="inline-flex items-center gap-1.5 font-sans text-[11px] font-medium text-status-healthy">
              <span className="h-1.5 w-1.5 rounded-full bg-status-healthy" aria-hidden="true" />
              <span>{copy.spotBarLive}</span>
            </span>
          ) : (
            <span className="font-sans text-[11px] font-medium text-muted">
              {copy.spotBarDelayed} {summary.delay_minutes}m
            </span>
          )}

          {netHashLabel && (
            <>
              <span className="text-hairline-strong" aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-[11px] text-muted tabular-nums">
                {copy.spotBarNet}{" "}
                <span className="font-medium text-ink">{netHashLabel}</span>
              </span>
            </>
          )}
        </div>

        {/* Right: Subtle neutral XBT/USD and BTC/USD reference prices */}
        <div className="flex shrink-0 items-center gap-2.5 text-muted">
          <span
            id="spot-xbt-usd"
            className="inline-flex items-baseline gap-1.5"
            title="Bitcoin XBT (Blake2b) spot reference price from benchmark snapshot"
          >
            <span className="font-sans text-[11px] font-medium text-muted">XBT</span>
            <span className="font-mono text-xs font-semibold text-ink tabular-nums">
              {xbtPrice}
            </span>
            {xbtDelta !== null && (
              <span className="font-mono text-[11px] text-muted tabular-nums">
                ({xbtDelta} 24h)
              </span>
            )}
          </span>

          <span className="text-hairline-strong" aria-hidden="true">
            ·
          </span>

          <span
            id="spot-btc-usd"
            className="inline-flex items-baseline gap-1.5"
            title="Bitcoin (BTC) spot reference price from benchmark snapshot"
          >
            <span className="font-sans text-[11px] font-medium text-muted">BTC</span>
            <span className="font-mono text-xs font-semibold text-ink tabular-nums">
              {btcPrice}
            </span>
            {btcDelta !== null && (
              <span className="font-mono text-[11px] text-muted tabular-nums">
                ({btcDelta} 24h)
              </span>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
