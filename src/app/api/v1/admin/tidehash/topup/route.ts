import { NextRequest, NextResponse } from "next/server";
import {
  NO_STORE_HEADERS,
  requireOperatorAdmin,
  tideHashErrorResponse,
} from "@/lib/tidehash-admin-route";
import {
  getTideHashPartnerClient,
  normalizeTideHashTopupPayMethod,
  resolveTideHashTopupAmount,
} from "@/lib/tidehash-partner";

export const dynamic = "force-dynamic";

function parseOptionalNumericField(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    return Number(value.trim());
  }
  return Number.NaN;
}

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
      {
        error: "Invalid JSON body. Expected { amount_cents? | amount_usd?, pay_method? }.",
        code: "VALIDATION_ERROR",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (body.pay_method !== undefined && body.pay_method !== null && typeof body.pay_method !== "string") {
    return NextResponse.json(
      {
        error: "pay_method must be a string (BTC, BTC-CHAIN, XBT, or XBT-CHAIN).",
        code: "VALIDATION_ERROR",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (
    body.pay_method === undefined &&
    body.currency !== undefined &&
    body.currency !== null &&
    typeof body.currency !== "string"
  ) {
    return NextResponse.json(
      {
        error: "currency must be a string (BTC, BTC-CHAIN, XBT, or XBT-CHAIN).",
        code: "VALIDATION_ERROR",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const rawPayMethod =
    typeof body.pay_method === "string"
      ? body.pay_method
      : typeof body.currency === "string"
        ? body.currency
        : undefined;

  try {
    const { amountCents } = resolveTideHashTopupAmount({
      amount_cents: parseOptionalNumericField(body.amount_cents),
      amount_usd: parseOptionalNumericField(body.amount_usd),
    });
    const payMethod = normalizeTideHashTopupPayMethod(rawPayMethod);

    const result = await getTideHashPartnerClient().createTopup({
      amount_cents: amountCents,
      pay_method: payMethod,
    });
    if (result.checkout_url_suppressed) {
      console.warn(
        `[tidehash/topup] Suppressed untrusted checkout URL host=${result.suppressed_checkout_host ?? "unknown"} invoice_id=${result.invoice_id ?? result.id ?? "unknown"}`
      );
    }
    return NextResponse.json(result, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return tideHashErrorResponse(error);
  }
}
