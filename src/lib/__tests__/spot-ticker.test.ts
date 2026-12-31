import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildSpotPriceSummary,
  computeSpot24hPct,
  withLiveProSpotPrices,
} from "../spot-ticker";

describe("spot-ticker helpers", () => {
  it("computes positive, negative, flat, and missing 24h percentage changes", () => {
    expect(computeSpot24hPct(165, 150)).toBeCloseTo(10, 6);
    expect(computeSpot24hPct(135, 150)).toBeCloseTo(-10, 6);
    expect(computeSpot24hPct(150, 150)).toBe(0);
    expect(computeSpot24hPct(165, null)).toBeNull();
    expect(computeSpot24hPct(null, 150)).toBeNull();
    expect(computeSpot24hPct(165, 0)).toBeNull();
    expect(computeSpot24hPct(165, -10)).toBeNull();
  });

  it("selects the snapshot closest to 24h ago from intraday history", () => {
    const latestTs = "2026-12-31T16:30:00.000Z";
    const summary = buildSpotPriceSummary(
      {
        xbt_usd: 165.0,
        btc_usd: 50_000,
        xbt_net_hash_ths: 41_480,
        delay_minutes: 30,
        snapshot_ts: latestTs,
      },
      [
        // 24h ago exact match
        { snapshot_ts: "2026-12-30T16:30:00.000Z", xbt_usd: 150.0, btc_usd: 49_000 },
        // 12h ago (should NOT be chosen over the 24h point)
        { snapshot_ts: "2026-12-31T04:30:00.000Z", xbt_usd: 160.0, btc_usd: 49_500 },
        // Latest point itself (must not be compared against itself)
        { snapshot_ts: latestTs, xbt_usd: 165.0, btc_usd: 50_000 },
      ]
    );

    expect(summary.xbt_usd).toBe(165.0);
    expect(summary.btc_usd).toBe(50_000);
    expect(summary.xbt_usd_24h_baseline).toBe(150.0);
    expect(summary.btc_usd_24h_baseline).toBe(49_000);
    expect(summary.xbt_usd_24h_pct).toBeCloseTo(10.0, 4);
    expect(summary.btc_usd_24h_pct).toBeCloseTo((1_000 / 49_000) * 100, 4);
    expect(summary.is_live).toBe(false);
    expect(summary.delay_minutes).toBe(30);
  });

  it("handles missing 24h baseline gracefully when only one snapshot exists", () => {
    const latestTs = "2026-12-31T16:30:00.000Z";
    const summary = buildSpotPriceSummary(
      {
        xbt_usd: 165.17,
        btc_usd: 49_207,
        xbt_net_hash_ths: 41_479,
        delay_minutes: 30,
        snapshot_ts: latestTs,
      },
      [{ snapshot_ts: latestTs, xbt_usd: 165.17, btc_usd: 49_207 }]
    );

    expect(summary.xbt_usd).toBe(165.17);
    expect(summary.btc_usd).toBe(49_207);
    expect(summary.xbt_usd_24h_pct).toBeNull();
    expect(summary.btc_usd_24h_pct).toBeNull();
  });

  it("upgrades to live Pro spot prices while recalculating 24h deltas against the baseline", () => {
    const delayed = buildSpotPriceSummary(
      {
        xbt_usd: 160.0,
        btc_usd: 50_000,
        xbt_net_hash_ths: 41_000,
        delay_minutes: 30,
        snapshot_ts: "2026-12-31T16:30:00.000Z",
      },
      [{ snapshot_ts: "2026-12-30T16:30:00.000Z", xbt_usd: 150.0, btc_usd: 48_000 }]
    );

    const live = withLiveProSpotPrices(delayed, {
      xbt_usd: 180.0,
      btc_usd: 50_400,
      xbt_net_hash_ths: 42_100,
      snapshot_ts: "2026-12-31T17:00:00.000Z",
    });

    expect(live.is_live).toBe(true);
    expect(live.delay_minutes).toBe(0);
    expect(live.xbt_usd).toBe(180.0);
    expect(live.btc_usd).toBe(50_400);
    expect(live.xbt_net_hash_ths).toBe(42_100);
    expect(live.xbt_usd_24h_pct).toBeCloseTo(20.0, 4);
    expect(live.btc_usd_24h_pct).toBeCloseTo(5.0, 4);
  });

  it("enforces DESIGN.md v3.0.0 neutral ink on XBT and BTC price readouts", () => {
    const barSource = fs.readFileSync(
      path.resolve(__dirname, "../../components/SpotPriceUtilityBar.tsx"),
      "utf8"
    );

    expect(barSource).toContain("id=\"spot-price-utility-bar\"");
    expect(barSource).toContain("tabular-nums");
    expect(barSource).not.toContain("animate-pulse");
    expect(barSource).not.toContain("text-status-critical");
    // Ensure semantic green is used strictly for the Pro Live operational indicator, not price deltas
    const priceBlock = barSource.slice(barSource.indexOf("id=\"spot-xbt-usd\""));
    expect(priceBlock).not.toContain("status-healthy");
    expect(priceBlock).not.toContain("status-critical");
    expect(priceBlock).not.toContain("text-green");
    expect(priceBlock).not.toContain("text-red");
  });
});
