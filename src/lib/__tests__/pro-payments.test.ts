import { describe, expect, it } from "vitest";
import { resolvePassTierForSats } from "@/lib/constants";
import { extractPaidSatsToAddress, normalizeTxid } from "@/lib/pro-payments";

describe("Pro XBT payment helpers", () => {
  it("validates 64-character hex txids", () => {
    const valid = "A".repeat(64);
    expect(normalizeTxid(`  ${valid}  `)).toBe("a".repeat(64));
    expect(normalizeTxid("short")).toBeNull();
    expect(normalizeTxid("z".repeat(64))).toBeNull();
  });

  it("maps paid sats to 1-month (30d), 2-month (60d), and 3-month (90d) passes", () => {
    expect(resolvePassTierForSats(49_999)).toBeNull();
    expect(resolvePassTierForSats(50_000)?.duration_days).toBe(30);
    expect(resolvePassTierForSats(89_999)?.duration_days).toBe(30);
    expect(resolvePassTierForSats(90_000)?.duration_days).toBe(60);
    expect(resolvePassTierForSats(125_000)?.duration_days).toBe(90);
    expect(resolvePassTierForSats(200_000)?.duration_days).toBe(90);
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
});
