import { NextRequest, NextResponse } from "next/server";
import {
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

  const cursor = request.nextUrl.searchParams.get("cursor")?.trim() || undefined;
  const type = request.nextUrl.searchParams.get("type")?.trim() || undefined;

  try {
    const entries = await getTideHashPartnerClient().getLedger({
      limit: limitRes.value,
      offset: offsetRes.value,
      cursor,
      type,
    });
    return NextResponse.json({ entries }, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return tideHashErrorResponse(error);
  }
}
