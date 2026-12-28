import { describe, expect, it } from "vitest";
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
});
