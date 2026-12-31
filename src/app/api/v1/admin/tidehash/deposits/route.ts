import { NextRequest, NextResponse } from "next/server";
import { proExecutionErrorResponse } from "@/lib/pro-execution-route";
import { listAdminPrepaidDeposits } from "@/lib/pro-execution-server";
import { NO_STORE_HEADERS, requireOperatorAdmin } from "@/lib/tidehash-admin-route";
import type { ProDepositStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/admin/tidehash/deposits?status=all|pending|credited|rejected
 * Operator-only list of Pro user capped prepaid balance deposits ($500 max).
 */
export async function GET(request: NextRequest) {
  const denied = requireOperatorAdmin(request);
  if (denied) return denied;

  const rawStatus = (request.nextUrl.searchParams.get("status") ?? "all").toLowerCase();
  const statusFilter =
    rawStatus === "pending" || rawStatus === "credited" || rawStatus === "rejected"
      ? (rawStatus as ProDepositStatus)
      : "all";

  try {
    const result = await listAdminPrepaidDeposits(statusFilter);
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}
