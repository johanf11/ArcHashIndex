import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import {
  assessOneClickTideHashFill,
  BLOCKED_CHECKOUT_HOSTS,
  computeDepositAssetAmount,
  computeMaxSpeedForBudget,
  computeOrderEstimatedCostUsd,
  computeRemainingPrefundRoomUsd,
  DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS,
  getAllowedBtcPayCheckoutHosts,
  getAllowedTideHashCheckoutHosts,
  isApprovedBtcPayCheckoutUrl,
  isApprovedTideHashCheckoutUrl,
  MAX_ORDER_USD,
  MAX_PREPAID_BALANCE_USD,
  MAX_USER_DAILY_USD,
  parseAllowedHosts,
  validateCheckoutUrl,
} from "../execution-wallet";
import {
  hashExecutionPassphrase,
  issueExecutionSessionToken,
  verifyExecutionPassphrase,
  verifyExecutionSessionToken,
} from "../pro-execution-server";
import { POST as postProOrders } from "@/app/api/v1/pro/execution/orders/route";
import { POST as postProDeposits } from "@/app/api/v1/pro/execution/deposits/route";
import { POST as postProOrderPay } from "@/app/api/v1/pro/execution/orders/[id]/pay/route";
import { POST as postProOrderCancel } from "@/app/api/v1/pro/execution/orders/[id]/cancel/route";
import { GET as getAdminInvoices } from "@/app/api/v1/admin/tidehash/invoices/route";
import { POST as postAdminInvoiceReview } from "@/app/api/v1/admin/tidehash/invoices/[id]/review/route";
import { GET as getAdminDeposits } from "@/app/api/v1/admin/tidehash/deposits/route";
import { POST as postAdminDepositReview } from "@/app/api/v1/admin/tidehash/deposits/[id]/review/route";

describe("Execution Wallet Cap Math & Conversion Helpers", () => {
  it("enforces $500 hard caps across prepaid balance, single order, and 24h user volume", () => {
    expect(MAX_PREPAID_BALANCE_USD).toBe(500);
    expect(MAX_ORDER_USD).toBe(500);
    expect(MAX_USER_DAILY_USD).toBe(500);
  });

  it("computes order estimated cost and max speed within $500 budget", () => {
    // 200 TH/s * $1.50/TH/d * (24/24) = $300.00
    expect(computeOrderEstimatedCostUsd(1.5, 200, 24)).toBe(300);
    // 12 hours = half day = $150.00
    expect(computeOrderEstimatedCostUsd(1.5, 200, 12)).toBe(150);
    // Invalid inputs return null
    expect(computeOrderEstimatedCostUsd(0, 200, 24)).toBeNull();
    expect(computeOrderEstimatedCostUsd(1.5, -10, 24)).toBeNull();

    // Max speed for $500 at $2.00/TH/d for 24h = 250 TH/s
    expect(computeMaxSpeedForBudget(2.0, 24, 500)).toBe(250);
    // At $1.50/TH/d for 24h -> whole TH/s floor = 333 TH/s
    const maxSpeed = computeMaxSpeedForBudget(1.5, 24, 500);
    expect(maxSpeed).toBe(333);
    expect(computeOrderEstimatedCostUsd(1.5, maxSpeed!, 24)!).toBeLessThanOrEqual(500);
  });

  it("computes remaining pre-fund room strictly capped at $500", () => {
    expect(computeRemainingPrefundRoomUsd(0, 0)).toBe(500);
    expect(computeRemainingPrefundRoomUsd(200, 100)).toBe(200);
    expect(computeRemainingPrefundRoomUsd(450, 100)).toBe(0);
    expect(computeRemainingPrefundRoomUsd(500, 0)).toBe(0);
  });

  it("converts USD into BTC, XBT, and USDC accurately", () => {
    const usdc = computeDepositAssetAmount({
      asset: "USDC",
      amountUsd: 150,
      btcUsd: 65000,
      xbtUsd: 175,
    });
    expect(usdc).toEqual({ assetAmount: 150, spotRateUsd: 1, decimals: 2 });

    const btc = computeDepositAssetAmount({
      asset: "BTC",
      amountUsd: 500,
      btcUsd: 50000,
      xbtUsd: 175,
    });
    expect(btc).toEqual({ assetAmount: 0.01, spotRateUsd: 50000, decimals: 8 });

    const xbt = computeDepositAssetAmount({
      asset: "XBT",
      amountUsd: 350,
      btcUsd: 50000,
      xbtUsd: 175,
    });
    expect(xbt).toEqual({ assetAmount: 2, spotRateUsd: 175, decimals: 4 });
  });

  it("strictly validates checkout URLs with HTTPS, permanent Infinity Hash blocklist, and exact host allowlist", () => {
    expect(DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS).toEqual([
      "tidehash.com",
      "www.tidehash.com",
      "pay.tidehash.com",
    ]);
    expect(BLOCKED_CHECKOUT_HOSTS).toEqual(["infinity-hash.io", "pay.infinity-hash.io"]);

    // Approved TideHash hosts pass
    expect(
      validateCheckoutUrl(
        "https://tidehash.com/pay/abc123",
        DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS
      )
    ).toEqual({
      safeUrl: "https://tidehash.com/pay/abc123",
      blocked: false,
      rejectedHost: null,
      reason: null,
    });
    expect(isApprovedTideHashCheckoutUrl("https://tidehash.com/pay/abc123")).toBe(true);
    expect(isApprovedTideHashCheckoutUrl("https://pay.tidehash.com/i/xyz")).toBe(true);
    expect(isApprovedTideHashCheckoutUrl("https://www.tidehash.com/checkout/1")).toBe(true);

    // Permanently blocks Infinity Hash apex and all subdomains EVEN IF passed in allowedHosts or env
    const poisonedAllowlist = [
      ...DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS,
      "infinity-hash.io",
      "pay.infinity-hash.io",
      "foo.infinity-hash.io",
    ];
    for (const badUrl of [
      "https://pay.infinity-hash.io/i/abc",
      "https://infinity-hash.io",
      "https://foo.infinity-hash.io/pay",
    ]) {
      const res = validateCheckoutUrl(badUrl, poisonedAllowlist);
      expect(res.safeUrl).toBeNull();
      expect(res.blocked).toBe(true);
      expect(res.reason).toBe("blocked_host");
      expect(isApprovedTideHashCheckoutUrl(badUrl, poisonedAllowlist)).toBe(false);
    }

    const poisonedEnvHosts = getAllowedTideHashCheckoutHosts({
      TIDEHASH_ALLOWED_CHECKOUT_HOSTS:
        "pay.infinity-hash.io, infinity-hash.io, foo.infinity-hash.io, pay.tidehash.com.",
    });
    expect(poisonedEnvHosts).toEqual(["pay.tidehash.com"]);
    expect(
      isApprovedTideHashCheckoutUrl("https://pay.infinity-hash.io/i/abc", poisonedEnvHosts)
    ).toBe(false);

    // Blocks non-allowlisted hosts, non-HTTPS schemes, invalid URLs, and credentials in URL
    expect(
      validateCheckoutUrl("https://evil.example/pay", DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS)
    ).toEqual({
      safeUrl: null,
      blocked: true,
      rejectedHost: "evil.example",
      reason: "host_not_allowlisted",
    });
    expect(
      validateCheckoutUrl("http://tidehash.com/pay", DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS)
    ).toEqual({
      safeUrl: null,
      blocked: true,
      rejectedHost: "tidehash.com",
      reason: "non_https",
    });
    expect(
      validateCheckoutUrl("javascript:alert(1)", DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS)
    ).toEqual({
      safeUrl: null,
      blocked: true,
      rejectedHost: null,
      reason: "non_https",
    });
    expect(
      validateCheckoutUrl(
        "data:text/html,<script>alert(1)</script>",
        DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS
      )
    ).toEqual({
      safeUrl: null,
      blocked: true,
      rejectedHost: null,
      reason: "non_https",
    });
    expect(
      validateCheckoutUrl(
        "https://user:pass@tidehash.com/pay",
        DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS
      )
    ).toEqual({
      safeUrl: null,
      blocked: true,
      rejectedHost: "tidehash.com",
      reason: "credentials_not_allowed",
    });
    expect(
      validateCheckoutUrl("not a url", DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS)
    ).toEqual({
      safeUrl: null,
      blocked: true,
      rejectedHost: null,
      reason: "invalid_url",
    });

    // Empty / null inputs are not flagged as blocked
    expect(validateCheckoutUrl("", DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS)).toEqual({
      safeUrl: null,
      blocked: false,
      rejectedHost: null,
      reason: "empty",
    });
    expect(validateCheckoutUrl(null, DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS)).toEqual({
      safeUrl: null,
      blocked: false,
      rejectedHost: null,
      reason: "empty",
    });

    // parseAllowedHosts strips trailing dots, lowercases, drops wildcards/empty/Infinity Hash
    expect(
      parseAllowedHosts(
        " Pay.TideHash.com. , *.tidehash.com , , infinity-hash.io , sub.infinity-hash.io , tidehash.com ",
        DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS
      )
    ).toEqual(["pay.tidehash.com", "tidehash.com"]);
    expect(parseAllowedHosts("*.tidehash.com, *", DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS)).toEqual(
      []
    );
    expect(parseAllowedHosts(undefined, DEFAULT_ALLOWED_TIDEHASH_CHECKOUT_HOSTS)).toEqual([
      "tidehash.com",
      "www.tidehash.com",
      "pay.tidehash.com",
    ]);

    // BTCPay checkout host extraction and validation
    expect(getAllowedBtcPayCheckoutHosts({})).toEqual([]);
    expect(
      getAllowedBtcPayCheckoutHosts({ BTCPAY_SERVER_URL: "https://btcpay.arcxbt.net/apps/1" })
    ).toEqual(["btcpay.arcxbt.net"]);
    expect(
      getAllowedBtcPayCheckoutHosts({ NEXT_PUBLIC_BTCPAY_CHECKOUT_HOST: "pay.arcxbt.net." })
    ).toEqual(["pay.arcxbt.net"]);
    expect(
      getAllowedBtcPayCheckoutHosts({ BTCPAY_SERVER_URL: "https://pay.infinity-hash.io" })
    ).toEqual([]);
    expect(
      isApprovedBtcPayCheckoutUrl("https://btcpay.arcxbt.net/i/abc", ["btcpay.arcxbt.net"])
    ).toBe(true);
    expect(
      isApprovedBtcPayCheckoutUrl("https://pay.infinity-hash.io/i/abc", ["btcpay.arcxbt.net"])
    ).toBe(false);
    expect(isApprovedBtcPayCheckoutUrl("https://btcpay.arcxbt.net/i/abc", [])).toBe(false);
  });
});

describe("Best-of-Market One-Click TideHash Assessment", () => {
  it("recommends instant market fill when TideHash <= MRR P50 median", () => {
    const result = assessOneClickTideHashFill({
      tidehashFillUsdThDay: 1.4,
      mrrP50UsdThDay: 1.6,
      requiredHashrateThs: 100,
      durationHours: 24,
      prepaidBalanceUsd: 200,
      remainingCapUsd: 500,
    });

    expect(result.available).toBe(true);
    expect(result.eligibleAtOrBelowMrrMedian).toBe(true);
    expect(result.recommendedBidUsdThDay).toBe(1.4);
    expect(result.spreadVsMrrPct).toBeCloseTo(-12.5, 1);
    expect(result.estimatedCostUsd).toBe(140);
    expect(result.exceedsMaxOrderCap).toBe(false);
    expect(result.canPayFromPrepaidBalance).toBe(true);
    expect(result.prepaidShortfallUsd).toBe(0);
  });

  it("switches to Limit Bid mode at MRR P50 when TideHash > MRR P50", () => {
    const result = assessOneClickTideHashFill({
      tidehashFillUsdThDay: 1.8,
      mrrP50UsdThDay: 1.5,
      requiredHashrateThs: 100,
      durationHours: 24,
      prepaidBalanceUsd: 100,
      remainingCapUsd: 500,
    });

    expect(result.eligibleAtOrBelowMrrMedian).toBe(false);
    expect(result.recommendedBidUsdThDay).toBe(1.5);
    expect(result.spreadVsMrrPct).toBeCloseTo(20.0, 1);
    expect(result.estimatedCostUsd).toBe(150);
    expect(result.canPayFromPrepaidBalance).toBe(false);
    expect(result.prepaidShortfallUsd).toBe(50);
  });

  it("scales down hashrate cleanly when full daily target exceeds the $500 cap", () => {
    const result = assessOneClickTideHashFill({
      tidehashFillUsdThDay: 2.0,
      mrrP50UsdThDay: 2.2,
      requiredHashrateThs: 400, // 400 * $2 = $800 > $500 cap
      durationHours: 24,
      prepaidBalanceUsd: 500,
      remainingCapUsd: 500,
    });

    expect(result.exceedsMaxOrderCap).toBe(true);
    expect(result.cappedSpeedThs).toBe(250);
    expect(result.cappedEstimatedCostUsd).toBe(500);
    expect(result.canPayFromPrepaidBalance).toBe(true);
  });
});

describe("Execution Passphrase & Bearer Token Security", () => {
  it("hashes and verifies passphrases with salted scrypt in constant time", () => {
    const hashA = hashExecutionPassphrase("my-strong-passphrase-2026");
    const hashB = hashExecutionPassphrase("my-strong-passphrase-2026");
    expect(hashA).not.toBe(hashB); // unique random salts
    expect(hashA.startsWith("scrypt$")).toBe(true);
    expect(verifyExecutionPassphrase("my-strong-passphrase-2026", hashA)).toBe(true);
    expect(verifyExecutionPassphrase("wrong-passphrase", hashA)).toBe(false);
    expect(verifyExecutionPassphrase("my-strong-passphrase-2026", "bad-format")).toBe(false);
  });

  it("issues and validates HMAC-SHA256 tokens and rejects tampered or expired tokens", () => {
    const { token } = issueExecutionSessionToken("xbt1qtestaddress1234567890", 60_000);
    expect(verifyExecutionSessionToken(token)).toBe("xbt1qtestaddress1234567890");

    // Tampered signature must fail
    const [payload, sig] = token.split(".");
    const tamperedSig = `${sig.slice(0, -2)}aa`;
    expect(verifyExecutionSessionToken(`${payload}.${tamperedSig}`)).toBeNull();

    // Expired token must fail
    const { token: expired } = issueExecutionSessionToken("xbt1qtestaddress1234567890", -1_000);
    expect(verifyExecutionSessionToken(expired)).toBeNull();
  });
});

describe("Pro & Operator Execution API Auth Guardrails", () => {
  beforeEach(() => {
    process.env.PRO_ADMIN_SECRET = "unit-test-operator-secret-999";
  });

  it("rejects unauthenticated requests to all Pro execution mutation routes with 401", async () => {
    const reqOrders = new NextRequest("http://localhost:3000/api/v1/pro/execution/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        payment_mode: "pay_per_order",
        price_usd_th_day: 1.5,
        speed_ths: 10,
        duration_hours: 24,
      }),
    });
    const resOrders = await postProOrders(reqOrders);
    expect(resOrders.status).toBe(401);

    const reqDeposits = new NextRequest("http://localhost:3000/api/v1/pro/execution/deposits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asset: "USDC",
        quoted_usd: 50,
        expected_asset_amount: 50,
        spot_rate_usd: 1,
        txid: "0x1234567890abcdef",
      }),
    });
    const resDeposits = await postProDeposits(reqDeposits);
    expect(resDeposits.status).toBe(401);

    const reqPay = new NextRequest("http://localhost:3000/api/v1/pro/execution/orders/inv-1/pay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asset: "USDC", txid: "0x1234567890abcdef" }),
    });
    const resPay = await postProOrderPay(reqPay, { params: Promise.resolve({ id: "inv-1" }) });
    expect(resPay.status).toBe(401);

    const reqCancel = new NextRequest(
      "http://localhost:3000/api/v1/pro/execution/orders/inv-1/cancel",
      { method: "POST" }
    );
    const resCancel = await postProOrderCancel(reqCancel, {
      params: Promise.resolve({ id: "inv-1" }),
    });
    expect(resCancel.status).toBe(401);
  });

  it("rejects missing or invalid x-admin-code on Operator invoice & deposit approval routes", async () => {
    const reqInvoices = new NextRequest("http://localhost:3000/api/v1/admin/tidehash/invoices", {
      method: "GET",
    });
    expect((await getAdminInvoices(reqInvoices)).status).toBe(401);

    const reqBadReview = new NextRequest(
      "http://localhost:3000/api/v1/admin/tidehash/invoices/inv-1/review",
      {
        method: "POST",
        headers: { "x-admin-code": "wrong-secret", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify_and_dispatch" }),
      }
    );
    expect(
      (await postAdminInvoiceReview(reqBadReview, { params: Promise.resolve({ id: "inv-1" }) }))
        .status
    ).toBe(403);

    const reqDeposits = new NextRequest("http://localhost:3000/api/v1/admin/tidehash/deposits", {
      method: "GET",
      headers: { "x-admin-code": "wrong-secret" },
    });
    expect((await getAdminDeposits(reqDeposits)).status).toBe(403);

    const reqBadDepReview = new NextRequest(
      "http://localhost:3000/api/v1/admin/tidehash/deposits/dep-1/review",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "credit" }),
      }
    );
    expect(
      (await postAdminDepositReview(reqBadDepReview, { params: Promise.resolve({ id: "dep-1" }) }))
        .status
    ).toBe(401);
  });
});
