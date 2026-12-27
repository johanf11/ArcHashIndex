import { describe, expect, it } from "vitest";
import {
  clampEfficiencyPct,
  classifyArbitrageRegime,
  computeHashArbitrage,
  type ArbitrageInputs,
} from "@/lib/arbitrage";

function baseInputs(overrides: Partial<ArbitrageInputs> = {}): ArbitrageInputs {
  // With reward=3.125, blocksPerDay=144, netHashThs=45000:
  //   xbtYieldPerThDay = 450 / 45000 = 0.01 XBT/TH/day -> thPerXbtDay = 100 TH/XBT/day
  return {
    dailyTargetXbt: 1.0,
    rawAskSatsThDay: 3000,
    marketplaceFeePct: 3.0,
    deliveryEfficiencyPct: 85.0,
    indifferenceBufferPct: 15.0,
    btcUsd: 50_000,
    xbtUsd: 175,
    xbtBtcSpot: 0.0035,
    xbtBlockReward: 3.125,
    xbtNetHashThs: 45_000,
    blocksPerDay: 144,
    ...overrides,
  };
}

describe("Arbitrage math engine", () => {
  it("clamps delivery efficiency strictly to 75%–90%", () => {
    expect(clampEfficiencyPct(60)).toBe(75);
    expect(clampEfficiencyPct(75)).toBe(75);
    expect(clampEfficiencyPct(84.5)).toBe(84.5);
    expect(clampEfficiencyPct(90)).toBe(90);
    expect(clampEfficiencyPct(99)).toBe(90);
    expect(clampEfficiencyPct(Number.NaN)).toBe(85);
  });

  it("classifies RENT_HASH, NEUTRAL, and BUY_SPOT_XBT around ±indifferenceBufferPct", () => {
    expect(classifyArbitrageRegime(15.01, 15)).toBe("RENT_HASH");
    expect(classifyArbitrageRegime(15.0, 15)).toBe("NEUTRAL");
    expect(classifyArbitrageRegime(0, 15)).toBe("NEUTRAL");
    expect(classifyArbitrageRegime(-15.0, 15)).toBe("NEUTRAL");
    expect(classifyArbitrageRegime(-15.01, 15)).toBe("BUY_SPOT_XBT");
  });

  it("computes effective rate, required hashrate, break-even, spread, and net profit accurately", () => {
    const out = computeHashArbitrage(baseInputs());

    // Effective rate = (3000 * 1.03) / 0.85 = 3635.2941176... sats/TH/day
    expect(out.effectiveRateSatsThDay).toBeCloseTo((3000 * 1.03) / 0.85, 6);
    expect(out.effectiveRateBtcThDay).toBeCloseTo(((3000 * 1.03) / 0.85) / 1e8, 12);

    // 1 XBT/day at 0.01 XBT/TH/day & 85% efficiency -> 100 / 0.85 = 117.6470588 TH/s posted
    expect(out.xbtYieldPerThDay).toBeCloseTo(0.01, 10);
    expect(out.thPerXbtDay).toBeCloseTo(100, 10);
    expect(out.requiredHashrateThs).toBeCloseTo(100 / 0.85, 6);

    // Break-even XBT/BTC = effectiveRateBtcThDay * 100 = 0.0036352941...
    expect(out.breakevenXbtBtc).toBeCloseTo(0.0036352941176, 10);
    expect(out.breakevenXbtUsd).toBeCloseTo(0.0036352941176 * 50_000, 4);

    // Spread = (0.0035 - 0.0036352941) / 0.0036352941 * 100 = -3.72168...% -> NEUTRAL
    expect(out.arbSpreadPct).toBeCloseTo(-3.7216828, 4);
    expect(out.regimeSignal).toBe("NEUTRAL");

    // Reconcile daily rental cost identity:
    // requiredHashrateThs * (rawAsk / 1e8) * (1 + fee) === dailyRentalCostBtc
    const directRentalBtc = out.requiredHashrateThs * (3000 / 1e8) * 1.03;
    expect(out.dailyRentalCostBtc).toBeCloseTo(directRentalBtc, 12);
    expect(out.dailySpotCostBtc).toBeCloseTo(0.0035, 12);
    expect(out.netDailyProfitBtc).toBeCloseTo(0.0035 - directRentalBtc, 12);
    expect(out.netDailyProfitUsd).toBeCloseTo((0.0035 - directRentalBtc) * 50_000, 6);
  });

  it("triggers RENT_HASH with positive net daily profit when rental ask is deeply discounted", () => {
    const out = computeHashArbitrage(
      baseInputs({
        dailyTargetXbt: 2.0,
        rawAskSatsThDay: 2000,
        deliveryEfficiencyPct: 90.0,
      })
    );
    expect(out.arbSpreadPct).toBeGreaterThan(15);
    expect(out.regimeSignal).toBe("RENT_HASH");
    expect(out.netDailyProfitUsd).toBeGreaterThan(0);
    expect(out.netDailyProfitBtc).toBeGreaterThan(0);
  });

  it("triggers BUY_SPOT_XBT with negative net daily profit when rental ask is overpriced", () => {
    const out = computeHashArbitrage(
      baseInputs({
        dailyTargetXbt: 1.5,
        rawAskSatsThDay: 4500,
        deliveryEfficiencyPct: 75.0,
      })
    );
    expect(out.arbSpreadPct).toBeLessThan(-15);
    expect(out.regimeSignal).toBe("BUY_SPOT_XBT");
    expect(out.netDailyProfitUsd).toBeLessThan(0);
  });

  it("derives spot ratio from xbtUsd / btcUsd when xbtBtcSpot is 0", () => {
    const out = computeHashArbitrage(
      baseInputs({
        xbtBtcSpot: 0,
        btcUsd: 50_000,
        xbtUsd: 200,
      })
    );
    expect(out.spotXbtBtc).toBeCloseTo(0.004, 10);
  });
});
