import { NextRequest, NextResponse } from "next/server";
import { proExecutionErrorResponse } from "@/lib/pro-execution-route";
import { reviewAdminPrepaidDeposit } from "@/lib/pro-execution-server";
import { NO_STORE_HEADERS, requireOperatorAdmin } from "@/lib/tidehash-admin-route";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/admin/tidehash/deposits/[id]/review
 * Operator-only approval: credits user's prepaid balance (strictly <= $500 max) or rejects.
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
  if (decision !== "credit" && decision !== "reject") {
    return NextResponse.json(
      { error: "decision must be 'credit' or 'reject'.", code: "INVALID_DECISION" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const note = typeof body.note === "string" ? body.note : undefined;

  try {
    const result = await reviewAdminPrepaidDeposit({
      depositId: id,
      decision,
      note,
    });
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}
