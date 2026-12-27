import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProLiveIndexRow, ProSubscriptionRow } from "@/lib/types";

interface RecordedCall {
  table: string;
  filters: Array<{ op: string; col: string; val: unknown }>;
}

const mockAdminState = {
  configError: false,
  recordedCalls: [] as RecordedCall[],
  subscriptions: [] as ProSubscriptionRow[],
  liveRows: [] as ProLiveIndexRow[],
};

function createFakeAdminClient() {
  return {
    from(table: string) {
      const call: RecordedCall = { table, filters: [] };
      mockAdminState.recordedCalls.push(call);
      const builder = {
        select() {
          return builder;
        },
        eq(col: string, val: unknown) {
          call.filters.push({ op: "eq", col, val });
          return builder;
        },
        in(col: string, val: unknown) {
          call.filters.push({ op: "in", col, val });
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        then(onFulfilled: (v: { data: unknown[]; error: null }) => unknown) {
          const data =
            table === "pro_subscriptions"
              ? mockAdminState.subscriptions
              : table === "v_pro_index_live"
                ? mockAdminState.liveRows
                : [];
          return Promise.resolve({ data, error: null }).then(onFulfilled);
        },
      };
      return builder;
    },
  };
}

vi.mock("@/lib/supabase-admin", async () => {
  const actual = await vi.importActual<typeof import("@/lib/supabase-admin")>(
    "@/lib/supabase-admin"
  );
  return {
    ...actual,
    isSupabaseAdminConfigured: () => !mockAdminState.configError,
    getServiceRoleSupabaseClient: () => {
      if (mockAdminState.configError) {
        throw new actual.SupabaseAdminConfigError("Missing SUPABASE_SERVICE_ROLE_KEY");
      }
      return createFakeAdminClient();
    },
  };
});

import { POST as postProVerify } from "@/app/api/v1/pro/verify/route";
import { GET as getProIndex } from "@/app/api/v1/pro/index/route";

const ACTIVE_SUB: ProSubscriptionRow = {
  id: 1,
  tenant_id: "00000000-0000-0000-0000-000000000001",
  chain_id: "xbt_blake2b",
  xbt_address: "bc1qactiveprowallet1234567890",
  tier: "pro",
  expires_at: "2027-06-01T00:00:00Z",
  payment_txid: "tx_active_001",
  is_active: true,
};

const EXPIRED_SUB: ProSubscriptionRow = {
  ...ACTIVE_SUB,
  id: 2,
  xbt_address: "bc1qexpiredprowallet1234567890",
  expires_at: "2025-01-01T00:00:00Z",
  payment_txid: "tx_expired_001",
  is_active: true,
};

const INACTIVE_SUB: ProSubscriptionRow = {
  ...ACTIVE_SUB,
  id: 3,
  xbt_address: "bc1qinactiveprowallet123456789",
  expires_at: "2027-06-01T00:00:00Z",
  payment_txid: "tx_inactive_001",
  is_active: false,
};

const SAMPLE_LIVE_ROW: ProLiveIndexRow = {
  id: 42,
  tenant_id: "00000000-0000-0000-0000-000000000001",
  chain_id: "xbt_blake2b",
  snapshot_ts: "2026-12-27T17:45:00Z",
  interval_granularity: "15m",
  native_unit: "sats/TH/day",
  rent_p10: 2710,
  rent_p25: 2860,
  rent_p50_median: 2955,
  rent_p75: 3290,
  rent_p90: 3820,
  rent_mean_unweighted: 3210,
  rent_mean_cap_weighted: 4096.13,
  rent_all_in_eff_p50: 4058.2,
  total_listed_th: 37175,
  available_th: 21698,
  rented_th: 15477,
  active_rigs_count: 1015,
  provider_count: 1,
  unique_owners_count: 299,
  utilization_pct: 41.63,
  posted_hash_th: 37175,
  delivered_hash_th: 31598.75,
  avg_delivery_eff_pct: 85.0,
  avg_rpi_score: 97.7,
  stale_reject_pct: 1.4,
  network_yield_native: 4030.96,
  raw_premium_pct_p50: -26.69,
  arb_spread_pct_p50: -0.67,
  arb_spread_pct_eff_p50: -12.31,
  max_bid_ceiling: 4837.15,
  regime_signal: "NEUTRAL",
  ticker_date: "2026-12-27",
  daily_ref_band_label: "FAIR",
  daily_dod_delta_pct: -2.1,
  daily_wow_delta_pct: 1.4,
  btc_usd: 49904,
  xbt_usd: 173.73,
  xbt_btc_spot: 0.00348129,
  xbt_difficulty: 2.591703081967648e19,
  xbt_block_reward: 3.125,
  xbt_net_hash_ths: 38954.44,
  th_per_xbt_day: 86.5654,
  rent_usd_th_day_p50: 1.4747,
  breakeven_xbt_btc_p50: 0.00350481,
  breakeven_xbt_usd_p50: 174.9,
};

const PRO_ONLY_FIELDS = [
  "rent_p10",
  "rent_p25",
  "rent_p50_median",
  "rent_p75",
  "rent_p90",
  "rent_mean_cap_weighted",
  "avg_delivery_eff_pct",
  "arb_spread_pct_p50",
];

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      out.push(...collectFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("Pro Wallet-Gated API routes (/api/v1/pro/*)", () => {
  beforeEach(() => {
    mockAdminState.configError = false;
    mockAdminState.recordedCalls = [];
    mockAdminState.subscriptions = [ACTIVE_SUB];
    mockAdminState.liveRows = [SAMPLE_LIVE_ROW];
  });

  it("GET /api/v1/pro/index returns 200 with full real-time Pro metrics for an active wallet pass", async () => {
    const req = new NextRequest(
      `http://localhost:3000/api/v1/pro/index?xbt_address=${ACTIVE_SUB.xbt_address}`
    );
    const res = await getProIndex(req);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const json = await res.json();
    expect(json.chain_id).toBe("xbt_blake2b");
    expect(json.rent_p10).toBe(2710);
    expect(json.rent_p25).toBe(2860);
    expect(json.rent_p50_median).toBe(2955);
    expect(json.rent_p75).toBe(3290);
    expect(json.rent_p90).toBe(3820);
    expect(json.rent_mean_cap_weighted).toBe(4096.13);
    expect(json.avg_delivery_eff_pct).toBe(85.0);
    expect(json.arb_spread_pct_p50).toBe(-0.67);
    expect(json.regime_signal).toBe("NEUTRAL");
    expect(json.provider_count).toBe(1);
    expect(json.unique_owners_count).toBe(299);
    expect(json.total_listed_th).toBe(37175);
    expect(json.available_th).toBe(21698);
    expect(json.subscription.xbt_address).toBe(ACTIVE_SUB.xbt_address);

    const liveCall = mockAdminState.recordedCalls.find((c) => c.table === "v_pro_index_live");
    expect(liveCall?.filters).toContainEqual({ op: "eq", col: "chain_id", val: "xbt_blake2b" });
  });

  it("GET /api/v1/pro/index also accepts x-xbt-address header", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/pro/index", {
      headers: { "x-xbt-address": ACTIVE_SUB.xbt_address },
    });
    const res = await getProIndex(req);
    expect(res.status).toBe(200);
  });

  it("POST /api/v1/pro/verify returns 200 with subscription + live payload for an active wallet", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/pro/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ xbt_address: ACTIVE_SUB.xbt_address }),
    });
    const res = await postProVerify(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.authorized).toBe(true);
    expect(json.subscription.xbt_address).toBe(ACTIVE_SUB.xbt_address);
    expect(json.live.rent_p25).toBe(2860);
  });

  it("returns 403 with 1/2/3-month pass options and ZERO Pro fields when address is not found", async () => {
    mockAdminState.subscriptions = [];
    const req = new NextRequest("http://localhost:3000/api/v1/pro/index?xbt_address=bc1qunknownwallet999");
    const res = await getProIndex(req);

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.authorized).toBe(false);
    expect(json.code).toBe("PRO_SUBSCRIPTION_REQUIRED");
    expect(json.pass_options).toHaveLength(3);
    expect(json.pass_options.map((p: { duration_days: number }) => p.duration_days)).toEqual([30, 60, 90]);
    for (const field of PRO_ONLY_FIELDS) {
      expect(json).not.toHaveProperty(field);
    }
    // Must never query v_pro_index_live on failed auth
    expect(mockAdminState.recordedCalls.some((c) => c.table === "v_pro_index_live")).toBe(false);
  });

  it("returns 403 PRO_SUBSCRIPTION_EXPIRED for expired or inactive passes without leaking Pro fields", async () => {
    for (const sub of [EXPIRED_SUB, INACTIVE_SUB]) {
      mockAdminState.recordedCalls = [];
      mockAdminState.subscriptions = [sub];
      const req = new NextRequest("http://localhost:3000/api/v1/pro/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ xbt_address: sub.xbt_address }),
      });
      const res = await postProVerify(req);
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.authorized).toBe(false);
      expect(json.code).toBe("PRO_SUBSCRIPTION_EXPIRED");
      expect(json.pass_options).toHaveLength(3);
      for (const field of PRO_ONLY_FIELDS) {
        expect(json).not.toHaveProperty(field);
      }
      expect(mockAdminState.recordedCalls.some((c) => c.table === "v_pro_index_live")).toBe(false);
    }
  });

  it("unlocks Pro live data with a valid PRO_ADMIN_SECRET and rejects invalid admin codes", async () => {
    const prevSecret = process.env.PRO_ADMIN_SECRET;
    process.env.PRO_ADMIN_SECRET = "test-admin-secret-code-1234";
    mockAdminState.subscriptions = [];

    try {
      // Valid admin code submitted via main unlock input (xbt_address)
      const verifyReq = new NextRequest("http://localhost:3000/api/v1/pro/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ xbt_address: "test-admin-secret-code-1234" }),
      });
      const verifyRes = await postProVerify(verifyReq);
      expect(verifyRes.status).toBe(200);
      const verifyJson = await verifyRes.json();
      expect(verifyJson.authorized).toBe(true);
      expect(verifyJson.subscription.tier).toBe("admin");
      expect(verifyJson.live.rent_p25).toBe(2860);

      // Valid admin code submitted via x-admin-code header on GET /api/v1/pro/index
      const indexReq = new NextRequest("http://localhost:3000/api/v1/pro/index", {
        headers: { "x-admin-code": "test-admin-secret-code-1234" },
      });
      const indexRes = await getProIndex(indexReq);
      expect(indexRes.status).toBe(200);
      const indexJson = await indexRes.json();
      expect(indexJson.subscription.tier).toBe("admin");
      expect(indexJson.rent_p50_median).toBe(2955);

      // Wrong explicit admin_code rejected with 403
      const badAdminReq = new NextRequest("http://localhost:3000/api/v1/pro/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ admin_code: "wrong-code" }),
      });
      const badAdminRes = await postProVerify(badAdminReq);
      expect(badAdminRes.status).toBe(403);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.PRO_ADMIN_SECRET;
      } else {
        process.env.PRO_ADMIN_SECRET = prevSecret;
      }
    }
  });

  it("returns 400 on missing/malformed addresses and 503 when admin credentials are unconfigured", async () => {
    const badGet = await getProIndex(new NextRequest("http://localhost:3000/api/v1/pro/index"));
    expect(badGet.status).toBe(400);

    const badPost = await postProVerify(
      new NextRequest("http://localhost:3000/api/v1/pro/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ xbt_address: "short" }),
      })
    );
    expect(badPost.status).toBe(400);

    mockAdminState.configError = true;
    const unconfigured = await getProIndex(
      new NextRequest(`http://localhost:3000/api/v1/pro/index?xbt_address=${ACTIVE_SUB.xbt_address}`)
    );
    expect(unconfigured.status).toBe(503);
  });

  it("never imports supabase-admin or references server secrets in client components or public routes", () => {
    const srcRoot = path.resolve(process.cwd(), "src");
    const allowedAdminFiles = new Set([
      path.join(srcRoot, "lib", "supabase-admin.ts"),
      path.join(srcRoot, "lib", "pro-queries.ts"),
      path.join(srcRoot, "lib", "pro-payments.ts"),
      path.join(srcRoot, "app", "api", "v1", "pro", "verify", "route.ts"),
      path.join(srcRoot, "app", "api", "v1", "pro", "index", "route.ts"),
      path.join(srcRoot, "app", "api", "v1", "pro", "claim", "route.ts"),
    ]);

    for (const file of collectFiles(srcRoot)) {
      const content = fs.readFileSync(file, "utf8");
      const isClientComponent = /^["']use client["']/.test(content.trimStart());
      if (isClientComponent || !allowedAdminFiles.has(file)) {
        expect(content, `SUPABASE_SERVICE_ROLE_KEY leaked in ${file}`).not.toContain(
          "SUPABASE_SERVICE_ROLE_KEY"
        );
        expect(content, `PRO_ADMIN_SECRET leaked in ${file}`).not.toContain("PRO_ADMIN_SECRET");
        expect(content, `supabase-admin imported in ${file}`).not.toContain("supabase-admin");
        expect(content, `pro-queries imported in ${file}`).not.toContain("pro-queries");
      }
    }
  });
});
