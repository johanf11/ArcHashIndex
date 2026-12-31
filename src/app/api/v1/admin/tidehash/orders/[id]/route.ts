import { NextRequest, NextResponse } from "next/server";
import {
  NO_STORE_HEADERS,
  requireOperatorAdmin,
  tideHashErrorResponse,
} from "@/lib/tidehash-admin-route";
import { getTideHashPartnerClient } from "@/lib/tidehash-partner";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const denied = requireOperatorAdmin(request);
  if (denied) return denied;

  const { id } = await context.params;
  try {
    const order = await getTideHashPartnerClient().getOrder(id);
    return NextResponse.json(order, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return tideHashErrorResponse(error);
  }
}
