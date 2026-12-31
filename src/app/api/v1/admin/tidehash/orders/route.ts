import { NextRequest, NextResponse } from "next/server";
import {
  getOptionalIdempotencyKey,
  NO_STORE_HEADERS,
  parseOptionalNonNegativeInt,
  parseOptionalPositiveInt,
  requireOperatorAdmin,
  tideHashErrorResponse,
} from "@/lib/tidehash-admin-route";
import { getTideHashPartnerClient } from "@/lib/tidehash-partner";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const denied = requireOperatorAdmin(request);
  if (denied) return denied;

  const limitRes = parseOptionalPositiveInt(
    request.nextUrl.searchParams.get("limit"),
    "limit",
    200
  );
  if (!limitRes.ok) return limitRes.response;

  const offsetRes = parseOptionalNonNegativeInt(
    request.nextUrl.searchParams.get("offset"),
    "offset"
  );
  if (!offsetRes.ok) return offsetRes.response;

  const state = request.nextUrl.searchParams.get("state")?.trim() || undefined;
  const status = request.nextUrl.searchParams.get("status")?.trim() || undefined;

  try {
    const orders = await getTideHashPartnerClient().listOrders({
      state,
      status,
      limit: limitRes.value,
      offset: offsetRes.value,
    });
    return NextResponse.json({ orders }, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return tideHashErrorResponse(error);
  }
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
        error: "Invalid JSON body. Expected { price_usd_th_day, speed_ths, ... }.",
        code: "VALIDATION_ERROR",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const priceUsdThDay = Number(body.price_usd_th_day);
  const speedThs = Number(body.speed_ths);
  if (!Number.isFinite(priceUsdThDay) || priceUsdThDay <= 0) {
    return NextResponse.json(
      { error: "price_usd_th_day must be a positive number.", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (!Number.isFinite(speedThs) || speedThs <= 0) {
    return NextResponse.json(
      { error: "speed_ths must be a positive number.", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const durationHours =
    body.duration_hours !== undefined ? Number(body.duration_hours) : undefined;
  if (durationHours !== undefined && (!Number.isFinite(durationHours) || durationHours <= 0)) {
    return NextResponse.json(
      { error: "duration_hours must be a positive number.", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const thDays = body.th_days !== undefined ? Number(body.th_days) : undefined;
  if (thDays !== undefined && (!Number.isFinite(thDays) || thDays <= 0)) {
    return NextResponse.json(
      { error: "th_days must be a positive number.", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const poolPort = body.pool_port !== undefined ? Number(body.pool_port) : undefined;
  if (poolPort !== undefined && (!Number.isInteger(poolPort) || poolPort < 1 || poolPort > 65535)) {
    return NextResponse.json(
      { error: "pool_port must be an integer between 1 and 65535.", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const order = await getTideHashPartnerClient().createOrder(
      {
        price_usd_th_day: priceUsdThDay,
        speed_ths: speedThs,
        ...(durationHours !== undefined ? { duration_hours: durationHours } : {}),
        ...(thDays !== undefined ? { th_days: thDays } : {}),
        ...(typeof body.pool_url === "string" && body.pool_url.trim()
          ? { pool_url: body.pool_url.trim() }
          : {}),
        ...(typeof body.pool_host === "string" && body.pool_host.trim()
          ? { pool_host: body.pool_host.trim() }
          : {}),
        ...(poolPort !== undefined ? { pool_port: poolPort } : {}),
        ...(typeof body.worker === "string" && body.worker.trim()
          ? { worker: body.worker.trim() }
          : {}),
        ...(typeof body.password === "string" && body.password.trim()
          ? { password: body.password.trim() }
          : {}),
        ...(typeof body.label === "string" && body.label.trim()
          ? { label: body.label.trim() }
          : {}),
      },
      { idempotencyKey: getOptionalIdempotencyKey(request) }
    );
    return NextResponse.json(order, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return tideHashErrorResponse(error);
  }
}
