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
  const queryDryRun = request.nextUrl.searchParams.get("dry_run")?.trim().toLowerCase();
  let dryRun = queryDryRun === "1" || queryDryRun === "true";
  let reason: string | undefined;

  const rawText = await request.text();
  if (rawText.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (parsed.dry_run === true || parsed.dry_run === "1" || parsed.dry_run === 1) {
          dryRun = true;
        }
        if (typeof parsed.reason === "string" && parsed.reason.trim()) {
          reason = parsed.reason.trim();
        }
      }
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body.", code: "VALIDATION_ERROR" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
  }

  try {
    const result = await getTideHashPartnerClient().cancelOrder(id, {
      dryRun,
      reason,
      idempotencyKey: getOptionalIdempotencyKey(request),
    });
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return tideHashErrorResponse(error);
  }
}
