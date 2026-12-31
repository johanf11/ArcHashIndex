import { NextRequest, NextResponse } from "next/server";
import {
  getOptionalIdempotencyKey,
  NO_STORE_HEADERS,
  requireOperatorAdmin,
  tideHashErrorResponse,
} from "@/lib/tidehash-admin-route";
import { getTideHashPartnerClient } from "@/lib/tidehash-partner";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const denied = requireOperatorAdmin(request);
  if (denied) return denied;

  const { id } = await context.params;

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
        error: "Invalid JSON body. Expected { add_hours?, add_th_days?, amount_usd? }.",
        code: "VALIDATION_ERROR",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const addHours = body.add_hours !== undefined ? Number(body.add_hours) : undefined;
  const addThDays = body.add_th_days !== undefined ? Number(body.add_th_days) : undefined;
  const amountUsd = body.amount_usd !== undefined ? Number(body.amount_usd) : undefined;

  if (addHours !== undefined && (!Number.isFinite(addHours) || addHours <= 0)) {
    return NextResponse.json(
      { error: "add_hours must be a positive number.", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (addThDays !== undefined && (!Number.isFinite(addThDays) || addThDays <= 0)) {
    return NextResponse.json(
      { error: "add_th_days must be a positive number.", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (amountUsd !== undefined && (!Number.isFinite(amountUsd) || amountUsd <= 0)) {
    return NextResponse.json(
      { error: "amount_usd must be a positive number.", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (addHours === undefined && addThDays === undefined && amountUsd === undefined) {
    return NextResponse.json(
      {
        error: "Provide at least one positive extension field: add_hours, add_th_days, or amount_usd.",
        code: "VALIDATION_ERROR",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const order = await getTideHashPartnerClient().extendOrder(
      id,
      {
        ...(addHours !== undefined ? { add_hours: addHours } : {}),
        ...(addThDays !== undefined ? { add_th_days: addThDays } : {}),
        ...(amountUsd !== undefined ? { amount_usd: amountUsd } : {}),
      },
      { idempotencyKey: getOptionalIdempotencyKey(request) }
    );
    return NextResponse.json(order, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return tideHashErrorResponse(error);
  }
}
