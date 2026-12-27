import {
  DEFAULT_BLOCKS_PER_DAY,
  MAX_EFFICIENCY_PCT,
  MIN_EFFICIENCY_PCT,
  SATS_PER_BTC,
} from "./constants";

export type CalculatorRegimeSignal = "BUY_SPOT_XBT" | "NEUTRAL" | "RENT_HASH";

export interface ArbitrageInputs {
  /** Desired daily XBT accumulation target (XBT/day). */
  dailyTargetXbt: number;
  /** Raw marketplace asking rate (sats/TH/day). */
  rawAskSatsThDay: number;
  /** Marketplace checkout fee percentage (e.g. 3.00 for 3%). */
  marketplaceFeePct: number;
  /** Delivered Stratum efficiency percentage (clamped to 75%–90%). */
  deliveryEfficiencyPct: number;
  /** Indifference buffer around breakeven (±%, default 15%). */
  indifferenceBufferPct: number;
  /** BTC/USD reference price. */
  btcUsd: number;
  /** XBT/USD spot price. */
  xbtUsd: number;
  /** XBT/BTC spot ratio (falls back to xbtUsd / btcUsd if omitted or <= 0). */
  xbtBtcSpot: number;
  /** XBT block subsidy (default 3.125 XBT). */
  xbtBlockReward: number;
  /** XBT/Blake2b aggregate network hashrate in TH/s. */
  xbtNetHashThs: number;
  /** Expected blocks per day (default 144). */
  blocksPerDay?: number;
}

export interface ArbitrageOutputs {
  /** Clamped efficiency used in computation (75–90%). */
  clampedEfficiencyPct: number;
  /** All-in effective rental rate in sats/TH/day: (rawAsk * (1 + fee)) / eta. */
  effectiveRateSatsThDay: number;
  /** All-in effective rental rate in BTC/TH/day. */
  effectiveRateBtcThDay: number;
  /** Theoretical XBT mined per 1 TH/s per day at 100% uptime & 0% pool fee. */
  xbtYieldPerThDay: number;
  /** Effective TH/s required to mine 1 XBT/day at 100% efficiency. */
  thPerXbtDay: number;
  /** Posted marketplace hashrate (TH/s) required to hit dailyTargetXbt after delivery haircut. */
  requiredHashrateThs: number;
  /** Break-even XBT/BTC acquisition ratio via renting hash. */
  breakevenXbtBtc: number;
  /** Break-even XBT/USD acquisition price via renting hash. */
  breakevenXbtUsd: number;
  /** Spot XBT/BTC ratio used for spread evaluation. */
  spotXbtBtc: number;
  /** Arbitrage spread %: ((spot - breakeven) / breakeven) * 100. Positive favors RENT_HASH. */
  arbSpreadPct: number;
  /** Total daily rental spend (BTC) to acquire dailyTargetXbt. */
  dailyRentalCostBtc: number;
  /** Total daily rental spend (USD) to acquire dailyTargetXbt. */
  dailyRentalCostUsd: number;
  /** Equivalent daily spot purchase cost (BTC) for dailyTargetXbt. */
  dailySpotCostBtc: number;
  /** Equivalent daily spot purchase cost (USD) for dailyTargetXbt. */
  dailySpotCostUsd: number;
  /** Net daily profit/savings from renting hash vs. buying spot (BTC). */
  netDailyProfitBtc: number;
  /** Net daily profit/savings from renting hash vs. buying spot (sats). */
  netDailyProfitSats: number;
  /** Net daily profit/savings from renting hash vs. buying spot (USD). */
  netDailyProfitUsd: number;
  /** Actionable regime classification using ±indifferenceBufferPct. */
  regimeSignal: CalculatorRegimeSignal;
}

export function clampEfficiencyPct(pct: number): number {
  if (!Number.isFinite(pct)) {
    return 85;
  }
  return Math.min(Math.max(pct, MIN_EFFICIENCY_PCT), MAX_EFFICIENCY_PCT);
}

export function classifyArbitrageRegime(
  arbSpreadPct: number,
  indifferenceBufferPct: number
): CalculatorRegimeSignal {
  const buffer = Math.max(0, Number.isFinite(indifferenceBufferPct) ? indifferenceBufferPct : 15);
  if (arbSpreadPct < -buffer) {
    return "BUY_SPOT_XBT";
  }
  if (arbSpreadPct > buffer) {
    return "RENT_HASH";
  }
  return "NEUTRAL";
}

/**
 * Pure Hash Arbitrage Math Engine for Bitcoin XBT (Blake2b).
 *
 * Economic identities:
 *   eta                     = clamp(deliveryEfficiencyPct, 75, 90) / 100
 *   effectiveRateSatsThDay  = (rawAskSatsThDay * (1 + fee)) / eta
 *   xbtYieldPerThDay        = (blockReward * blocksPerDay) / netHashThs
 *   thPerXbtDay             = 1 / xbtYieldPerThDay
 *   requiredHashrateThs     = dailyTargetXbt / (xbtYieldPerThDay * eta)
 *   breakevenXbtBtc         = effectiveRateBtcThDay * thPerXbtDay
 *   breakevenXbtUsd         = breakevenXbtBtc * btcUsd
 *   arbSpreadPct            = ((spotXbtBtc - breakevenXbtBtc) / breakevenXbtBtc) * 100
 *   netDailyProfitBtc       = dailyTargetXbt * (spotXbtBtc - breakevenXbtBtc)
 */
export function computeHashArbitrage(inputs: ArbitrageInputs): ArbitrageOutputs {
  const dailyTargetXbt = Math.max(0, Number.isFinite(inputs.dailyTargetXbt) ? inputs.dailyTargetXbt : 0);
  const rawAskSatsThDay = Math.max(0, Number.isFinite(inputs.rawAskSatsThDay) ? inputs.rawAskSatsThDay : 0);
  const feeRate = Math.max(0, Number.isFinite(inputs.marketplaceFeePct) ? inputs.marketplaceFeePct : 0) / 100;
  const clampedEfficiencyPct = clampEfficiencyPct(inputs.deliveryEfficiencyPct);
  const eta = clampedEfficiencyPct / 100;
  const blocksPerDay =
    inputs.blocksPerDay && inputs.blocksPerDay > 0 ? inputs.blocksPerDay : DEFAULT_BLOCKS_PER_DAY;

  const btcUsd = Math.max(0, Number.isFinite(inputs.btcUsd) ? inputs.btcUsd : 0);
  const xbtUsd = Math.max(0, Number.isFinite(inputs.xbtUsd) ? inputs.xbtUsd : 0);
  const spotXbtBtc =
    inputs.xbtBtcSpot > 0 && Number.isFinite(inputs.xbtBtcSpot)
      ? inputs.xbtBtcSpot
      : btcUsd > 0
        ? xbtUsd / btcUsd
        : 0;

  const blockReward = Math.max(0, Number.isFinite(inputs.xbtBlockReward) ? inputs.xbtBlockReward : 0);
  const netHashThs = Math.max(0, Number.isFinite(inputs.xbtNetHashThs) ? inputs.xbtNetHashThs : 0);

  const effectiveRateSatsThDay = (rawAskSatsThDay * (1 + feeRate)) / eta;
  const effectiveRateBtcThDay = effectiveRateSatsThDay / SATS_PER_BTC;

  const xbtYieldPerThDay = netHashThs > 0 ? (blockReward * blocksPerDay) / netHashThs : 0;
  const thPerXbtDay = xbtYieldPerThDay > 0 ? 1 / xbtYieldPerThDay : 0;

  // Posted TH/s to rent so delivered hash (posted * eta) mines dailyTargetXbt
  const requiredHashrateThs =
    xbtYieldPerThDay > 0 ? dailyTargetXbt / (xbtYieldPerThDay * eta) : 0;

  const breakevenXbtBtc = effectiveRateBtcThDay * thPerXbtDay;
  const breakevenXbtUsd = breakevenXbtBtc * btcUsd;

  const arbSpreadPct =
    breakevenXbtBtc > 0 ? ((spotXbtBtc - breakevenXbtBtc) / breakevenXbtBtc) * 100 : 0;

  // Note: requiredHashrateThs * (rawAskSatsThDay / 1e8) * (1 + feeRate) === dailyTargetXbt * breakevenXbtBtc
  const dailyRentalCostBtc = dailyTargetXbt * breakevenXbtBtc;
  const dailyRentalCostUsd = dailyRentalCostBtc * btcUsd;

  const dailySpotCostBtc = dailyTargetXbt * spotXbtBtc;
  const dailySpotCostUsd = dailySpotCostBtc * btcUsd;

  const netDailyProfitBtc = dailySpotCostBtc - dailyRentalCostBtc;
  const netDailyProfitSats = netDailyProfitBtc * SATS_PER_BTC;
  const netDailyProfitUsd = netDailyProfitBtc * btcUsd;

  const regimeSignal = classifyArbitrageRegime(arbSpreadPct, inputs.indifferenceBufferPct);

  return {
    clampedEfficiencyPct,
    effectiveRateSatsThDay,
    effectiveRateBtcThDay,
    xbtYieldPerThDay,
    thPerXbtDay,
    requiredHashrateThs,
    breakevenXbtBtc,
    breakevenXbtUsd,
    spotXbtBtc,
    arbSpreadPct,
    dailyRentalCostBtc,
    dailyRentalCostUsd,
    dailySpotCostBtc,
    dailySpotCostUsd,
    netDailyProfitBtc,
    netDailyProfitSats,
    netDailyProfitUsd,
    regimeSignal,
  };
}
