import { NextRequest, NextResponse } from "next/server";
import {
  proExecutionErrorResponse,
  requireProExecutionBearer,
} from "@/lib/pro-execution-route";
import { placeOrInvoiceProOrder } from "@/lib/pro-execution-server";
import { NO_STORE_HEADERS } from "@/lib/tidehash-admin-route";
import type { ProPaymentMode } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/pro/execution/orders
 * Dual-mode Pro order submission (strictly <= $500 max per order & 24h cap):
 * - payment_mode = 'prepaid_balance': atomically debits capped prepaid balance and dispatches immediately
 * - payment_mode = 'pay_per_order': locks an exact BTC/XBT/USDC invoice without calling TideHash until paid
 */
export async function POST(request: NextRequest) {
  const auth = await requireProExecutionBearer(request);
  if ("response" in auth) {
    return auth.response;
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body.", code: "INVALID_JSON" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const priceUsdThDay = Number(body.price_usd_th_day);
  const speedThs = Number(body.speed_ths);
  const durationHours =
    body.duration_hours !== undefined && body.duration_hours !== null
      ? Number(body.duration_hours)
      : 24;
  const poolUrl = typeof body.pool_url === "string" ? body.pool_url : undefined;
  const worker = typeof body.worker === "string" ? body.worker : undefined;
  const fillMode = body.source === "one_click" ? "one_click" : "custom";
  const paymentMode: ProPaymentMode =
    body.payment_mode === "prepaid_balance" ? "prepaid_balance" : "pay_per_order";
  const idempotencyKey = request.headers.get("idempotency-key")?.trim() || undefined;

  try {
    const result = await placeOrInvoiceProOrder({
      xbtAddress: auth.xbtAddress,
      paymentMode,
      priceUsdThDay,
      speedThs,
      durationHours,
      poolUrl,
      worker,
      fillMode,
      idempotencyKey,
    });
    return NextResponse.json(result, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}
