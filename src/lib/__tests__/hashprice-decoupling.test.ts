import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchLatestDelayedIndex } from "../queries";

function makeMockDelayedClient(row: Record<string, unknown>): SupabaseClient {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => Promise.resolve({ data: [row], error: null }),
  };
  return {
    from: () => chain,
  } as unknown as SupabaseClient;
}

describe("Hashprice vs. Network Yield decoupling", () => {
  it("returns distinct hashprice and network_yield objects when live market feed is present", async () => {
    const client = makeMockDelayedClient({
      tenant_id: "00000000-0000-0000-0000-000000000001",
      chain_id: "xbt_blake2b",
      snapshot_ts: "2026-12-30T00:00:00Z",
      interval_granularity: "15m",
      native_unit: "sats/TH/day",
      rent_p50_median: 2360,
      utilization_pct: 35.0,
      network_yield_native: 4104,
      regime_signal: "RENT_HASH",
      rent_p25: 2100,
      rent_all_in_eff_p50: 2859.76,
      active_rigs_count: 1014,
      max_bid_ceiling: 4924.8,
      arb_spread_pct_p50: 73.9,
      arb_spread_pct_eff_p50: 26.6,
      btc_usd: 48000,
      xbt_usd: 174,
      xbt_btc_spot: 0.003625,
      xbt_difficulty: 6.0e9,
      xbt_block_reward: 3.125,
      xbt_net_hash_ths: 40000,
      th_per_xbt_day: 95.99,
      rent_usd_th_day_p50: 1.1328,
      breakeven_xbt_btc_p50: 0.0031,
      breakeven_xbt_usd_p50: 148.8,
      provider_count: 1,
      total_listed_th: 47340,
      available_th: 30750,
      unique_owners_count: 299,
      hashprice_sats_th_day: 3925.4,
      hashprice_usd_th_day: 1.8842,
      hashprice_source: "luxor_xbt_index",
      hashprice_source_type: "external_feed",
      hashprice_methodology_tag: "external_index_feed",
      hashprice_status: "live",
      hashprice_is_stale: false,
      hashprice_observed_at: "2026-12-29T23:55:00Z",
    });

    const latest = await fetchLatestDelayedIndex(client);
    expect(latest).not.toBeNull();
    expect(latest!.hashprice.sats_per_th_day).toBe(3925.4);
    expect(latest!.network_yield.sats_per_th_day).toBe(4104);
    expect(latest!.hashprice.sats_per_th_day).not.toBe(latest!.network_yield.sats_per_th_day);
    expect(latest!.hashprice.source).toBe("luxor_xbt_index");
    expect(latest!.hashprice.source_type).toBe("external_feed");
    expect(latest!.hashprice.is_stale).toBe(false);
    expect(latest!.p50_clearing_rate.sats_per_th_day).toBe(2360);
  });

  it("returns explicit fallback_derived and is_stale=true when external hashprice is missing", async () => {
    const client = makeMockDelayedClient({
      tenant_id: "00000000-0000-0000-0000-000000000001",
      chain_id: "xbt_blake2b",
      snapshot_ts: "2026-12-30T00:00:00Z",
      interval_granularity: "15m",
      native_unit: "sats/TH/day",
      rent_p50_median: 2360,
      utilization_pct: 35.0,
      network_yield_native: 4104,
      regime_signal: "RENT_HASH",
      btc_usd: 48000,
    });

    const latest = await fetchLatestDelayedIndex(client);
    expect(latest).not.toBeNull();
    expect(latest!.hashprice.source_type).toBe("fallback_derived");
    expect(latest!.hashprice.status).toBe("fallback");
    expect(latest!.hashprice.is_stale).toBe(true);
  });

  it("ensures KpiScorecard decouples Hashprice from Network Yield and preserves Spread vs. Yield math", () => {
    const kpiSource = fs.readFileSync(
      path.resolve(__dirname, "../../components/KpiScorecard.tsx"),
      "utf8"
    );
    expect(kpiSource).toContain("latest.hashprice");
    expect(kpiSource).toContain("latest.network_yield");
    expect(kpiSource).toContain("latest.p50_clearing_rate");
    expect(kpiSource).toContain("isFallbackOrStale");
    expect(kpiSource).toContain("networkYieldSats - latest.rent_all_in_85_eff_p50");
  });

  it("ensures chart history Hashprice matches latest KPI Hashprice and diverges from Network Yield", async () => {
    const { fetchIndexHistory } = await import("../queries");
    const row = {
      tenant_id: "00000000-0000-0000-0000-000000000001",
      chain_id: "xbt_blake2b",
      snapshot_ts: "2026-12-30T00:00:00Z",
      interval_granularity: "15m",
      native_unit: "sats/TH/day",
      rent_p50_median: 2360,
      utilization_pct: 35.0,
      network_yield_native: 4104,
      regime_signal: "RENT_HASH",
      btc_usd: 48000,
      hashprice_sats_th_day: 4380.47,
      hashprice_usd_th_day: 2.1026,
      hashprice_source: "realized_xbt_live",
      hashprice_source_type: "realized_market",
      hashprice_methodology_tag: "realized_24h_blocks_plus_fees",
      hashprice_status: "live",
      hashprice_is_stale: false,
      hashprice_observed_at: "2026-12-30T00:00:00Z",
    };

    const makeTableClient = (tableRows: Record<string, unknown>[]) => {
      const makeChain = (rows: Record<string, unknown>[]) => {
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: () => chain,
          gte: () => chain,
          order: () => chain,
          limit: () => chain,
          then: (resolve: (val: { data: Record<string, unknown>[]; error: null }) => void) =>
            resolve({ data: rows, error: null }),
        };
        return chain;
      };
      return {
        from: (table: string) =>
          table === "monthly_rollups" ? makeChain([]) : makeChain(tableRows),
      } as unknown as SupabaseClient;
    };

    const client = makeTableClient([row]);
    const [latest, history] = await Promise.all([
      fetchLatestDelayedIndex(client),
      fetchIndexHistory("1d", client),
    ]);

    expect(latest).not.toBeNull();
    expect(history.points.length).toBe(1);
    const chartLatest = history.points[history.points.length - 1];

    expect(chartLatest.hashprice_sats_th_day).toBe(latest!.hashprice.sats_per_th_day);
    expect(chartLatest.hashprice_usd_th_day).toBe(latest!.hashprice.usd_per_th_day);
    expect(chartLatest.hashprice_btc_th_day).toBeCloseTo(4380.47 / 100_000_000, 10);
    expect(chartLatest.hashprice_sats_th_day).not.toBe(chartLatest.network_yield_native);

    const chartSource = fs.readFileSync(
      path.resolve(__dirname, "../../components/HashrateTrendChart.tsx"),
      "utf8"
    );
    expect(chartSource).not.toContain("Hashprice (100% Base)");
    expect(chartSource).toContain("dataKey=\"hashpriceVal\"");
    expect(chartSource).toContain("pt.hashprice_sats_th_day");
    expect(chartSource).toContain("pt.hashprice_btc_th_day");
    expect(chartSource).toContain("UTC");
    expect(chartSource).not.toContain("As of ${formatUtcTimestamp(latestPoint.snapshot_ts)}");
    expect(chartSource).toContain("overflow-x-auto");
    expect(chartSource).toContain("relative z-10");
  });

  it("normalizes delayed public view hashprice status from live to delayed", async () => {
    const client = makeMockDelayedClient({
      tenant_id: "00000000-0000-0000-0000-000000000001",
      chain_id: "xbt_blake2b",
      snapshot_ts: "2026-12-30T10:45:00Z",
      interval_granularity: "15m",
      native_unit: "sats/TH/day",
      rent_p50_median: 2313,
      utilization_pct: 35.0,
      network_yield_native: 3919.18,
      regime_signal: "RENT_HASH",
      btc_usd: 48536,
      hashprice_sats_th_day: 4871.76,
      hashprice_source: "realized_xbt_live",
      hashprice_source_type: "realized_market",
      hashprice_status: "live",
      hashprice_is_stale: false,
      hashprice_observed_at: "2026-12-30T10:45:36Z",
    });

    const latest = await fetchLatestDelayedIndex(client);
    expect(latest).not.toBeNull();
    expect(latest!.hashprice.status).toBe("delayed");
  });

  it("reconciles Spread vs. Yield against modeled all-in cost and enforces opaque bounded tooltips", () => {
    const kpiSource = fs.readFileSync(
      path.resolve(__dirname, "../../components/KpiScorecard.tsx"),
      "utf8"
    );
    expect(kpiSource).toContain("relative z-30");
    expect(kpiSource).toContain("sats (85% eff.)");
    expect(kpiSource).toContain("modeled All-In Cost");
    expect(kpiSource).toContain("hashpriceFreshnessLabel");
    expect(kpiSource).toContain("BTC sats (10⁸/BTC) · Rental spend quoted in BTC to acquire XBT");

    const tooltipSource = fs.readFileSync(
      path.resolve(__dirname, "../../components/KpiInfoTooltip.tsx"),
      "utf8"
    );
    expect(tooltipSource).toContain("w-[280px]");
    expect(tooltipSource).toContain("max-w-[calc(100vw-2rem)]");
    expect(tooltipSource).toContain("whitespace-normal break-words");
    expect(tooltipSource).toContain("bg-[#FFFFFF]");
    expect(tooltipSource).toContain("text-[#14171A]");
    expect(tooltipSource).toContain("border-[#E2DFD7]");
    expect(tooltipSource).not.toContain("dark:bg-[#181B20]");
    expect(tooltipSource).toContain("z-[9999]");
    expect(tooltipSource).toContain("rounded-lg");
  });
});

