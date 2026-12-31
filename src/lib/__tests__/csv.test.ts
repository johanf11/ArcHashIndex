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
    rent_p50_median: 3007,
    utilization_pct: 48.5,
    network_yield_native: 4000,
    regime_signal: "NEUTRAL",
    ticker_date: "2026-12-27",
    daily_p50_close: 3007,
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
    arb_spread_pct_p50: 20.43,
    arb_spread_pct_eff_p50: -12.31,
    btc_usd: 50279,
    xbt_usd: 174.769804,
    xbt_btc_spot: 0.003476,
    xbt_difficulty: 6034278967.342451,
    xbt_block_reward: 3.125,
    xbt_net_hash_ths: 39163.91,
    th_per_xbt_day: 95.9890030358388,
    rent_usd_th_day_p50: 1.5119,
    breakeven_xbt_btc_p50: 0.00396397,
    breakeven_xbt_usd_p50: 199.3,
    eff_breakeven_xbt_btc_p50: 0.00411111,
    eff_breakeven_xbt_usd_p50: 206.71,
    provider_count: 1,
    total_listed_th: 37295.88,
    available_th: 21878.57,
    unique_owners_count: 299,
    ...overrides,
  };
}

describe("CSV serializer", () => {
  it("exports the exact 22-column A–V left-to-right contract", () => {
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
      "raw_breakeven_xbt_btc_p50",
      "raw_breakeven_xbt_usd_p50",
      "raw_arb_spread_pct_p50",
      "eff_breakeven_xbt_btc_p50",
      "eff_breakeven_xbt_usd_p50",
      "eff_arb_spread_pct_p50",
      "regime_signal",
      "active_rigs_count",
      "provider_count",
      "total_listed_th",
      "available_th",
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

  it("formats stored telemetry into all 22 A–V columns cleanly", () => {
    const row = makeDelayedRow({ snapshot_ts: "2026-12-27T16:30:00.000+00:00" });
    const cells = formatCsvRow(row);
    expect(cells).toHaveLength(22);
    expect(cells[0]).toBe("2026-12-27T16:30:00.000Z"); // A: timestamp_utc
    expect(cells[1]).toBe("50279.00"); // B: btc_usd
    expect(cells[2]).toBe("174.77"); // C: xbt_usd
    expect(cells[3]).toBe("0.00347600"); // D: xbt_btc_spot
    expect(cells[4]).toBe("6034278967.34"); // E: xbt_difficulty
    expect(cells[5]).toBe("3.1250"); // F: xbt_block_reward
    expect(cells[6]).toBe("39163.91"); // G: xbt_net_hash_ths
    expect(cells[7]).toBe("95.9890"); // H: th_per_xbt_day
    expect(cells[8]).toBe("0.00002850"); // I: rent_btc_th_day_p25
    expect(cells[9]).toBe("0.00003007"); // J: rent_btc_th_day_p50
    expect(cells[10]).toBe("1.5119"); // K: rent_usd_th_day_p50
    expect(cells[11]).toBe("0.00288639"); // L: raw_breakeven_xbt_btc_p50
    expect(cells[12]).toBe("145.12"); // M: raw_breakeven_xbt_usd_p50
    expect(cells[13]).toBe("20.43"); // N: raw_arb_spread_pct_p50
    expect(cells[14]).toBe("0.00411111"); // O: eff_breakeven_xbt_btc_p50 from the view
    expect(cells[15]).toBe("206.71"); // P: eff_breakeven_xbt_usd_p50 from the view
    expect(cells[14]).not.toBe("0.00396397"); // does not reuse raw breakeven_xbt_btc_p50
    expect(cells[16]).toBe("-12.31"); // Q: eff_arb_spread_pct_p50
    expect(cells[17]).toBe("NEUTRAL"); // R: regime_signal
    expect(cells[18]).toBe("1008"); // S: active_rigs_count
    expect(cells[19]).toBe("1"); // T: provider_count
    expect(cells[20]).toBe("37295.88"); // U: total_listed_th
    expect(cells[21]).toBe("21878.57"); // V: available_th
  });

  it("computes reconciled difficulty & Raw/Effective fallbacks when optional columns are null", () => {
    const row = makeDelayedRow({
      rent_p25: null,
      daily_p25_close: 2700,
      xbt_btc_spot: null,
      th_per_xbt_day: null,
      rent_usd_th_day_p50: null,
      rent_all_in_eff_p50: null,
      breakeven_xbt_btc_p50: null,
      breakeven_xbt_usd_p50: null,
      eff_breakeven_xbt_btc_p50: null,
      eff_breakeven_xbt_usd_p50: null,
      arb_spread_pct_p50: null,
      arb_spread_pct_eff_p50: null,
      regime_signal: null,
    });
    const cells = formatCsvRow(row);
    expect(cells).toHaveLength(22);
    expect(cells[3]).toBe("0.00347600");
    expect(cells[7]).toBe("95.9890");
    expect(cells[8]).toBe("0.00002700");
    expect(cells[11]).toBe("0.00288639");
    expect(cells[12]).toBe("145.12");
    expect(cells[13]).toBe("20.43");
    expect(cells[14]).toBe("0.00396397");
    expect(cells[15]).toBe("199.30");
    expect(cells[16]).toBe("-12.31");
    expect(cells[17]).toBe("NEUTRAL");
  });

  it("keeps a stored zero and leaves effective breakeven blank when derivation inputs are absent", () => {
    const storedZero = formatCsvRow(
      makeDelayedRow({
        eff_breakeven_xbt_btc_p50: 0,
        eff_breakeven_xbt_usd_p50: 0,
      })
    );
    expect(storedZero[14]).toBe("0.00000000");
    expect(storedZero[15]).toBe("0.00");

    const absent = formatCsvRow(
      makeDelayedRow({
        eff_breakeven_xbt_btc_p50: null,
        eff_breakeven_xbt_usd_p50: null,
        xbt_difficulty: null,
        th_per_xbt_day: null,
        xbt_net_hash_ths: null,
        xbt_block_reward: null,
        rent_p50_median: 0,
        btc_usd: null,
      })
    );
    expect(absent).toHaveLength(22);
    expect(absent[14]).toBe("");
    expect(absent[15]).toBe("");
    expect(absent[21]).toBe("21878.57");
  });
});
