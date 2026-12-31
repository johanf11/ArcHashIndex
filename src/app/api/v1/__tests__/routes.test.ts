import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CSV_HEADERS } from "@/lib/csv";
import { SupabaseConfigError } from "@/lib/supabase";
import type { DailyTickerRow, MonthlyRollupTeaserRow, PublicIndexDelayedRow } from "@/lib/types";

interface RecordedCall {
  table: string;
  filters: Array<{ op: string; col: string; val: unknown }>;
  order?: { col: string; ascending: boolean };
  limit?: number;
}

const mockState = {
  configError: false,
  recordedCalls: [] as RecordedCall[],
  tableData: {} as Record<string, unknown[]>,
};

function createFakeClient() {
  return {
    from(table: string) {
      const call: RecordedCall = { table, filters: [] };
      mockState.recordedCalls.push(call);
      const builder = {
        select() {
          return builder;
        },
        eq(col: string, val: unknown) {
          call.filters.push({ op: "eq", col, val });
          return builder;
        },
        gte(col: string, val: unknown) {
          call.filters.push({ op: "gte", col, val });
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          call.order = { col, ascending: opts?.ascending ?? true };
          return builder;
        },
        limit(n: number) {
          call.limit = n;
          return builder;
        },
        then(onFulfilled: (v: { data: unknown[]; error: null }) => unknown) {
          return Promise.resolve({
            data: mockState.tableData[table] ?? [],
            error: null,
          }).then(onFulfilled);
        },
      };
      return builder;
    },
  };
}

vi.mock("@/lib/supabase", async () => {
  const actual = await vi.importActual<typeof import("@/lib/supabase")>("@/lib/supabase");
  return {
    ...actual,
    isSupabasePublicConfigured: () => !mockState.configError,
    getPublicSupabaseClient: () => {
      if (mockState.configError) {
        throw new actual.SupabaseConfigError("Missing public Supabase config");
      }
      return createFakeClient();
    },
  };
});

import { GET as getArcHashCsv } from "@/app/api/v1/arc-hash-index.csv/route";
import { GET as getCsv } from "@/app/api/v1/xbt-index.csv/route";
import { GET as getLatest } from "@/app/api/v1/index/latest/route";
import { GET as getTicker } from "@/app/api/v1/index/ticker/route";
import { GET as getHistory } from "@/app/api/v1/index/history/route";
import { GET as getPricing } from "@/app/api/v1/pricing/route";

const sampleDelayedRow: PublicIndexDelayedRow = {
  tenant_id: "00000000-0000-0000-0000-000000000001",
  chain_id: "xbt_blake2b",
  snapshot_ts: "2026-12-27T16:30:00Z",
  interval_granularity: "15m",
  native_unit: "sats/TH/day",
  rent_p50_median: 2955,
  utilization_pct: 41.63,
  network_yield_native: 4031,
  regime_signal: "NEUTRAL",
  ticker_date: "2026-12-27",
  daily_p50_close: 2955,
  daily_p25_close: 2874,
  daily_p75_close: 3298,
  daily_dod_delta_pct: -2.4,
  daily_wow_delta_pct: 1.8,
  daily_ref_band_label: "FAIR",
  teaser_period_month: "2026-11-01",
  teaser_p25_median: 2790,
  teaser_p50_median: 3045,
  teaser_p75_median: 3310,
  teaser_avg_utilization_pct: 46.8,
  has_public_teaser: true,
  rent_p25: 2926,
  rent_all_in_eff_p50: 4058.2,
  active_rigs_count: 1008,
  max_bid_ceiling: 4837.2,
  arb_spread_pct_p50: -0.67,
  btc_usd: 49904,
  xbt_usd: 173.73,
  xbt_btc_spot: 0.00348129,
  xbt_difficulty: 25917030819676480000,
  xbt_block_reward: 3.125,
  xbt_net_hash_ths: 38863.69,
  th_per_xbt_day: 86.3638,
  rent_usd_th_day_p50: 1.4747,
  breakeven_xbt_btc_p50: 0.00350481,
  breakeven_xbt_usd_p50: 174.9,
  eff_breakeven_xbt_btc_p50: 0.00481234,
  eff_breakeven_xbt_usd_p50: 240.16,
  provider_count: 1,
  total_listed_th: 37295.88,
  available_th: 21878.57,
  unique_owners_count: 299,
  arb_spread_pct_eff_p50: -12.31,
};

const sampleTickerRow: DailyTickerRow = {
  id: 1,
  tenant_id: "00000000-0000-0000-0000-000000000001",
  chain_id: "xbt_blake2b",
  ticker_date: "2026-12-26",
  native_unit: "sats/TH/day",
  p50_close: 2955,
  p25_close: 2874,
  p75_close: 3298,
  avg_utilization_pct: 41.63,
  avg_delivery_eff_pct: 84.5,
  dod_delta_pct: -2.41,
  wow_delta_pct: 3.18,
  rolling_30d_p25: 2850,
  rolling_30d_p50: 3010,
  rolling_30d_p75: 3240,
  network_yield_native: 4031,
  ref_band_label: "FAIR",
  created_at: "2026-12-27T00:00:00Z",
  updated_at: "2026-12-27T00:00:00Z",
};

const sampleTeaserRow: MonthlyRollupTeaserRow = {
  period_month: "2026-11-01",
  period_type: "monthly",
  native_unit: "sats/TH/day",
  p25_median: 2790,
  p50_median: 3045,
  p75_median: 3310,
  avg_utilization_pct: 46.8,
  avg_delivery_eff_pct: 84.2,
  mom_delta_pct: -3.1,
  is_public_teaser: true,
};

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("Public API v1 routes", () => {
  beforeEach(() => {
    mockState.configError = false;
    mockState.recordedCalls = [];
    mockState.tableData = {
      v_public_index_delayed: [sampleDelayedRow],
      daily_tickers: [sampleTickerRow],
      monthly_rollups: [sampleTeaserRow],
    };
  });

  it("GET /api/v1/arc-hash-index.csv and /api/v1/xbt-index.csv alias return identical CSV with attachment filename", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/arc-hash-index.csv?limit=50&order=asc");
    const res = await getArcHashCsv(req);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="arc-hash-index.csv"');
    expect(res.headers.get("cache-control")).toBe(
      "public, s-maxage=3600, stale-while-revalidate=300"
    );
    const body = await res.text();
    const lines = body.trim().split("\n");
    expect(lines[0]).toBe(CSV_HEADERS.join(","));
    expect(lines[0].split(",")).toEqual([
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
    expect(lines).toHaveLength(2);
    const cells = lines[1].split(",");
    expect(cells).toHaveLength(22);
    expect(cells[14]).toBe("0.00481234");
    expect(cells[15]).toBe("240.16");
    expect(cells[17]).toBe("NEUTRAL");
    expect(cells[21]).toBe("21878.57");

    expect(mockState.recordedCalls[0].table).toBe("v_public_index_delayed");
    expect(mockState.recordedCalls[0].filters).toContainEqual({
      op: "eq",
      col: "chain_id",
      val: "xbt_blake2b",
    });
    expect(mockState.recordedCalls[0].order).toEqual({ col: "snapshot_ts", ascending: true });
    expect(mockState.recordedCalls[0].limit).toBe(50);

    // Legacy alias for existing Google Sheets =IMPORTDATA(...) formulas
    const aliasReq = new NextRequest("http://localhost:3000/api/v1/xbt-index.csv?limit=50&order=asc");
    const aliasRes = await getCsv(aliasReq);
    expect(aliasRes.status).toBe(200);
    expect(aliasRes.headers.get("content-disposition")).toBe('attachment; filename="arc-hash-index.csv"');
    expect(await aliasRes.text()).toBe(body);

    // Default limit=1344 (14 days × 96 15m snapshots) and newest-first desc ordering
    mockState.recordedCalls = [];
    const defaultRes = await getArcHashCsv(new NextRequest("http://localhost:3000/api/v1/arc-hash-index.csv"));
    expect(defaultRes.status).toBe(200);
    expect(mockState.recordedCalls[0].limit).toBe(1344);
    expect(mockState.recordedCalls[0].order).toEqual({ col: "snapshot_ts", ascending: false });

    // Oversized limit requests are capped at 1344
    mockState.recordedCalls = [];
    const cappedRes = await getArcHashCsv(
      new NextRequest("http://localhost:3000/api/v1/arc-hash-index.csv?limit=5000")
    );
    expect(cappedRes.status).toBe(200);
    expect(mockState.recordedCalls[0].limit).toBe(1344);
  });

  it("GET /api/v1/index/latest returns delayed summary and handles 404 when empty", async () => {
    const res = await getLatest();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.chain_id).toBe("xbt_blake2b");
    expect(json.rent_p50_median).toBe(2955);
    expect(json.utilization_pct).toBe(41.63);
    expect(json.network_yield_native).toBe(4031);
    expect(json.max_bid_ceiling).toBe(4837.2);
    expect(json.regime_signal).toBe("NEUTRAL");
    expect(json.provider_count).toBe(1);
    expect(json.total_listed_th).toBe(37295.88);
    expect(json.available_th).toBe(21878.57);
    expect(json.eff_breakeven_xbt_btc_p50).toBe(0.00481234);
    expect(json.eff_breakeven_xbt_usd_p50).toBe(240.16);
    expect(json.rent_all_in_85_eff_p50).toBeCloseTo((2955 * 1.03) / 0.85, 4);

    const { eff_breakeven_xbt_btc_p50: _btc, eff_breakeven_xbt_usd_p50: _usd, ...withoutEff } =
      sampleDelayedRow;
    mockState.tableData.v_public_index_delayed = [withoutEff];
    const missingRes = await getLatest();
    expect(missingRes.status).toBe(200);
    const missingJson = await missingRes.json();
    expect(missingJson.eff_breakeven_xbt_btc_p50).toBeNull();
    expect(missingJson.eff_breakeven_xbt_usd_p50).toBeNull();

    mockState.tableData.v_public_index_delayed = [];
    const emptyRes = await getLatest();
    expect(emptyRes.status).toBe(404);
  });

  it("GET /api/v1/index/ticker returns latest daily_tickers row and handles 404 when empty", async () => {
    const res = await getTicker();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.chain_id).toBe("xbt_blake2b");
    expect(json.p50_close).toBe(2955);
    expect(json.dod_delta_pct).toBe(-2.41);
    expect(json.wow_delta_pct).toBe(3.18);
    expect(json.ref_band_label).toBe("FAIR");

    expect(mockState.recordedCalls[0].table).toBe("daily_tickers");
    expect(mockState.recordedCalls[0].filters).toContainEqual({
      op: "eq",
      col: "chain_id",
      val: "xbt_blake2b",
    });

    mockState.tableData.daily_tickers = [];
    const emptyRes = await getTicker();
    expect(emptyRes.status).toBe(404);
  });

  it("GET /api/v1/index/history enforces valid range (incl. 1d), xbt_blake2b, is_public_teaser = true, and merges v2.0 flow fields", async () => {
    mockState.tableData.survey_snapshots = [
      {
        snapshot_ts: sampleDelayedRow.snapshot_ts,
        newly_rented_th: 245.5,
        implied_vol_usd_24h: 21400,
        turnover_rate_pct: 3.4,
      },
    ];
    for (const range of ["1d", "7d", "30d", "90d", "quarterly", "all"] as const) {
      mockState.recordedCalls = [];
      const req = new NextRequest(`http://localhost:3000/api/v1/index/history?range=${range}`);
      const res = await getHistory(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.range).toBe(range);
      expect(json.points).toHaveLength(1);
      expect(json.points[0].newly_rented_th).toBe(245.5);
      expect(json.points[0].implied_vol_usd_24h).toBe(21400);
      expect(json.points[0].turnover_rate_pct).toBe(3.4);
      expect(json.points[0].eff_breakeven_xbt_btc_p50).toBe(0.00481234);
      expect(json.points[0].eff_breakeven_xbt_usd_p50).toBe(240.16);
      expect(json.monthly_teasers).toHaveLength(1);

      const rollupCall = mockState.recordedCalls.find((c) => c.table === "monthly_rollups");
      expect(rollupCall).toBeDefined();
      expect(rollupCall?.filters).toContainEqual({
        op: "eq",
        col: "chain_id",
        val: "xbt_blake2b",
      });
      expect(rollupCall?.filters).toContainEqual({
        op: "eq",
        col: "is_public_teaser",
        val: true,
      });
      if (range === "quarterly") {
        expect(rollupCall?.filters).toContainEqual({
          op: "eq",
          col: "period_type",
          val: "quarterly",
        });
      }
    }

    const badReq = new NextRequest("http://localhost:3000/api/v1/index/history?range=1y");
    const badRes = await getHistory(badReq);
    expect(badRes.status).toBe(400);
  });

  it("returns 503 when Supabase public env vars are unconfigured", async () => {
    mockState.configError = true;
    expect((await getCsv(new NextRequest("http://localhost:3000/api/v1/xbt-index.csv"))).status).toBe(503);
    expect((await getLatest()).status).toBe(503);
    expect((await getTicker()).status).toBe(503);
    expect((await getHistory(new NextRequest("http://localhost:3000/api/v1/index/history"))).status).toBe(503);
  });

  it("GET /api/v1/pricing returns locked monthly XBT sats pricing with 1h public cache headers", async () => {
    mockState.tableData.survey_snapshots = [
      { xbt_usd: 175, snapshot_ts: "2026-12-27T16:30:00Z" },
    ];
    const res = await getPricing();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(
      "public, s-maxage=3600, stale-while-revalidate=86400"
    );
    const json = await res.json();
    expect(json.active_phase).toBe("founding");
    expect(json.reference_xbt_usd_30d).toBe(175);
    expect(json.tiers).toHaveLength(2);
    expect(json.tiers[0].price_sats).toBe(20_000_000);
    expect(json.tiers[1].price_sats).toBe(51_430_000);
    expect(json.upcoming_phase2_tiers).toHaveLength(3);
  });

  it("never references SUPABASE_SERVICE_ROLE_KEY or Pro/private DB relations in public routes or client components", () => {
    const srcRoot = path.resolve(process.cwd(), "src");
    const serverOnlyProFiles = new Set([
      path.join(srcRoot, "lib", "supabase-admin.ts"),
      path.join(srcRoot, "lib", "pro-queries.ts"),
      path.join(srcRoot, "lib", "pro-payments.ts"),
      path.join(srcRoot, "app", "api", "v1", "pro", "verify", "route.ts"),
      path.join(srcRoot, "app", "api", "v1", "pro", "index", "route.ts"),
      path.join(srcRoot, "app", "api", "v1", "pro", "listings", "route.ts"),
      path.join(srcRoot, "app", "api", "v1", "pro", "claim", "route.ts"),
    ]);
    const files = collectSourceFiles(srcRoot).filter((f) => !serverOnlyProFiles.has(f));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, `service role leaked in ${file}`).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(content, `raw_listings leaked in ${file}`).not.toContain("raw_listings");
      expect(content, `pro_subscriptions leaked in ${file}`).not.toContain("pro_subscriptions");
      // Allow UI prose mentioning v_pro_index_live in CTA banner, reject .from("v_pro_index_live")
      expect(content, `v_pro_index_live queried in ${file}`).not.toMatch(/\.from\(["']v_pro_index_live["']\)/);
    }
  });
});
