import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TideHashTopupInvoiceCard } from "@/components/DepositPaymentCard";
import { TideHashRowAction, TideHashRowContextLine } from "@/components/ProRigScanner";
import {
  resetTideHashAuthCircuitBreaker,
  TideHashPartnerError,
} from "@/lib/tidehash-partner";

const mockClient = {
  getStats: vi.fn(),
  getPricing: vi.fn(),
  getOrderbook: vi.fn(),
  getStatus: vi.fn(),
  getBalance: vi.fn(),
  getLedger: vi.fn(),
  createTopup: vi.fn(),
  createOrder: vi.fn(),
  listOrders: vi.fn(),
  getOrder: vi.fn(),
  extendOrder: vi.fn(),
  cancelOrder: vi.fn(),
  getReferrals: vi.fn(),
};

const mockPartnerState = {
  configured: true,
};

vi.mock("@/lib/tidehash-partner", async () => {
  const actual = await vi.importActual<typeof import("@/lib/tidehash-partner")>(
    "@/lib/tidehash-partner"
  );
  return {
    ...actual,
    isTideHashPartnerConfigured: () => mockPartnerState.configured,
    getTideHashPartnerClient: () => {
      if (!mockPartnerState.configured) {
        throw new actual.TideHashPartnerConfigError();
      }
      return mockClient;
    },
  };
});

import { GET as getOverview } from "@/app/api/v1/admin/tidehash/overview/route";
import { GET as getBalance } from "@/app/api/v1/admin/tidehash/balance/route";
import { GET as getLedger } from "@/app/api/v1/admin/tidehash/ledger/route";
import { POST as postTopup } from "@/app/api/v1/admin/tidehash/topup/route";
import { GET as getOrders, POST as postOrders } from "@/app/api/v1/admin/tidehash/orders/route";
import { GET as getOrderById } from "@/app/api/v1/admin/tidehash/orders/[id]/route";
import { POST as postExtendOrder } from "@/app/api/v1/admin/tidehash/orders/[id]/extend/route";
import { POST as postCancelOrder } from "@/app/api/v1/admin/tidehash/orders/[id]/cancel/route";
import { GET as getReferrals } from "@/app/api/v1/admin/tidehash/referrals/route";

const ADMIN_CODE = "super-secret-operator-code-9999";

function adminHeaders(extra: Record<string, string> = {}) {
  return { "x-admin-code": ADMIN_CODE, ...extra };
}

describe("Admin-only TideHash Partner API routes (/api/v1/admin/tidehash/*)", () => {
  const prevSecret = process.env.PRO_ADMIN_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    resetTideHashAuthCircuitBreaker();
    process.env.PRO_ADMIN_SECRET = ADMIN_CODE;
    mockPartnerState.configured = true;

    mockClient.getBalance.mockResolvedValue({
      balance_usd: 350,
      currency: "USD",
      daily_cap_usd: 500,
      daily_spent_usd: 150,
      daily_remaining_usd: 350,
      cap_resets_at: "2026-12-31T00:00:00.000Z",
      updated_at: "2026-12-30T15:00:00Z",
    });
    mockClient.listOrders.mockResolvedValue([
      {
        id: "ord_1",
        state: "running",
        price_usd_th_day: 2.0,
        speed_ths: 50,
        current_ths: 49,
        remaining_th_days: 10,
        paid_th_days: 50,
        total_cost_usd: 100,
        eta_hours: 4.8,
        queue_position: null,
        status_reason: null,
        created_at: null,
        updated_at: null,
      },
    ]);
    mockClient.getReferrals.mockResolvedValue({
      code: "arcxbt",
      referral_url: "https://tidehash.com/?ref=arcxbt#place",
      clicks: 40,
      signups: 5,
      orders_count: 3,
      referred_volume_usd: 600,
      commission_earned_usd: 18,
      pending_usd: 6,
      paid_usd: 12,
      commission_rate_pct: 3,
      updated_at: null,
    });
    mockClient.getOrderbook.mockResolvedValue({
      base_price_usd_th_day: 1.5,
      available_ths: 0,
      capacity_ths: 200,
      bids: [{ price_usd_th_day: 2.0, speed_ths: 50, state: "running" }],
      updated_at: null,
    });
    mockClient.getStats.mockResolvedValue({ available_ths: 0, capacity_ths: 200, allocated_ths: 200 });
    mockClient.getPricing.mockResolvedValue({ orders_open: true, min_order_usd: 10, btc_usd: 50000 });
    mockClient.getLedger.mockResolvedValue([{ id: "l1", type: "topup", amount_usd: 500 }]);
    mockClient.createTopup.mockResolvedValue({
      id: "top_1",
      amount_usd: 100,
      currency: "USDC",
      network: null,
      status: "pending",
      payment_address: "0xabc123",
      payment_amount: 100,
      payment_url: "https://tidehash.com/pay/top_1",
      checkout_url_suppressed: false,
      suppressed_checkout_host: null,
      warning: null,
      expires_at: null,
    });
    mockClient.createOrder.mockResolvedValue({ id: "ord_2", state: "queued", price_usd_th_day: 1.6, speed_ths: 25 });
    mockClient.getOrder.mockResolvedValue({ id: "ord_1", state: "running" });
    mockClient.extendOrder.mockResolvedValue({ id: "ord_1", state: "running", paid_th_days: 75 });
    mockClient.cancelOrder.mockResolvedValue({
      order_id: "ord_1",
      dry_run: true,
      refundable_usd: 22.5,
      delivered_th_days: 38.75,
      remaining_th_days: 11.25,
      fee_usd: 0,
      state: "running",
      cancelled_at: null,
    });
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.PRO_ADMIN_SECRET;
    else process.env.PRO_ADMIN_SECRET = prevSecret;
  });

  it("blocks missing x-admin-code (401), Pro xbt_address without admin code (401), and invalid admin code (403) on every route", async () => {
    const routes: Array<() => Promise<Response>> = [
      () => getOverview(new NextRequest("http://localhost/api/v1/admin/tidehash/overview")),
      () => getBalance(new NextRequest("http://localhost/api/v1/admin/tidehash/balance?xbt_address=bc1qprowallet12345")),
      () =>
        getLedger(
          new NextRequest("http://localhost/api/v1/admin/tidehash/ledger", {
            headers: { "x-xbt-address": "bc1qprowallet12345" },
          })
        ),
      () =>
        postTopup(
          new NextRequest("http://localhost/api/v1/admin/tidehash/topup", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ amount_usd: 100 }),
          })
        ),
      () => getOrders(new NextRequest("http://localhost/api/v1/admin/tidehash/orders")),
      () =>
        postOrders(
          new NextRequest("http://localhost/api/v1/admin/tidehash/orders", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ price_usd_th_day: 2, speed_ths: 10 }),
          })
        ),
      () =>
        getOrderById(
          new NextRequest("http://localhost/api/v1/admin/tidehash/orders/ord_1"),
          { params: Promise.resolve({ id: "ord_1" }) }
        ),
      () =>
        postExtendOrder(
          new NextRequest("http://localhost/api/v1/admin/tidehash/orders/ord_1/extend", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ add_hours: 12 }),
          }),
          { params: Promise.resolve({ id: "ord_1" }) }
        ),
      () =>
        postCancelOrder(
          new NextRequest("http://localhost/api/v1/admin/tidehash/orders/ord_1/cancel?dry_run=1", {
            method: "POST",
          }),
          { params: Promise.resolve({ id: "ord_1" }) }
        ),
      () => getReferrals(new NextRequest("http://localhost/api/v1/admin/tidehash/referrals")),
    ];

    for (const invoke of routes) {
      const res = await invoke();
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    }

    const badAdminRes = await getBalance(
      new NextRequest("http://localhost/api/v1/admin/tidehash/balance", {
        headers: { "x-admin-code": "wrong-admin-code" },
      })
    );
    expect(badAdminRes.status).toBe(403);
    expect(mockClient.getBalance).not.toHaveBeenCalled();
    expect(mockClient.createOrder).not.toHaveBeenCalled();
    expect(mockClient.cancelOrder).not.toHaveBeenCalled();
  });

  it("serves all admin endpoints with private no-store cache headers and forwards dry_run=1", async () => {
    const overviewRes = await getOverview(
      new NextRequest("http://localhost/api/v1/admin/tidehash/overview", { headers: adminHeaders() })
    );
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    const overviewJson = await overviewRes.json();
    expect(overviewJson.balance.daily_remaining_usd).toBe(350);
    expect(overviewJson.referrals.code).toBe("arcxbt");

    const balRes = await getBalance(
      new NextRequest("http://localhost/api/v1/admin/tidehash/balance", { headers: adminHeaders() })
    );
    expect(balRes.status).toBe(200);

    const ledgerRes = await getLedger(
      new NextRequest("http://localhost/api/v1/admin/tidehash/ledger?limit=10", { headers: adminHeaders() })
    );
    expect(ledgerRes.status).toBe(200);

    const topupRes = await postTopup(
      new NextRequest("http://localhost/api/v1/admin/tidehash/topup", {
        method: "POST",
        headers: adminHeaders({ "content-type": "application/json", "idempotency-key": "top_key_1" }),
        body: JSON.stringify({ amount_usd: 100, currency: "USDC" }),
      })
    );
    expect(topupRes.status).toBe(201);
    const topupJson = await topupRes.json();
    expect(topupJson.id).toBe("top_1");
    expect(topupJson.raw).toBeUndefined();
    expect("raw" in topupJson).toBe(false);
    expect(mockClient.createTopup).toHaveBeenCalledWith(
      { amount_usd: 100, currency: "USDC", network: undefined, reference: undefined },
      { idempotencyKey: "top_key_1" }
    );

    const listRes = await getOrders(
      new NextRequest("http://localhost/api/v1/admin/tidehash/orders", { headers: adminHeaders() })
    );
    expect(listRes.status).toBe(200);

    const createRes = await postOrders(
      new NextRequest("http://localhost/api/v1/admin/tidehash/orders", {
        method: "POST",
        headers: adminHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({ price_usd_th_day: 1.6, speed_ths: 25 }),
      })
    );
    expect(createRes.status).toBe(201);
    expect((await createRes.json()).state).toBe("queued");

    const detailRes = await getOrderById(
      new NextRequest("http://localhost/api/v1/admin/tidehash/orders/ord_1", { headers: adminHeaders() }),
      { params: Promise.resolve({ id: "ord_1" }) }
    );
    expect(detailRes.status).toBe(200);

    const extRes = await postExtendOrder(
      new NextRequest("http://localhost/api/v1/admin/tidehash/orders/ord_1/extend", {
        method: "POST",
        headers: adminHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({ add_hours: 12 }),
      }),
      { params: Promise.resolve({ id: "ord_1" }) }
    );
    expect(extRes.status).toBe(200);

    const cancelPreviewRes = await postCancelOrder(
      new NextRequest("http://localhost/api/v1/admin/tidehash/orders/ord_1/cancel?dry_run=1", {
        method: "POST",
        headers: adminHeaders({ "idempotency-key": "prev_1" }),
      }),
      { params: Promise.resolve({ id: "ord_1" }) }
    );
    expect(cancelPreviewRes.status).toBe(200);
    expect((await cancelPreviewRes.json()).refundable_usd).toBe(22.5);
    expect(mockClient.cancelOrder).toHaveBeenCalledWith("ord_1", {
      dryRun: true,
      reason: undefined,
      idempotencyKey: "prev_1",
    });

    const refRes = await getReferrals(
      new NextRequest("http://localhost/api/v1/admin/tidehash/referrals", { headers: adminHeaders() })
    );
    expect(refRes.status).toBe(200);
  });

  it("maps 402, 403 daily cap, 409, 429 (with Retry-After), upstream 401->502, and 503 unconfigured accurately", async () => {
    mockPartnerState.configured = false;
    const unconfRes = await getOverview(
      new NextRequest("http://localhost/api/v1/admin/tidehash/overview", { headers: adminHeaders() })
    );
    expect(unconfRes.status).toBe(503);
    expect(
      (await getBalance(new NextRequest("http://localhost/api/v1/admin/tidehash/balance", { headers: adminHeaders() }))).status
    ).toBe(503);
    mockPartnerState.configured = true;

    mockClient.createOrder.mockRejectedValueOnce(
      new TideHashPartnerError(402, "INSUFFICIENT_BALANCE", "Low balance")
    );
    expect(
      (
        await postOrders(
          new NextRequest("http://localhost/api/v1/admin/tidehash/orders", {
            method: "POST",
            headers: adminHeaders({ "content-type": "application/json" }),
            body: JSON.stringify({ price_usd_th_day: 2, speed_ths: 10 }),
          })
        )
      ).status
    ).toBe(402);

    mockClient.createTopup.mockRejectedValueOnce(
      new TideHashPartnerError(403, "DAILY_CAP_REACHED", "Daily cap hit", {
        dailyCapResetUtc: "2026-12-31T00:00:00.000Z",
      })
    );
    const capRes = await postTopup(
      new NextRequest("http://localhost/api/v1/admin/tidehash/topup", {
        method: "POST",
        headers: adminHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({ amount_usd: 100 }),
      })
    );
    expect(capRes.status).toBe(403);
    expect((await capRes.json()).daily_cap_reset_utc).toBe("2026-12-31T00:00:00.000Z");

    mockClient.createOrder.mockRejectedValueOnce(
      new TideHashPartnerError(409, "IDEMPOTENCY_CONFLICT", "Conflict", { idempotencyKey: "dup-1" })
    );
    expect(
      (
        await postOrders(
          new NextRequest("http://localhost/api/v1/admin/tidehash/orders", {
            method: "POST",
            headers: adminHeaders({ "content-type": "application/json" }),
            body: JSON.stringify({ price_usd_th_day: 2, speed_ths: 10 }),
          })
        )
      ).status
    ).toBe(409);

    mockClient.getBalance.mockRejectedValueOnce(
      new TideHashPartnerError(429, "RATE_LIMITED", "Slow down", { retryAfterSeconds: 7 })
    );
    const rlRes = await getBalance(
      new NextRequest("http://localhost/api/v1/admin/tidehash/balance", { headers: adminHeaders() })
    );
    expect(rlRes.status).toBe(429);
    expect(rlRes.headers.get("retry-after")).toBe("7");

    mockClient.getBalance.mockRejectedValueOnce(
      new TideHashPartnerError(401, "UNAUTHORIZED", "Bad Partner key")
    );
    const upstream401Res = await getBalance(
      new NextRequest("http://localhost/api/v1/admin/tidehash/balance", { headers: adminHeaders() })
    );
    expect(upstream401Res.status).toBe(502);
    expect((await upstream401Res.json()).code).toBe("UPSTREAM_AUTH_FAILED");
  });

  it("renders TideHash scanner context and ?ref=arcxbt action pill and gates Partner Desk behind admin session", () => {
    const pinnedHtml = renderToStaticMarkup(
      React.createElement(TideHashRowContextLine, {
        listing: {
          source: "tidehash",
          rig_id: "order-0",
          ask_sats_th_day: 3500,
          posted_hash_th: 100,
          delivered_hash_th: 99,
          delivered_eff_pct: 99,
          rpi_score: null,
          status: "rented",
          region: null,
          min_hours: null,
          max_hours: null,
          deep_link: "https://tidehash.com/?ref=arcxbt#place",
          tidehash_context: {
            state: "running",
            price_usd_th_day: 1.68,
            base_price_usd_th_day: 1.23,
            available_ths: 0,
            capacity_ths: 200,
            sold_out: true,
          },
        },
      })
    );
    expect(pinnedHtml).toContain("running");
    expect(pinnedHtml).toContain("Sold out (pinned)");
    expect(pinnedHtml).toContain("Base $1.23/TH/d");

    const queuedHtml = renderToStaticMarkup(
      React.createElement(TideHashRowContextLine, {
        listing: {
          source: "tidehash",
          rig_id: "order-1",
          ask_sats_th_day: 3000,
          posted_hash_th: 50,
          delivered_hash_th: null,
          delivered_eff_pct: null,
          rpi_score: null,
          status: "queued",
          region: null,
          min_hours: null,
          max_hours: null,
          deep_link: "https://tidehash.com/?ref=arcxbt#place",
          tidehash_context: {
            state: "queued",
            price_usd_th_day: 1.44,
            base_price_usd_th_day: 1.23,
            available_ths: 12.5,
            capacity_ths: 200,
            sold_out: false,
          },
        },
      })
    );
    expect(queuedHtml).toContain("queued");
    expect(queuedHtml).toContain("12.5 TH avail");

    const actionHtml = renderToStaticMarkup(
      React.createElement(TideHashRowAction, {
        deepLink: "https://tidehash.com/?ref=arcxbt#place",
        targetBidUsdThDay: 1.48,
      })
    );
    expect(actionHtml).toContain("Rent on TideHash →");
    expect(actionHtml).toContain("https://tidehash.com/?ref=arcxbt#place");
    expect(actionHtml).toContain("Bid $1.48");

    const workspaceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/ProCalculatorWorkspace.tsx"),
      "utf8"
    );
    expect(workspaceSrc).toContain('mode={isAdminSession ? "operator" : "pro"}');
    expect(workspaceSrc).toContain("<TideHashPartnerDesk");
  });

  it("logs server warning and omits raw payload when top-up checkout URL is suppressed", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      mockClient.createTopup.mockResolvedValueOnce({
        id: "top_suppressed_1",
        amount_usd: 200,
        currency: "USDC",
        network: "base",
        status: "pending",
        payment_address: "0xDirectAddress123",
        payment_amount: 200,
        payment_url: null,
        checkout_url_suppressed: true,
        suppressed_checkout_host: "pay.infinity-hash.io",
        warning:
          "Upstream checkout link (pay.infinity-hash.io) was blocked because it is not an approved TideHash checkout host.",
        expires_at: null,
      });

      const res = await postTopup(
        new NextRequest("http://localhost/api/v1/admin/tidehash/topup", {
          method: "POST",
          headers: adminHeaders({ "content-type": "application/json" }),
          body: JSON.stringify({ amount_usd: 200, currency: "USDC", network: "base" }),
        })
      );
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body.payment_url).toBeNull();
      expect(body.checkout_url_suppressed).toBe(true);
      expect(body.suppressed_checkout_host).toBe("pay.infinity-hash.io");
      expect("raw" in body).toBe(false);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0]?.[0]).toContain("pay.infinity-hash.io");
      expect(warnSpy.mock.calls[0]?.[0]).toContain("top_suppressed_1");
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("TideHashTopupInvoiceCard suppresses Infinity Hash checkout links, renders warning banner, and keeps copyable deposit address", () => {
    const suppressedHtml = renderToStaticMarkup(
      React.createElement(TideHashTopupInvoiceCard, {
        invoice: {
          id: "top_ih_ui_1",
          amount_usd: 150,
          currency: "USDC",
          network: "base",
          status: "pending",
          payment_address: "0xDirectDepositAddress999",
          payment_amount: 150,
          payment_url: "https://pay.infinity-hash.io/i/evil123",
          checkout_url_suppressed: false,
          suppressed_checkout_host: null,
          warning: null,
          expires_at: null,
          created_at: "2027-01-01T12:00:00.000Z",
        },
        onCheckSettlement: () => {},
        onDismiss: () => {},
      })
    );

    expect(suppressedHtml).not.toContain("Open TideHash Checkout");
    expect(suppressedHtml).not.toMatch(/href="[^"]*pay\.infinity-hash\.io/i);
    expect(suppressedHtml).toContain("tidehash-topup-checkout-warning");
    expect(suppressedHtml).toContain("pay.infinity-hash.io");
    expect(suppressedHtml).toContain("Infinity Hash");
    expect(suppressedHtml).toContain("0xDirectDepositAddress999");
    expect(suppressedHtml).toContain("Check Settlement");

    const serverSuppressedHtml = renderToStaticMarkup(
      React.createElement(TideHashTopupInvoiceCard, {
        invoice: {
          id: "top_ih_ui_2",
          amount_usd: 150,
          currency: "USDC",
          status: "pending",
          payment_address: "0xServerSuppressedAddr",
          payment_amount: 150,
          payment_url: null,
          checkout_url_suppressed: true,
          suppressed_checkout_host: "pay.infinity-hash.io",
          warning:
            "Upstream checkout link (pay.infinity-hash.io) was blocked because it is not an approved TideHash checkout host. Do not send funds to third-party portals like Infinity Hash.",
          expires_at: null,
          created_at: "2027-01-01T12:00:00.000Z",
        },
        onCheckSettlement: () => {},
      })
    );

    expect(serverSuppressedHtml).not.toContain("Open TideHash Checkout");
    expect(serverSuppressedHtml).not.toMatch(/href="[^"]*pay\.infinity-hash\.io/i);
    expect(serverSuppressedHtml).toContain("tidehash-topup-checkout-warning");
    expect(serverSuppressedHtml).toContain("pay.infinity-hash.io");
    expect(serverSuppressedHtml).toContain("0xServerSuppressedAddr");

    const approvedHtml = renderToStaticMarkup(
      React.createElement(TideHashTopupInvoiceCard, {
        invoice: {
          id: "top_th_ui_1",
          amount_usd: 100,
          currency: "BTC",
          status: "pending",
          payment_address: "bc1qvaliddepositaddress",
          payment_amount: 0.002,
          payment_url: "https://pay.tidehash.com/i/valid123",
          checkout_url_suppressed: false,
          suppressed_checkout_host: null,
          warning: null,
          expires_at: null,
          created_at: "2027-01-01T12:00:00.000Z",
        },
      })
    );

    expect(approvedHtml).toContain("Open TideHash Checkout");
    expect(approvedHtml).toContain('href="https://pay.tidehash.com/i/valid123"');
    expect(approvedHtml).not.toContain("tidehash-topup-checkout-warning");
  });
});
