import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProSubscriptionRow } from "@/lib/types";

const mockClaimState = {
  rows: [] as ProSubscriptionRow[],
};

function createClaimFakeAdminClient() {
  return {
    from(table: string) {
      let eqCol = "";
      let eqVal: unknown = null;
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          eqCol = col;
          eqVal = val;
          return builder;
        },
        in: () => builder,
        order: () => builder,
        limit: () => builder,
        insert: (payload: Record<string, unknown>) => {
          const created: ProSubscriptionRow = {
            id: mockClaimState.rows.length + 1,
            tenant_id: "00000000-0000-0000-0000-000000000001",
            chain_id: String(payload.chain_id),
            xbt_address: String(payload.xbt_address),
            tier: String(payload.tier),
            expires_at: String(payload.expires_at),
            payment_txid: String(payload.payment_txid),
            payment_asset: (payload.payment_asset as "XBT" | "BTC") ?? "XBT",
            payment_amount_sats: Number(payload.payment_amount_sats ?? 0),
            is_active: Boolean(payload.is_active),
          };
          mockClaimState.rows.push(created);
          return {
            select: () => ({
              limit: () => Promise.resolve({ data: [created], error: null }),
            }),
          };
        },
        then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => {
          if (table === "pro_subscriptions") {
            const matched =
              eqCol === "payment_txid"
                ? mockClaimState.rows.filter((r) => r.payment_txid === eqVal)
                : eqCol === "xbt_address"
                  ? mockClaimState.rows.filter((r) => r.xbt_address === eqVal)
                  : mockClaimState.rows;
            return Promise.resolve({ data: matched, error: null }).then(resolve);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve);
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
    isSupabaseAdminConfigured: () => true,
    getServiceRoleSupabaseClient: () => createClaimFakeAdminClient(),
  };
});

import { POST as postProClaim } from "@/app/api/v1/pro/claim/route";

describe("POST /api/v1/pro/claim dual-rail XBT & BTC", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockClaimState.rows = [];
    process.env.PRO_PAYMENT_XBT_ADDRESS = "bc1qxbt_treasury_0000000000000000000000";
    process.env.PRO_PAYMENT_BTC_ADDRESS = "bc1qbtc_treasury_0000000000000000000000";
    process.env.XBT_EXPLORER_API_BASE = "https://xbt-explorer.test/api";
    process.env.BTC_EXPLORER_API_BASE = "https://btc-explorer.test/api";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
  });

  it("rejects unsupported payment_asset values with 400", async () => {
    const req = new NextRequest("http://localhost/api/v1/pro/claim", {
      method: "POST",
      body: JSON.stringify({
        xbt_address: "bc1qprowallet1234567890",
        txid: "a".repeat(64),
        payment_asset: "ETH",
      }),
    });
    const res = await postProClaim(req);
    expect(res.status).toBe(400);
  });

  it("verifies and unlocks on-chain BTC payments via BTC explorer and stores payment_asset=BTC", async () => {
    const btcTxid = "b".repeat(64);
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `https://btc-explorer.test/api/tx/${btcTxid}`) {
        return new Response(
          JSON.stringify({
            txid: btcTxid,
            vout: [
              {
                scriptpubkey_address: "bc1qbtc_treasury_0000000000000000000000",
                value: 75_000,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    const req = new NextRequest("http://localhost/api/v1/pro/claim", {
      method: "POST",
      body: JSON.stringify({
        xbt_address: "bc1qprowallet1234567890",
        txid: btcTxid,
        payment_asset: "BTC",
      }),
    });
    const res = await postProClaim(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.authorized).toBe(true);
    expect(json.payment.payment_asset).toBe("BTC");
    expect(json.payment.paid_sats).toBe(75_000);
    expect(json.subscription.payment_asset).toBe("BTC");
    expect(json.subscription.payment_amount_sats).toBe(75_000);
  });

  it("verifies and unlocks on-chain XBT payments when payment_asset is omitted (backwards-compatible)", async () => {
    const xbtTxid = "c".repeat(64);
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `https://xbt-explorer.test/api/tx/${xbtTxid}`) {
        return new Response(
          JSON.stringify({
            txid: xbtTxid,
            vout: [
              {
                scriptpubkey_address: "bc1qxbt_treasury_0000000000000000000000",
                value: 20_000_000,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    const req = new NextRequest("http://localhost/api/v1/pro/claim", {
      method: "POST",
      body: JSON.stringify({
        xbt_address: "bc1qprowallet1234567890",
        txid: xbtTxid,
      }),
    });
    const res = await postProClaim(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.authorized).toBe(true);
    expect(json.payment.payment_asset).toBe("XBT");
    expect(json.subscription.payment_asset).toBe("XBT");
  });

  it("rejects BTC claim with 503 if BTC treasury address reuses XBT treasury address", async () => {
    process.env.PRO_PAYMENT_BTC_ADDRESS = process.env.PRO_PAYMENT_XBT_ADDRESS;
    const req = new NextRequest("http://localhost/api/v1/pro/claim", {
      method: "POST",
      body: JSON.stringify({
        xbt_address: "bc1qprowallet1234567890",
        txid: "d".repeat(64),
        payment_asset: "BTC",
      }),
    });
    const res = await postProClaim(req);
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.error).toContain("cannot match the XBT treasury address");
  });
});
