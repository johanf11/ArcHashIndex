import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolvePassTierForSats } from "@/lib/constants";
import { buildPricingPayload, resolveDynamicPassTierForSats } from "@/lib/pricing";
import {
  extractPaidSatsToAddress,
  fetchTransactionForAsset,
  getConfiguredTreasuryAddressForAsset,
  grantOrExtendProSubscription,
  hasSharedTreasuryAddressConflict,
  normalizeSatPassPaymentAsset,
  normalizeTxid,
  PaymentConflictError,
} from "@/lib/pro-payments";
import type { ProSubscriptionRow } from "@/lib/types";

describe("Pro XBT & BTC payment helpers", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("validates 64-character hex txids and payment assets", () => {
    const valid = "A".repeat(64);
    expect(normalizeTxid(`  ${valid}  `)).toBe("a".repeat(64));
    expect(normalizeTxid("short")).toBeNull();
    expect(normalizeTxid("z".repeat(64))).toBeNull();

    expect(normalizeSatPassPaymentAsset("xbt")).toBe("XBT");
    expect(normalizeSatPassPaymentAsset(" BTC ")).toBe("BTC");
    expect(normalizeSatPassPaymentAsset("ETH")).toBeNull();
  });

  it("maps paid sats to 1-month (30d), 2-month (60d), and 3-month (90d) passes", () => {
    expect(resolvePassTierForSats(49_999)).toBeNull();
    expect(resolvePassTierForSats(50_000)?.duration_days).toBe(30);
    expect(resolvePassTierForSats(89_999)?.duration_days).toBe(30);
    expect(resolvePassTierForSats(90_000)?.duration_days).toBe(60);
    expect(resolvePassTierForSats(125_000)?.duration_days).toBe(90);
    expect(resolvePassTierForSats(200_000)?.duration_days).toBe(90);
  });

  it("resolves dynamic pass tiers separately for XBT sats vs BTC sats", () => {
    const pricing = buildPricingPayload({
      avgXbtUsd30d: 175,
      btcSpotUsd: 50_000,
      phase: "founding",
    });
    const oneMonth = pricing.tiers.find((t) => t.id === "1_month")!;
    const threeMonth = pricing.tiers.find((t) => t.id === "3_months")!;

    expect(oneMonth.btc_price_sats).toBe(70_000);
    expect(threeMonth.btc_price_sats).toBe(180_000);

    expect(resolveDynamicPassTierForSats(69_999, pricing.tiers, "BTC")).toBeNull();
    expect(resolveDynamicPassTierForSats(70_000, pricing.tiers, "BTC")?.duration_days).toBe(30);
    expect(resolveDynamicPassTierForSats(180_000, pricing.tiers, "BTC")?.duration_days).toBe(90);

    expect(resolveDynamicPassTierForSats(oneMonth.price_sats, pricing.tiers, "XBT")?.duration_days).toBe(30);
    expect(resolveDynamicPassTierForSats(threeMonth.price_sats, pricing.tiers, "XBT")?.duration_days).toBe(90);
  });

  it("sums all vout outputs paying the configured treasury address", () => {
    const treasury = "xbt1qtreasuryaddress000000000000000000";
    const paid = extractPaidSatsToAddress(
      {
        txid: "b".repeat(64),
        vout: [
          { scriptpubkey_address: "xbt1qchange0000000000000000000", value: 12_345 },
          { scriptpubkey_address: treasury, value: 50_000 },
          { scriptpubkey_address: treasury, value: 40_000 },
        ],
      },
      treasury
    );
    expect(paid).toBe(90_000);
  });

  it("never reuses the same treasury address across XBT and BTC rails", () => {
    process.env.PRO_PAYMENT_XBT_ADDRESS = "bc1qsharedaddress00000000000000000000000";
    process.env.PRO_PAYMENT_BTC_ADDRESS = "bc1qsharedaddress00000000000000000000000";

    expect(hasSharedTreasuryAddressConflict()).toBe(true);
    expect(getConfiguredTreasuryAddressForAsset("XBT")).toBe(
      "bc1qsharedaddress00000000000000000000000"
    );
    expect(getConfiguredTreasuryAddressForAsset("BTC")).toBeNull();

    process.env.PRO_PAYMENT_BTC_ADDRESS = "bc1qdistinctbtcaddress0000000000000000";
    expect(hasSharedTreasuryAddressConflict()).toBe(false);
    expect(getConfiguredTreasuryAddressForAsset("BTC")).toBe(
      "bc1qdistinctbtcaddress0000000000000000"
    );
  });

  it("routes XBT and BTC transaction lookups to separate explorer APIs", async () => {
    process.env.XBT_EXPLORER_API_BASE = "https://xbt.example.com/api";
    process.env.BTC_EXPLORER_API_BASE = "https://mempool.space/api";

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://mempool.space/api/tx/")) {
        return new Response(
          JSON.stringify({ txid: "c".repeat(64), vout: [{ scriptpubkey_address: "bc1qbtc", value: 70_000 }] }),
          { status: 200 }
        );
      }
      if (url.startsWith("https://xbt.example.com/api/tx/")) {
        return new Response(
          JSON.stringify({ txid: "d".repeat(64), vout: [{ scriptpubkey_address: "bc1qxbt", value: 20_000_000 }] }),
          { status: 200 }
        );
      }
      return new Response(null, { status: 404 });
    });

    const btcTx = await fetchTransactionForAsset("BTC", "c".repeat(64), fetchMock as unknown as typeof fetch);
    const xbtTx = await fetchTransactionForAsset("XBT", "d".repeat(64), fetchMock as unknown as typeof fetch);

    expect(fetchMock).toHaveBeenCalledWith(
      `https://mempool.space/api/tx/${"c".repeat(64)}`,
      expect.any(Object)
    );
    expect(fetchMock).toHaveBeenCalledWith(
      `https://xbt.example.com/api/tx/${"d".repeat(64)}`,
      expect.any(Object)
    );
    expect(extractPaidSatsToAddress(btcTx, "bc1qbtc")).toBe(70_000);
    expect(extractPaidSatsToAddress(xbtTx, "bc1qxbt")).toBe(20_000_000);
  });

  it("persists payment_asset and payment_amount_sats and rejects cross-rail txid replay", async () => {
    const rows: ProSubscriptionRow[] = [];
    const fakeClient = {
      from() {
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
              id: rows.length + 1,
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
            rows.push(created);
            return {
              select: () => ({
                limit: () => Promise.resolve({ data: [created], error: null }),
              }),
            };
          },
          then: (resolve: (v: { data: ProSubscriptionRow[]; error: null }) => unknown) => {
            const matched =
              eqCol === "payment_txid"
                ? rows.filter((r) => r.payment_txid === eqVal)
                : eqCol === "xbt_address"
                  ? rows.filter((r) => r.xbt_address === eqVal)
                  : rows;
            return Promise.resolve({ data: matched, error: null }).then(resolve);
          },
        };
        return builder;
      },
    } as unknown as SupabaseClient;

    const txid = "e".repeat(64);
    const pass = {
      id: "pro_30d" as const,
      label: "1-Month Pass (30 Days)",
      duration_days: 30,
      tier: "pro" as const,
      price_sats: 70_000,
      price_btc: 0.0007,
      summary: "30d",
    };

    const first = await grantOrExtendProSubscription({
      xbtAddress: "bc1qprowallet1234567890",
      paymentTxid: txid,
      paymentAsset: "BTC",
      paidSats: 70_000,
      pass,
      clientArg: fakeClient,
    });
    expect(first.alreadyClaimed).toBe(false);
    expect(first.subscription.payment_asset).toBe("BTC");
    expect(first.subscription.payment_amount_sats).toBe(70_000);

    // Same wallet + same rail is idempotent
    const replaySame = await grantOrExtendProSubscription({
      xbtAddress: "bc1qprowallet1234567890",
      paymentTxid: txid,
      paymentAsset: "BTC",
      paidSats: 70_000,
      pass,
      clientArg: fakeClient,
    });
    expect(replaySame.alreadyClaimed).toBe(true);

    // Cross-rail replay is rejected
    await expect(
      grantOrExtendProSubscription({
        xbtAddress: "bc1qprowallet1234567890",
        paymentTxid: txid,
        paymentAsset: "XBT",
        paidSats: 70_000,
        pass,
        clientArg: fakeClient,
      })
    ).rejects.toThrow(PaymentConflictError);
  });

  it("enforces Sat Pass UI dual-rail safety warning, copy buttons, and Blake2b copy rules", () => {
    const workspace = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/ProCalculatorWorkspace.tsx"),
      "utf8"
    );
    expect(workspace).toContain("XBT (Bitcoin Blake2b)");
    expect(workspace).toContain("BTC (Bitcoin)");
    expect(workspace).toContain("border-l-[3px] border-l-[#FF5700]");
    expect(workspace).toContain("cross-chain-safety-warning");
    expect(workspace).toContain("Copied");
    expect(workspace).toContain("2000");
    expect(workspace).not.toContain("SHA-256");
    expect(workspace).not.toContain("Blake2b-256");
  });
});

