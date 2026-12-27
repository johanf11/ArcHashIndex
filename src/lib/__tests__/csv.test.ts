import { describe, expect, it } from "vitest";
import { CSV_HEADERS, escapeCsvCell, formatCsvRow, serializeIndexToCsv } from "@/lib/csv";
import type { PublicIndexDelayedRow } from "@/lib/types";

function makeDelayedRow(overrides: Partial<PublicIndexDelayedRow> = {}): PublicIndexDelayedRow {
  return {
    tenant_id: "00000000-0000-0000-0000-000000000001",
    chain_id: "xbt_blake2b",
    snapshot_ts: "2026-12-27T16:30:00Z",
    interval_granularity: "15m",
    native_unit: "sats/TH/day",
    rent_p50_median: 3000,
    utilization_pct: 48.5,
    network_yield_native: 4000,
    regime_signal: "RENT_HASH",
    ticker_date: "2026-12-27",
    daily_p50_close: 3000,
    daily_p25_close: 2800,
    daily_p75_close: 3300,
    daily_dod_delta_pct: -2.1,
    daily_wow_delta_pct: 1.5,
    daily_ref_band_label: "FAIR",
    teaser_period_month: null,
    teaser_p25_median: null,
    teaser_p50_median: null,
    teaser_p75_median: null,
    teaser_avg_utilization_pct: null,
    has_public_teaser: false,
    rent_p25: 2850,
    rent_all_in_eff_p50: 3635.2941,
    active_rigs_count: 1008,
    max_bid_ceiling: 4800,
    arb_spread_pct_p50: 18.25,
    btc_usd: 50000,
    xbt_usd: 175,
    xbt_btc_spot: 0.0035,
    xbt_difficulty: 25917030819676480000,
    xbt_block_reward: 3.125,
    xbt_net_hash_ths: 45000,
    th_per_xbt_day: 100,
    rent_usd_th_day_p50: 1.5,
    breakeven_xbt_btc_p50: 0.00363529,
    breakeven_xbt_usd_p50: 181.76,
    provider_count: 1,
    total_listed_th: 37295.88,
    available_th: 21878.57,
    unique_owners_count: 299,
    arb_spread_pct_eff_p50: -12.31,
    ...overrides,
  };
}

describe("CSV serializer", () => {
  it("exports columns A–S unchanged plus T (Effective Spread) and U (21 headers total)", () => {
    expect(CSV_HEADERS).toEqual([
      "timestamp_utc",
      "btc_usd",
      "xbt_usd",
      "xbt_btc_spot",
      "xbt_difficulty",
      "xbt_block_reward",
      "xbt_net_hash_ths",
      "th_per_xbt_day",
      "rent_btc_th_day_p25",
      "rent_btc_th_day_p50",
      "rent_usd_th_day_p50",
      "breakeven_xbt_btc_p50",
      "breakeven_xbt_usd_p50",
      "arb_spread_pct_p50",
      "active_rigs_count",
      "regime_signal",
      "provider_count",
      "total_listed_th",
      "available_th",
      "arb_spread_pct_eff_p50",
      "unique_owners_count",
    ]);
  });

  it("escapes RFC 4180 special characters safely", () => {
    expect(escapeCsvCell("plain")).toBe("plain");
    expect(escapeCsvCell('a,"b"')).toBe('"a,""b"""');
    expect(escapeCsvCell("line1\nline2")).toBe('"line1\nline2"');
  });

  it("serializes a header-only CSV when no rows exist", () => {
    const csv = serializeIndexToCsv([]);
    expect(csv).toBe(`${CSV_HEADERS.join(",")}\n`);
  });

  it("formats stored telemetry and normalizes timestamps cleanly", () => {
    const row = makeDelayedRow({ snapshot_ts: "2026-12-27T16:30:00.000+00:00" });
    const cells = formatCsvRow(row);
    expect(cells).toHaveLength(21);
    expect(cells[0]).toBe("2026-12-27T16:30:00.000Z");
    expect(cells[1]).toBe("50000.00");
    expect(cells[2]).toBe("175.00");
    expect(cells[3]).toBe("0.00350000");
    expect(cells[5]).toBe("3.1250");
    expect(cells[6]).toBe("45000.00");
    expect(cells[7]).toBe("100.0000");
    expect(cells[8]).toBe("0.00002850");
    expect(cells[9]).toBe("0.00003000");
    expect(cells[10]).toBe("1.5000");
    expect(cells[11]).toBe("0.00363529");
    expect(cells[12]).toBe("181.76");
    expect(cells[13]).toBe("18.25");
    expect(cells[14]).toBe("1008");
    expect(cells[15]).toBe("RENT_HASH");
    expect(cells[16]).toBe("1");
    expect(cells[17]).toBe("37295.88");
    expect(cells[18]).toBe("21878.57");
    expect(cells[19]).toBe("-12.31");
    expect(cells[20]).toBe("299");
  });

  it("computes derived fallbacks when optional columns are null", () => {
    const row = makeDelayedRow({
      btc_usd: 50279,
      xbt_usd: 174.769804,
      xbt_difficulty: 6034278967.342451,
      rent_p50_median: 3007,
      rent_p25: null,
      daily_p25_close: 2700,
      xbt_btc_spot: null,
      th_per_xbt_day: null,
      rent_usd_th_day_p50: null,
      rent_all_in_eff_p50: null,
      breakeven_xbt_btc_p50: null,
      breakeven_xbt_usd_p50: null,
      arb_spread_pct_p50: null,
      arb_spread_pct_eff_p50: null,
    });
    const cells = formatCsvRow(row);
    // xbt_btc_spot = 174.769804 / 50279 = 0.00347600
    expect(cells[3]).toBe("0.00347600");
    // th_per_xbt_day = (6034278967.342451 * 2^32) / (86400 * 3.125 * 1e12) = 95.9890
    expect(cells[7]).toBe("95.9890");
    // rent_btc_th_day_p25 falls back to daily_p25_close = 2700 / 1e8
    expect(cells[8]).toBe("0.00002700");
    // effective_rent = 0.00003007 * (1.03 / 0.75) -> breakeven_xbt_btc = 0.00396397
    expect(cells[11]).toBe("0.00396397");
    expect(cells[12]).toBe("199.30");
    // Col N: Raw Spread (0% fee, 100% eff -> Simple Calculator +20.43%)
    expect(cells[13]).toBe("20.43");
    // Col T: Effective Spread (3% fee, 75% eff -> Advanced Calculator -12.31%)
    expect(cells[19]).toBe("-12.31");
  });
});
