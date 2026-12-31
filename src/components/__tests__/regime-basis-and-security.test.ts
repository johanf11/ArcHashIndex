import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const COMPONENTS_DIR = path.resolve(process.cwd(), "src/components");

describe("Dashboard regime basis labeling & client security boundary", () => {
  it("renders explicit Effective @ 85% Eff and delayed public tier labels on IndexDashboard", () => {
    const src = fs.readFileSync(path.join(COMPONENTS_DIR, "IndexDashboard.tsx"), "utf8");
    expect(src).toContain("id=\"current-regime-badge\"");
    expect(src).toContain("Effective @ 85% Eff");
    expect(src).toContain("Delayed {latest.delay_minutes}m");
  });

  it("renders explicit Effective basis and freshness tier on ProCalculatorWorkspace", () => {
    const src = fs.readFileSync(path.join(COMPONENTS_DIR, "ProCalculatorWorkspace.tsx"), "utf8");
    expect(src).toContain("Execution Regime Signal");
    expect(src).toContain("Effective @ {outputs.clampedEfficiencyPct}% Eff");
    expect(src).toContain("LIVE PRO");
    expect(src).toContain("DELAYED PUBLIC");
  });

  it("never leaks SUPABASE_SERVICE_ROLE_KEY, TIDEHASH_PARTNER_API_KEY, raw_listings, or v_pro_index_live queries into client components", () => {
    const files = fs
      .readdirSync(COMPONENTS_DIR)
      .filter((name) => name.endsWith(".ts") || name.endsWith(".tsx"));

    for (const file of files) {
      const content = fs.readFileSync(path.join(COMPONENTS_DIR, file), "utf8");
      expect(content, `${file} must not reference SUPABASE_SERVICE_ROLE_KEY`).not.toContain(
        "SUPABASE_SERVICE_ROLE_KEY"
      );
      expect(content, `${file} must not reference TIDEHASH_PARTNER_API_KEY`).not.toContain(
        "TIDEHASH_PARTNER_API_KEY"
      );
      expect(content, `${file} must not import tidehash-partner`).not.toContain("tidehash-partner");
      expect(content, `${file} must not import supabase-admin`).not.toContain("supabase-admin");
      expect(content, `${file} must not reference raw_listings`).not.toContain("raw_listings");
      expect(content, `${file} must not query v_pro_index_live`).not.toMatch(
        /\.from\(["']v_pro_index_live["']\)/
      );
    }
  });
});
