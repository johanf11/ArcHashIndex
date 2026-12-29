import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  buildPricingPayload,
  computePricingTiers,
  DEFAULT_REFERENCE_XBT_USD,
  fetchMonthlyPricing,
  fetchTrailing30dAvgXbtUsd,
  getActivePricingPhase,
  roundToNearest5k,
  usdToLockedSats,
} from "@/lib/pricing";

interface FakeQueryCall {
  filters: Array<{ op: string; col: string; val: unknown }>;
}

function createFakeSurveyClient(
  handler: (call: FakeQueryCall) => { data: unknown[] | null; error: { message: string } | null }
): { client: SupabaseClient; calls: FakeQueryCall[] } {
  const calls: FakeQueryCall[] = [];
  const client = {
    from() {
      const call: FakeQueryCall = { filters: [] };
      calls.push(call);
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
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        then(onFulfilled: (v: { data: unknown[] | null; error: { message: string } | null }) => unknown) {
          return Promise.resolve(handler(call)).then(onFulfilled);
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;

  return { client, calls };
}

describe("Monthly locked sats pricing (src/lib/pricing.ts)", () => {
  it("rounds sat amounts cleanly to the nearest 5,000 sats", () => {
    expect(roundToNearest5k(70_511.9)).toBe(70_000);
    expect(roundToNearest5k(181_316.3)).toBe(180_000);
    expect(roundToNearest5k(423_071.5)).toBe(425_000);
    expect(roundToNearest5k(2_499)).toBe(0);
    expect(roundToNearest5k(2_500)).toBe(5_000);
    expect(roundToNearest5k(-100)).toBe(0);
    expect(roundToNearest5k(Number.NaN)).toBe(0);

    // Verify exact anchors at $49,637 BTC/USD
    expect(usdToLockedSats(35, 49_637)).toBe(70_000);
    expect(usdToLockedSats(90, 49_637)).toBe(180_000);
    expect(usdToLockedSats(50, 49_637)).toBe(100_000);
    expect(usdToLockedSats(120, 49_637)).toBe(240_000);
    expect(usdToLockedSats(210, 49_637)).toBe(425_000);
  });

  it("toggles cleanly between Phase 1 ('founding' default) and Phase 2 ('standard')", () => {
    const prev = process.env.NEXT_PUBLIC_PRICING_PHASE;
    try {
      delete process.env.NEXT_PUBLIC_PRICING_PHASE;
      expect(getActivePricingPhase()).toBe("founding");

      process.env.NEXT_PUBLIC_PRICING_PHASE = "standard";
      expect(getActivePricingPhase()).toBe("standard");

      process.env.NEXT_PUBLIC_PRICING_PHASE = "FOUNDING";
      expect(getActivePricingPhase()).toBe("founding");

      const foundingTiers = computePricingTiers("founding", 175);
      expect(foundingTiers.map((t) => [t.id, t.price_sats])).toEqual([
        ["1_month", 20_000_000],
        ["3_months", 51_430_000],
      ]);
      expect(foundingTiers[0].price_xbt).toBeCloseTo(0.2, 5);
      expect(foundingTiers[1].sats_per_month).toBe(17_143_333);

      const standardTiers = computePricingTiers("standard", 175);
      expect(standardTiers.map((t) => [t.id, t.price_sats])).toEqual([
        ["1_month", 28_570_000],
        ["3_months", 68_570_000],
        ["6_months", 120_000_000],
      ]);

      const payload = buildPricingPayload({
        avgXbtUsd30d: 175,
        phase: "founding",
        now: new Date("2026-12-27T15:00:00Z"),
      });
      expect(payload.active_phase).toBe("founding");
      expect(payload.reference_xbt_usd_30d).toBe(175);
      expect(payload.reset_cycle.locked_month).toBe("2026-12");
      expect(payload.reset_cycle.next_reset_iso).toBe("2027-01-01T00:00:00.000Z");
      expect(payload.tiers).toHaveLength(2);
      expect(payload.upcoming_phase2_tiers).toHaveLength(3);
    } finally {
      if (prev === undefined) {
        delete process.env.NEXT_PUBLIC_PRICING_PHASE;
      } else {
        process.env.NEXT_PUBLIC_PRICING_PHASE = prev;
      }
    }
  });

  it("computes 30-day trailing avg xbt_usd from v2.0 rows and marks full 30d window", async () => {
    const now = new Date("2026-12-27T00:00:00Z");
    const { client, calls } = createFakeSurveyClient(() => ({
      data: [
        { xbt_usd: 180, snapshot_ts: "2026-12-27T00:00:00Z" },
        { xbt_usd: 170, snapshot_ts: "2026-11-27T00:00:00Z" },
      ],
      error: null,
    }));

    const result = await fetchTrailing30dAvgXbtUsd(client, now);
    expect(result.avgXbtUsd30d).toBeCloseTo(175, 2);
    expect(result.sampleCount).toBe(2);
    expect(result.usedFallbackAllV2).toBe(false);
    expect(calls[0].filters).toContainEqual({ op: "eq", col: "chain_id", val: "xbt_blake2b" });
    expect(calls[0].filters).toContainEqual({ op: "eq", col: "schema_version", val: "v2.0" });
  });

  it("falls back to all available v2.0 rows when < 30 days of history exist", async () => {
    const now = new Date("2026-12-27T00:00:00Z");

    // Case A: 30d query returns only 3 days of v2.0 history -> averages them and flags usedFallbackAllV2
    const shortHistory = createFakeSurveyClient(() => ({
      data: [
        { xbt_usd: 180, snapshot_ts: "2026-12-27T00:00:00Z" },
        { xbt_usd: 170, snapshot_ts: "2026-12-24T00:00:00Z" },
      ],
      error: null,
    }));
    const payloadA = await fetchMonthlyPricing(shortHistory.client, { phase: "founding", now });
    expect(payloadA.reference_xbt_usd_30d).toBe(175);
    expect(payloadA.reset_cycle.used_fallback_all_v2).toBe(true);
    expect(payloadA.tiers[0].price_sats).toBe(20_000_000);
    expect(payloadA.tiers[1].price_sats).toBe(51_430_000);

    // Case B: 30d query returns empty, fallback without cutoff returns older v2.0 rows
    const empty30d = createFakeSurveyClient((call) => {
      const hasCutoff = call.filters.some((f) => f.op === "gte" && f.col === "snapshot_ts");
      if (hasCutoff) {
        return { data: [], error: null };
      }
      return {
        data: [
          { xbt_usd: 200, snapshot_ts: "2026-10-01T00:00:00Z" },
          { xbt_usd: 200, snapshot_ts: "2026-10-02T00:00:00Z" },
        ],
        error: null,
      };
    });
    const resB = await fetchTrailing30dAvgXbtUsd(empty30d.client, now);
    expect(resB.avgXbtUsd30d).toBe(200);
    expect(resB.usedFallbackAllV2).toBe(true);
    expect(empty30d.calls).toHaveLength(2);

    // Case C: schema_version permission denied on anon gracefully retries without schema_version
    const permDenied = createFakeSurveyClient((call) => {
      const hasSchemaFilter = call.filters.some((f) => f.col === "schema_version");
      if (hasSchemaFilter) {
        return { data: null, error: { message: "permission denied for table survey_snapshots" } };
      }
      return {
        data: [{ xbt_usd: 185, snapshot_ts: "2026-12-26T00:00:00Z" }],
        error: null,
      };
    });
    const resC = await fetchTrailing30dAvgXbtUsd(permDenied.client, now);
    expect(resC.avgXbtUsd30d).toBe(185);
    expect(resC.sampleCount).toBe(1);

    // Case D: zero rows anywhere falls back to DEFAULT_REFERENCE_XBT_USD
    const emptyAll = createFakeSurveyClient(() => ({ data: [], error: null }));
    const resD = await fetchTrailing30dAvgXbtUsd(emptyAll.client, now);
    expect(resD.avgXbtUsd30d).toBe(DEFAULT_REFERENCE_XBT_USD);
    expect(resD.sampleCount).toBe(0);
  });
});
