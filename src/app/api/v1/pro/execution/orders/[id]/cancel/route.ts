import { NextRequest, NextResponse } from "next/server";
import {
  proExecutionErrorResponse,
  requireProExecutionBearer,
} from "@/lib/pro-execution-route";
import { cancelProExecutionOrder } from "@/lib/pro-execution-server";
import { NO_STORE_HEADERS } from "@/lib/tidehash-admin-route";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/pro/execution/orders/[id]/cancel?dry_run=1
 * Cancels an unpaid order invoice locally OR previews/confirms cancel of a dispatched TideHash order.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireProExecutionBearer(request);
  if ("response" in auth) {
    return auth.response;
  }

  const { id } = await context.params;
  const dryRunParam = request.nextUrl.searchParams.get("dry_run");
  const dryRun = dryRunParam === "1" || dryRunParam === "true";

  let reason: string | undefined;
  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (typeof body?.reason === "string") {
      reason = body.reason;
    }
  } catch {
    // Optional body
  }

  const idempotencyKey = request.headers.get("idempotency-key")?.trim() || undefined;

  try {
    const result = await cancelProExecutionOrder({
      xbtAddress: auth.xbtAddress,
      orderOrInvoiceId: id,
      dryRun,
      reason,
      idempotencyKey,
    });
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}
