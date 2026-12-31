import { NextRequest, NextResponse } from "next/server";
import { proExecutionErrorResponse } from "@/lib/pro-execution-route";
import { listAdminOrderInvoices } from "@/lib/pro-execution-server";
import { NO_STORE_HEADERS, requireOperatorAdmin } from "@/lib/tidehash-admin-route";
import type { ProOrderInvoiceStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

const ALLOWED_STATUSES = new Set<string>([
  "all",
  "awaiting_payment",
  "payment_submitted",
  "dispatched",
  "cancelled",
  "rejected",
  "refunded",
]);

/**
 * GET /api/v1/admin/tidehash/invoices?status=all|payment_submitted|...
 * Operator-only list of Pro user pay-per-order invoices for 1-click verify & dispatch or refund settlement.
 */
export async function GET(request: NextRequest) {
  const denied = requireOperatorAdmin(request);
  if (denied) return denied;

  const rawStatus = (request.nextUrl.searchParams.get("status") ?? "all").toLowerCase();
  const statusFilter = (ALLOWED_STATUSES.has(rawStatus) ? rawStatus : "all") as
    | ProOrderInvoiceStatus
    | "all";

  try {
    const result = await listAdminOrderInvoices(statusFilter);
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}
