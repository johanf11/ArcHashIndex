import { NextRequest, NextResponse } from "next/server";
import {
  NO_STORE_HEADERS,
  parseOptionalPositiveInt,
  requireOperatorAdmin,
  tideHashErrorResponse,
} from "@/lib/tidehash-admin-route";
import { getTideHashPartnerClient } from "@/lib/tidehash-partner";
import { TIDEHASH_REFERRAL_CODE } from "@/lib/mrr-links";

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

  const configuredCode = process.env.TIDEHASH_REFERRAL_CODE?.trim() || TIDEHASH_REFERRAL_CODE;
  const code = request.nextUrl.searchParams.get("code")?.trim() || configuredCode;
  const range = request.nextUrl.searchParams.get("range")?.trim() || undefined;

  try {
    const referrals = await getTideHashPartnerClient().getReferrals({
      code,
      range,
      limit: limitRes.value,
    });
    return NextResponse.json(referrals, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return tideHashErrorResponse(error);
  }
}
