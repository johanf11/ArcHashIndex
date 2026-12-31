import { NextRequest, NextResponse } from "next/server";
import {
  NO_STORE_HEADERS,
  requireOperatorAdmin,
  tideHashErrorResponse,
} from "@/lib/tidehash-admin-route";
import { getTideHashPartnerClient } from "@/lib/tidehash-partner";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const denied = requireOperatorAdmin(request);
  if (denied) return denied;

  try {
    const balance = await getTideHashPartnerClient().getBalance();
    return NextResponse.json(balance, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return tideHashErrorResponse(error);
  }
}
