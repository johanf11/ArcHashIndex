import { NextRequest, NextResponse } from "next/server";
import {
  getOptionalIdempotencyKey,
  NO_STORE_HEADERS,
  requireOperatorAdmin,
  tideHashErrorResponse,
} from "@/lib/tidehash-admin-route";
import { getTideHashPartnerClient } from "@/lib/tidehash-partner";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const denied = requireOperatorAdmin(request);
  if (denied) return denied;

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected object");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body. Expected { amount_usd, currency? }.", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const amountUsd = Number(body.amount_usd);
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
    return NextResponse.json(
      { error: "amount_usd must be a positive finite number.", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const currency = typeof body.currency === "string" ? body.currency.trim() : undefined;
  if (currency !== undefined && (currency.length === 0 || currency.length > 16)) {
    return NextResponse.json(
      { error: "currency must be a valid short currency code (e.g. USDC, USDT, BTC, XBT).", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const network = typeof body.network === "string" ? body.network.trim() || undefined : undefined;
  const reference = typeof body.reference === "string" ? body.reference.trim() || undefined : undefined;

  try {
    const result = await getTideHashPartnerClient().createTopup(
      { amount_usd: amountUsd, currency, network, reference },
      { idempotencyKey: getOptionalIdempotencyKey(request) }
    );
    if (result.checkout_url_suppressed) {
      console.warn(
        `[tidehash/topup] Suppressed untrusted checkout URL host=${result.suppressed_checkout_host ?? "unknown"} topup_id=${result.id ?? "unknown"}`
      );
    }
    return NextResponse.json(result, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return tideHashErrorResponse(error);
  }
}
