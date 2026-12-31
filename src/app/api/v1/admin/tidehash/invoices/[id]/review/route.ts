import { NextRequest, NextResponse } from "next/server";
import { proExecutionErrorResponse } from "@/lib/pro-execution-route";
import { reviewAdminOrderInvoice } from "@/lib/pro-execution-server";
import { NO_STORE_HEADERS, requireOperatorAdmin } from "@/lib/tidehash-admin-route";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/admin/tidehash/invoices/[id]/review
 * Operator-only review action:
 * - verify_and_dispatch: verifies BTC/XBT/USDC payment and atomically dispatches the exact locked order to TideHash
 * - reject: marks an invalid/unpaid invoice rejected
 * - mark_refunded: marks a cancelled order's direct refund as sent to the user's XBT address
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const denied = requireOperatorAdmin(request);
  if (denied) return denied;

  const { id } = await context.params;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body.", code: "INVALID_JSON" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const decision = body.decision;
  if (
    decision !== "verify_and_dispatch" &&
    decision !== "reject" &&
    decision !== "mark_refunded"
  ) {
    return NextResponse.json(
      {
        error: "decision must be 'verify_and_dispatch', 'reject', or 'mark_refunded'.",
        code: "INVALID_DECISION",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const note = typeof body.note === "string" ? body.note : undefined;

  try {
    const result = await reviewAdminOrderInvoice({
      invoiceId: id,
      decision,
      note,
    });
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}
