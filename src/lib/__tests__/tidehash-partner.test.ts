import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildTideHashMarketplaceUrl,
  TIDEHASH_MARKETPLACE_URL,
} from "@/lib/mrr-links";
import {
  buildListingDeepLink,
} from "@/lib/pro-queries";
import {
  findSettledTopupLedgerEntry,
  generateIdempotencyKey,
  normalizeLedgerEntries,
  parseRetryAfterSeconds,
  resetTideHashAuthCircuitBreaker,
  TideHashPartnerClient,
  TideHashPartnerConfigError,
  TideHashPartnerError,
  TideHashValidationError,
  validateIdempotencyKey,
} from "@/lib/tidehash-partner";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("TideHash referral links", () => {
  it("defaults to ?ref=arcxbt#place and supports custom overrides", () => {
    expect(TIDEHASH_MARKETPLACE_URL).toBe("https://tidehash.com/?ref=arcxbt#place");
    expect(buildTideHashMarketplaceUrl()).toBe("https://tidehash.com/?ref=arcxbt#place");
    expect(buildTideHashMarketplaceUrl(null)).toBe("https://tidehash.com/?ref=arcxbt#place");
    expect(buildTideHashMarketplaceUrl("?ref=custom42")).toBe(
      "https://tidehash.com/?ref=custom42#place"
    );
    expect(buildListingDeepLink("tidehash", "order-0")).toBe(
      "https://tidehash.com/?ref=arcxbt#place"
    );
  });
});

describe("TideHashPartnerClient", () => {
  beforeEach(() => {
    resetTideHashAuthCircuitBreaker();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetTideHashAuthCircuitBreaker();
  });

  it("throws TideHashPartnerConfigError when API key is missing and blocks browser usage", () => {
    const prevKey = process.env.TIDEHASH_PARTNER_API_KEY;
    delete process.env.TIDEHASH_PARTNER_API_KEY;
    try {
      expect(() => new TideHashPartnerClient()).toThrow(TideHashPartnerConfigError);
    } finally {
      if (prevKey !== undefined) process.env.TIDEHASH_PARTNER_API_KEY = prevKey;
    }

    vi.stubGlobal("window", {});
    expect(() => new TideHashPartnerClient({ apiKey: "test-key" })).toThrow(/SECURITY VIOLATION/);
  });

  it("validates Idempotency-Key length, whitespace, and control chars", () => {
    const generated = generateIdempotencyKey("order");
    expect(generated.length).toBeLessThanOrEqual(128);
    expect(generated).not.toMatch(/\s/);
    expect(validateIdempotencyKey(generated)).toBe(generated);

    expect(() => validateIdempotencyKey("")).toThrow(TideHashValidationError);
    expect(() => validateIdempotencyKey("has space")).toThrow(TideHashValidationError);
    expect(() => validateIdempotencyKey("a".repeat(129))).toThrow(TideHashValidationError);
    expect(() => validateIdempotencyKey("bad\nkey")).toThrow(TideHashValidationError);
  });

  it("sends X-API-Key header on market/account reads and normalizes responses", async () => {
    const seen: Array<{ url: string; method: string; apiKey: string | null }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seen.push({ url, method: init?.method ?? "GET", apiKey: headers.get("X-API-Key") });

      if (url.endsWith("/api/v1/stats")) {
        return jsonResponse({ capacity_ths: 200, allocated_ths: 180, available_ths: 20 });
      }
      if (url.endsWith("/api/v1/pricing")) {
        return jsonResponse({ min_bid_usd_th_day: 1.5, min_order_usd: 10, btc_usd: 50000, orders_open: true });
      }
      if (url.endsWith("/api/v1/orderbook")) {
        return jsonResponse({
          base_price_usd_th_day: 1.5,
          available_ths: 20,
          capacity_ths: 200,
          bids: [{ price_usd_th_day: 1.8, speed_ths: 100, state: "running" }],
        });
      }
      if (url.endsWith("/api/v1/balance")) {
        return jsonResponse({ balance_usd: 420.5, daily_cap_usd: 500, daily_spent_usd: 120 });
      }
      if (url.includes("/api/v1/ledger")) {
        return jsonResponse({
          entries: [{ id: "e1", type: "order", amount_usd: -50, balance_after_usd: 420.5, order_id: "ord_1" }],
        });
      }
      if (url.includes("/api/v1/referrals")) {
        return jsonResponse({
          code: "arcxbt",
          clicks: 120,
          signups: 14,
          orders_count: 9,
          referred_volume_usd: 1850,
          commission_earned_usd: 55.5,
          pending_usd: 12.0,
          paid_usd: 43.5,
        });
      }
      if (url.endsWith("/api/v1/status")) {
        return jsonResponse({ ok: true, status: "operational", orders_open: true });
      }
      return jsonResponse({}, 404);
    });

    const client = new TideHashPartnerClient({ apiKey: "th_secret_123", fetchImpl });
    const [stats, pricing, orderbook, status, balance, ledger, referrals] = await Promise.all([
      client.getStats(),
      client.getPricing(),
      client.getOrderbook(),
      client.getStatus(),
      client.getBalance(),
      client.getLedger({ limit: 10 }),
      client.getReferrals(),
    ]);

    expect(stats.available_ths).toBe(20);
    expect(pricing.orders_open).toBe(true);
    expect(orderbook.bids).toHaveLength(1);
    expect(status.ok).toBe(true);
    expect(balance.balance_usd).toBe(420.5);
    expect(balance.daily_remaining_usd).toBe(380);
    expect(ledger[0].order_id).toBe("ord_1");
    expect(referrals.code).toBe("arcxbt");
    expect(referrals.referral_url).toBe("https://tidehash.com/?ref=arcxbt#place");
    expect(referrals.commission_earned_usd).toBe(55.5);
    expect(seen.every((s) => s.apiKey === "th_secret_123")).toBe(true);
  });

  it("enforces allowedScopes locally before making network calls", async () => {
    const fetchImpl = vi.fn();
    const client = new TideHashPartnerClient({
      apiKey: "th_market_only",
      allowedScopes: ["market"],
      fetchImpl,
    });

    await expect(client.getBalance()).rejects.toMatchObject({
      status: 403,
      code: "SCOPE_DENIED",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("handles 402 insufficient balance, 403 daily cap/forbidden, and 409 idempotency conflict without retrying", async () => {
    const mkClient = (resp: Response) => {
      const fetchImpl = vi.fn(async () => resp.clone());
      return {
        fetchImpl,
        client: new TideHashPartnerClient({
          apiKey: "th_secret_xyz",
          fetchImpl,
          nowImpl: () => Date.parse("2026-12-30T14:22:00.000Z"),
        }),
      };
    };

    const c402 = mkClient(jsonResponse({ error: "Insufficient prepaid balance" }, 402));
    await expect(
      c402.client.createOrder({ price_usd_th_day: 2.0, speed_ths: 50 }, { idempotencyKey: "k-402" })
    ).rejects.toMatchObject({
      status: 402,
      code: "INSUFFICIENT_BALANCE",
      idempotencyKey: "k-402",
    });
    expect(c402.fetchImpl).toHaveBeenCalledTimes(1);

    const c403Cap = mkClient(
      jsonResponse({ error: "Daily $500 spend cap exceeded for this partner key" }, 403)
    );
    await expect(
      c403Cap.client.createOrder({ price_usd_th_day: 2.0, speed_ths: 100 })
    ).rejects.toMatchObject({
      status: 403,
      code: "DAILY_CAP_REACHED",
      dailyCapResetUtc: "2026-12-31T00:00:00.000Z",
    });
    expect(c403Cap.fetchImpl).toHaveBeenCalledTimes(1);

    const c403Other = mkClient(jsonResponse({ error: "Missing balance:topup permission" }, 403));
    await expect(c403Other.client.createTopup({ amount_usd: 100 })).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN",
      dailyCapResetUtc: null,
    });
    expect(c403Other.fetchImpl).toHaveBeenCalledTimes(1);

    const c409 = mkClient(
      jsonResponse({ error: "Idempotency key already used with different payload" }, 409)
    );
    await expect(
      c409.client.createOrder({ price_usd_th_day: 2.0, speed_ths: 50 }, { idempotencyKey: "dup-key-1" })
    ).rejects.toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_CONFLICT",
      idempotencyKey: "dup-key-1",
    });
    expect(c409.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries 429 honoring Retry-After seconds and HTTP-date, then throws when exhausted or delay exceeds cap", async () => {
    const nowMs = Date.parse("2026-12-30T12:00:00.000Z");
    expect(parseRetryAfterSeconds("2", nowMs)).toBe(2);
    expect(parseRetryAfterSeconds("Wed, 30 Dec 2026 12:00:03 GMT", nowMs)).toBe(3);

    const slept: number[] = [];
    let attempt = 0;
    const fetchImpl = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        return jsonResponse({ error: "Too many requests" }, 429, { "Retry-After": "1" });
      }
      if (attempt === 2) {
        return jsonResponse({ error: "Too many requests" }, 429, {
          "Retry-After": "Wed, 30 Dec 2026 12:00:02 GMT",
        });
      }
      return jsonResponse({ capacity_ths: 250 });
    });

    const client = new TideHashPartnerClient({
      apiKey: "th_secret_429",
      fetchImpl,
      sleepImpl: async (ms) => {
        slept.push(ms);
      },
      nowImpl: () => nowMs,
      maxRateLimitRetries: 2,
      maxRetryDelayMs: 5000,
    });

    const stats = await client.getStats();
    expect(stats.capacity_ths).toBe(250);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(slept).toEqual([1000, 2000]);

    // Delay exceeds cap -> fails immediately without sleeping
    const longSleep = vi.fn(async () => {});
    const fetchLong = vi.fn(async () =>
      jsonResponse({ error: "Rate limited" }, 429, { "Retry-After": "60" })
    );
    const cappedClient = new TideHashPartnerClient({
      apiKey: "th_secret_429",
      fetchImpl: fetchLong,
      sleepImpl: longSleep,
      maxRetryDelayMs: 5000,
    });
    await expect(cappedClient.getStats()).rejects.toMatchObject({
      status: 429,
      code: "RATE_LIMITED",
      retryAfterSeconds: 60,
    });
    expect(longSleep).not.toHaveBeenCalled();
  });

  it("opens auth circuit breaker after 5 401 failures and never retries 401 or leaks API key", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: "Invalid key th_super_secret" }, 401)
    );
    const client = new TideHashPartnerClient({
      apiKey: "th_super_secret",
      fetchImpl,
      nowImpl: () => Date.parse("2026-12-30T12:00:00.000Z"),
    });

    for (let i = 0; i < 5; i++) {
      try {
        await client.getStats();
        expect.unreachable("should throw 401");
      } catch (err) {
        expect(err).toBeInstanceOf(TideHashPartnerError);
        const e = err as TideHashPartnerError;
        expect(e.status).toBe(401);
        expect(e.code).toBe("UNAUTHORIZED");
        expect(e.message).not.toContain("th_super_secret");
        expect(JSON.stringify(e.details)).not.toContain("th_super_secret");
      }
    }
    expect(fetchImpl).toHaveBeenCalledTimes(5);

    // 6th call blocked locally without hitting fetchImpl
    await expect(client.getStats()).rejects.toMatchObject({
      status: 503,
      code: "AUTH_CIRCUIT_OPEN",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });

  it("handles sold-out queued / bid_too_low orders, extend, and dry_run=1 cancel previews", async () => {
    const requests: Array<{ url: string; method: string; idempotencyKey: string | null; body: unknown }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      requests.push({
        url,
        method: init?.method ?? "GET",
        idempotencyKey: headers.get("Idempotency-Key"),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });

      if (init?.method === "POST" && url.endsWith("/api/v1/orders")) {
        return jsonResponse({
          id: "ord_queued_1",
          state: "queued",
          price_usd_th_day: 1.5,
          speed_ths: 100,
          queue_position: 3,
          status_reason: "Capacity sold out; queued until next slot frees up",
        });
      }
      if (url.endsWith("/api/v1/orders")) {
        return jsonResponse({
          orders: [
            { id: "ord_low", state: "bid_too_low", price_usd_th_day: 0.9, speed_ths: 40 },
            { id: "ord_run", state: "running", price_usd_th_day: 2.1, speed_ths: 60 },
          ],
        });
      }
      if (url.endsWith("/api/v1/orders/ord_queued_1")) {
        return jsonResponse({ id: "ord_queued_1", state: "queued", speed_ths: 100 });
      }
      if (url.endsWith("/api/v1/orders/ord_queued_1/extend")) {
        return jsonResponse({ id: "ord_queued_1", state: "queued", paid_th_days: 200 });
      }
      if (url.includes("/api/v1/orders/ord_queued_1/cancel?dry_run=1")) {
        return jsonResponse({
          order_id: "ord_queued_1",
          dry_run: true,
          refundable_usd: 42.75,
          remaining_th_days: 28.5,
          fee_usd: 0,
        });
      }
      if (url.endsWith("/api/v1/orders/ord_queued_1/cancel")) {
        return jsonResponse({
          order_id: "ord_queued_1",
          dry_run: false,
          refundable_usd: 42.75,
          state: "cancelled",
        });
      }
      if (url.endsWith("/api/v1/balance/topup")) {
        return jsonResponse(
          {
            ok: true,
            invoice_id: "VRes6SMjhp95geFQZwdXUc",
            checkout_url: "https://pay.infinity-hash.io/i/VRes6SMjhp95geFQZwdXUc",
            amount_cents: 15000,
            amount_usd: 150,
            pay_method: "BTC",
            status: "New",
            created_at: "2027-01-01T15:30:00Z",
          },
          201
        );
      }
      return jsonResponse({}, 404);
    });

    const client = new TideHashPartnerClient({ apiKey: "th_secret_orders", fetchImpl });

    const created = await client.createOrder({ price_usd_th_day: 1.5, speed_ths: 100 });
    expect(created.state).toBe("queued");
    expect(created.queue_position).toBe(3);

    const list = await client.listOrders();
    expect(list.map((o) => o.state)).toEqual(["bid_too_low", "running"]);

    const single = await client.getOrder("ord_queued_1");
    expect(single.id).toBe("ord_queued_1");

    const extended = await client.extendOrder("ord_queued_1", { add_hours: 24 });
    expect(extended.paid_th_days).toBe(200);

    const preview = await client.cancelOrder("ord_queued_1", { dryRun: true });
    expect(preview.dry_run).toBe(true);
    expect(preview.refundable_usd).toBe(42.75);

    const cancelled = await client.cancelOrder("ord_queued_1", { reason: "done" });
    expect(cancelled.dry_run).toBe(false);
    expect(cancelled.state).toBe("cancelled");

    const topup = await client.createTopup({ amount_usd: 150, pay_method: "BTC" });
    expect(topup.id).toBe("VRes6SMjhp95geFQZwdXUc");
    expect(topup.invoice_id).toBe("VRes6SMjhp95geFQZwdXUc");

    const orderPostRequests = requests.filter(
      (r) => r.method === "POST" && !r.url.endsWith("/api/v1/balance/topup")
    );
    expect(orderPostRequests).toHaveLength(4);
    for (const req of orderPostRequests) {
      expect(req.idempotencyKey).toBeTruthy();
      expect(req.idempotencyKey!.length).toBeLessThanOrEqual(128);
      expect(req.idempotencyKey).not.toMatch(/\s/);
    }
    const topupRequest = requests.find((r) => r.url.endsWith("/api/v1/balance/topup"));
    expect(topupRequest).toBeDefined();
    expect(topupRequest!.idempotencyKey).toBeNull();
    expect(topupRequest!.body).toEqual({ amount_cents: 15000, pay_method: "BTC" });
    expect(requests.some((r) => r.url.endsWith("/cancel?dry_run=1"))).toBe(true);
    expect(requests.some((r) => r.url.endsWith("/cancel"))).toBe(true);
  });

  it("automatically attaches the arcxbt partner referral code on createOrder payloads", async () => {
    let sentBody: Record<string, unknown> | null = null;
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sentBody = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      return jsonResponse({ id: "ord_ref_1", state: "queued", price_usd_th_day: 1.01, speed_ths: 100 });
    });

    const client = new TideHashPartnerClient({ apiKey: "th_secret_ref", fetchImpl });
    await client.createOrder({ price_usd_th_day: 1.01, speed_ths: 100, duration_hours: 24 });

    expect(sentBody).toMatchObject({
      price_usd_th_day: 1.01,
      speed_ths: 100,
      duration_hours: 24,
      referral_code: "arcxbt",
    });
  });

  it("sends confirmed { amount_cents, pay_method } top-up payload, parses TideHash 201 response, allows pay.infinity-hash.io, and omits raw", async () => {
    let sentBody: unknown = null;
    let sentIdempotencyHeader: string | null = null;
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      sentIdempotencyHeader = headers.get("Idempotency-Key");
      sentBody = init?.body ? JSON.parse(String(init.body)) : null;
      return jsonResponse(
        {
          ok: true,
          invoice_id: "VRes6SMjhp95geFQZwdXUc",
          checkout_url: "https://pay.infinity-hash.io/i/VRes6SMjhp95geFQZwdXUc",
          amount_cents: 10000,
          amount_usd: 100,
          pay_method: "BTC",
          status: "New",
          created_at: "2027-01-01T15:30:00Z",
          internal_debug: "must-not-leak",
        },
        201
      );
    });

    const client = new TideHashPartnerClient({ apiKey: "th_secret_topup", fetchImpl });
    const topup = await client.createTopup({
      amount_cents: 10000,
      amount_usd: 999,
      pay_method: "BTC",
    });

    expect(sentBody).toEqual({ amount_cents: 10000, pay_method: "BTC" });
    expect(sentIdempotencyHeader).toBeNull();
    expect(topup.id).toBe("VRes6SMjhp95geFQZwdXUc");
    expect(topup.invoice_id).toBe("VRes6SMjhp95geFQZwdXUc");
    expect(topup.amount_cents).toBe(10000);
    expect(topup.amount_usd).toBe(100);
    expect(topup.pay_method).toBe("BTC");
    expect(topup.currency).toBe("BTC");
    expect(topup.status).toBe("New");
    expect(topup.payment_address).toBeNull();
    expect(topup.payment_amount).toBeNull();
    expect(topup.payment_url).toBe("https://pay.infinity-hash.io/i/VRes6SMjhp95geFQZwdXUc");
    expect(topup.checkout_url).toBe("https://pay.infinity-hash.io/i/VRes6SMjhp95geFQZwdXUc");
    expect(topup.checkout_url_suppressed).toBe(false);
    expect(topup.suppressed_checkout_host).toBeNull();
    expect(topup.warning).toBeNull();
    expect(topup.created_at).toBe("2027-01-01T15:30:00Z");
    expect(topup.expires_at).toBe("2027-01-01T16:30:00.000Z");
    expect(topup.expires_at_estimated).toBe(true);
    expect("raw" in topup).toBe(false);
  });

  it("validates top-up pay_method (rejects USDC) and amount bounds ($5-$100,000) before making network calls", async () => {
    const fetchImpl = vi.fn();
    const client = new TideHashPartnerClient({ apiKey: "th_secret_topup", fetchImpl });

    await expect(client.createTopup({ amount_usd: 100, pay_method: "USDC" })).rejects.toThrow(
      TideHashValidationError
    );
    await expect(client.createTopup({ amount_usd: 100, currency: "USDC" })).rejects.toThrow(
      /USDC is not supported/i
    );
    await expect(client.createTopup({ amount_usd: 4.99, pay_method: "BTC" })).rejects.toThrow(
      TideHashValidationError
    );
    await expect(client.createTopup({ amount_cents: 499, pay_method: "XBT" })).rejects.toThrow(
      TideHashValidationError
    );
    await expect(
      client.createTopup({ amount_cents: 10_000_001, pay_method: "BTC" })
    ).rejects.toThrow(TideHashValidationError);
    await expect(
      client.createTopup({ amount_usd: 100_000.01, pay_method: "XBT-CHAIN" })
    ).rejects.toThrow(TideHashValidationError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("suppresses unallowlisted checkout URLs in createTopup and omits raw payload", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        {
          ok: true,
          invoice_id: "inv_evil_1",
          checkout_url: "https://evil.example/i/123",
          amount_cents: 25000,
          amount_usd: 250,
          pay_method: "XBT",
          status: "New",
          created_at: "2027-01-01T15:30:00Z",
          internal_debug: "must-not-leak",
        },
        201
      )
    );

    const client = new TideHashPartnerClient({ apiKey: "th_secret_topup", fetchImpl });
    const topup = await client.createTopup({
      amount_usd: 250,
      pay_method: "XBT",
    });

    expect(topup.invoice_id).toBe("inv_evil_1");
    expect(topup.amount_cents).toBe(25000);
    expect(topup.amount_usd).toBe(250);
    expect(topup.pay_method).toBe("XBT");
    expect(topup.payment_url).toBeNull();
    expect(topup.checkout_url).toBeNull();
    expect(topup.checkout_url_suppressed).toBe(true);
    expect(topup.suppressed_checkout_host).toBe("evil.example");
    expect(topup.warning).toBeTruthy();
    expect(topup.warning).toContain("evil.example");
    expect("raw" in topup).toBe(false);
  });

  it("matches settled partner top-up entries in normalized TideHash ledger responses", () => {
    const entries = normalizeLedgerEntries({
      entries: [
        {
          id: "led_1",
          kind: "order_debit",
          amount_cents: -5000,
          balance_after_cents: 5000,
          ref_type: "order",
          ref_id: "ord_123",
          created_at: "2027-01-01T15:45:00Z",
        },
        {
          id: "led_2",
          kind: "topup",
          amount_cents: 10000,
          balance_after_cents: 10000,
          ref_type: "partner_topup",
          ref_id: "VRes6SMjhp95geFQZwdXUc",
          created_at: "2027-01-01T15:40:00Z",
        },
      ],
    });

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      kind: "order_debit",
      amount_usd: -50,
      order_id: "ord_123",
    });
    const matched = findSettledTopupLedgerEntry(entries, "VRes6SMjhp95geFQZwdXUc");
    expect(matched).toMatchObject({
      id: "led_2",
      kind: "topup",
      ref_type: "partner_topup",
      ref_id: "VRes6SMjhp95geFQZwdXUc",
      amount_usd: 100,
    });
    expect(findSettledTopupLedgerEntry(entries, "unknown_inv")).toBeNull();
  });
});
