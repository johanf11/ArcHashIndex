import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_EFFICIENCY_PCT, MIN_EFFICIENCY_PCT } from "../../lib/constants";

describe("Delivered Efficiency slider scale alignment", () => {
  it("places 85% baseline at the exact symmetric midpoint (50%) of the 75%–95% range", () => {
    const ratio85 = (85 - MIN_EFFICIENCY_PCT) / (MAX_EFFICIENCY_PCT - MIN_EFFICIENCY_PCT);
    expect(MIN_EFFICIENCY_PCT).toBe(75);
    expect(MAX_EFFICIENCY_PCT).toBe(95);
    expect(ratio85).toBeCloseTo(0.5, 6);
  });

  it("uses thumb-compensated positioning and clickable snap buttons instead of flex justify-between", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../ProCalculatorWorkspace.tsx"),
      "utf8"
    );

    expect(source).toContain("id=\"delivery-eff-scale\"");
    expect(source).toContain("id={`eff-preset-${preset.value}`}");
    expect(source).toContain("calc(8px + (100% - 16px) * ${ratio})");
    expect(source).toContain("onClick={() => setDeliveryEfficiencyPct(preset.value)}");
    expect(source).not.toContain("<span>85% (Baseline)</span>");
  });
});
