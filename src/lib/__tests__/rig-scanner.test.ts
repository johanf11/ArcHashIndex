import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArcPoolStrip } from "@/components/ProRigScanner";
import { getArcPoolConfig } from "@/lib/pool-config";
import { filterScannerListings } from "@/lib/rig-scanner";
import type { ProListingDto } from "@/lib/types";

const SAMPLE_LISTINGS: ProListingDto[] = [
  {
    source: "mrr",
    rig_id: "1001",
    ask_sats_th_day: 2700,
    posted_hash_th: 25.0,
    delivered_hash_th: 22.5,
    delivered_eff_pct: 90.0,
    rpi_score: 99.1,
    status: "available",
    region: "us-east",
    min_hours: 3,
    max_hours: 168,
    deep_link: "https://www.miningrigrentals.com/rigs/1001",
  },
  {
    source: "mrr",
    rig_id: "1002",
    ask_sats_th_day: 2750,
    posted_hash_th: 40.0,
    delivered_hash_th: 32.8,
    delivered_eff_pct: 82.0,
    rpi_score: 95.0,
    status: "available",
    region: "eu-de",
    min_hours: 6,
    max_hours: 72,
    deep_link: "https://www.miningrigrentals.com/rigs/1002",
  },
  {
    source: "nicehash",
    rig_id: "BLAKE2B_SIA:USA:55",
    ask_sats_th_day: 2780,
    posted_hash_th: 50.0,
    delivered_hash_th: null,
    delivered_eff_pct: null,
    rpi_score: null,
    status: "available",
    region: null,
    min_hours: null,
    max_hours: null,
    deep_link: "https://www.nicehash.com/my/marketplace/BLAKE2B_SIA",
  },
  {
    source: "mrr",
    rig_id: "1003",
    ask_sats_th_day: 2790,
    posted_hash_th: 30.0,
    delivered_hash_th: 26.4,
    delivered_eff_pct: 88.0,
    rpi_score: 97.5,
    status: "rented",
    region: "us-west",
    min_hours: 3,
    max_hours: 48,
    deep_link: "https://www.miningrigrentals.com/rigs/1003",
  },
  {
    source: "mrr",
    rig_id: "1004",
    ask_sats_th_day: 3100,
    posted_hash_th: 60.0,
    delivered_hash_th: 54.0,
    delivered_eff_pct: 90.0,
    rpi_score: 99.5,
    status: "available",
    region: "us-east",
    min_hours: 3,
    max_hours: 168,
    deep_link: "https://www.miningrigrentals.com/rigs/1004",
  },
];

describe("ProRigScanner combo filter (src/lib/rig-scanner.ts)", () => {
  it("filters by both ask <= maxAskSats and delivered_eff_pct >= minEfficiencyPct in 'both' mode", () => {
    const res = filterScannerListings({
      listings: SAMPLE_LISTINGS,
      maxAskSats: 2800,
      minEfficiencyPct: 85,
      mode: "both",
    });

    // Matches #1001 (2700, 90% avail) and #1003 (2790, 88% rented); excludes #1002 (82%), nicehash (null), #1004 (3100)
    expect(res.listings.map((l) => l.rig_id)).toEqual(["1001", "1003"]);
    expect(res.matchingRigs).toBe(2);
    expect(res.matchingAvailableTh).toBe(25.0);
    expect(res.cheapestSats).toBe(2700);
    expect(res.priceOnlyCount).toBe(4);
    expect(res.bestAvailableEffPct).toBe(90.0);
  });

  it("relaxes the efficiency floor while keeping the ask ceiling in 'price_only' mode", () => {
    const res = filterScannerListings({
      listings: SAMPLE_LISTINGS,
      maxAskSats: 2800,
      minEfficiencyPct: 85,
      mode: "price_only",
    });

    expect(res.listings.map((l) => l.rig_id)).toEqual(["1001", "1002", "BLAKE2B_SIA:USA:55", "1003"]);
    expect(res.matchingRigs).toBe(4);
    // Available TH/s: 25 + 40 + 50 = 115 (rented #1003 excluded from available TH)
    expect(res.matchingAvailableTh).toBe(115.0);
    expect(res.cheapestSats).toBe(2700);
  });

  it("reports bestAvailableEffPct and priceOnlyCount when strict combo returns 0 rigs", () => {
    const res = filterScannerListings({
      listings: SAMPLE_LISTINGS.filter((l) => l.rig_id !== "1001"),
      maxAskSats: 2800,
      minEfficiencyPct: 90,
      mode: "both",
    });

    expect(res.listings).toHaveLength(0);
    expect(res.matchingRigs).toBe(0);
    expect(res.matchingAvailableTh).toBe(0);
    expect(res.cheapestSats).toBeNull();
    expect(res.priceOnlyCount).toBe(3);
    expect(res.bestAvailableEffPct).toBe(88.0);
  });

  it("loads Arc Pool config defaults and env overrides cleanly", () => {
    const defaults = getArcPoolConfig({});
    expect(defaults).toEqual({
      POOL_NAME: "Arc Pool",
      POOL_FEE_LABEL: "1% DATUM",
      STRATUM_URL: "stratum+tcp://stratum.arcxbt.com:23334",
      DATUM_URL: "datum.arcxbt.com:23335",
      DATUM_STRATUM_URL: "stratum+tcp://datum.arcxbt.com:23335",
      WORKER_FORMAT: "YourXBTAddress.rig1",
      POOL_PASSWORD: "x",
      SETUP_GUIDE_URL: "#arc-pool-setup",
    });

    const custom = getArcPoolConfig({
      NEXT_PUBLIC_ARC_POOL_STRATUM: "stratum+tcp://us.stratum.arcxbt.com:4444",
      NEXT_PUBLIC_ARC_POOL_DATUM: "datum.example.test:23335",
      NEXT_PUBLIC_ARC_POOL_GUIDE_URL: "https://pool.arcxbt.com/guide",
    });
    expect(custom.STRATUM_URL).toBe("stratum+tcp://us.stratum.arcxbt.com:4444");
    expect(custom.DATUM_URL).toBe("datum.example.test:23335");
    expect(custom.DATUM_STRATUM_URL).toBe("stratum+tcp://datum.example.test:23335");
    expect(custom.SETUP_GUIDE_URL).toBe("https://pool.arcxbt.com/guide");
  });

  it("renders ArcPoolStrip with Stratum URL, copy buttons, and expandable worker format", () => {
    const collapsedHtml = renderToStaticMarkup(React.createElement(ArcPoolStrip));
    expect(collapsedHtml).toContain("Where to point this hash?");
    expect(collapsedHtml).toContain("Arc Pool · 1% DATUM");
    expect(collapsedHtml).toContain("stratum+tcp://stratum.arcxbt.com:23334");
    expect(collapsedHtml).toContain("datum.arcxbt.com:23335");
    expect(collapsedHtml).toContain("copy-arc-pool-stratum-btn");
    expect(collapsedHtml).toContain("copy-arc-pool-datum-btn");
    expect(collapsedHtml).not.toContain("127.0.0.1:23336");
    expect(collapsedHtml).not.toContain("23336");
    expect(collapsedHtml).not.toContain("23337");
    expect(collapsedHtml).not.toContain("pool.arcxbt.com:3333");
    expect(collapsedHtml).toContain("Worker Format");
    expect(collapsedHtml).not.toContain("YourXBTAddress.rig1");

    const expandedHtml = renderToStaticMarkup(
      React.createElement(ArcPoolStrip, { defaultExpanded: true })
    );
    expect(expandedHtml).toContain("YourXBTAddress.rig1");
    expect(expandedHtml).toContain("copy-arc-pool-worker-btn");
    expect(expandedHtml).toContain("copy-arc-pool-password-btn");
    expect(expandedHtml).toContain("Paste into MiningRigRentals or TideHash after clicking");
    expect(expandedHtml).not.toContain("NiceHash");
  });

  it("omits NiceHash from ProRigScanner header options while keeping MRR and TideHash", async () => {
    const { ProRigScanner } = await import("@/components/ProRigScanner");
    const html = renderToStaticMarkup(
      React.createElement(ProRigScanner, {
        maxAskSats: 3500,
        minEfficiencyPct: 85,
        requiredHashrateThs: 117.65,
        breakevenRawAskSats: 3400,
        verifiedAddress: "xbt1qtest",
        adminCodeSession: null,
        expanded: true,
        onExpandedChange: () => {},
        scanNonce: 0,
      })
    );
    expect(html).toContain("MRR BLAKE2b");
    expect(html).toContain("TideHash");
    expect(html).not.toContain("NiceHash");
    expect(html).not.toContain("nicehash.com");
  });
});
