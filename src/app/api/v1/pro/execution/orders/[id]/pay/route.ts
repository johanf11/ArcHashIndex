import { NextRequest, NextResponse } from "next/server";
import {
  proExecutionErrorResponse,
  requireProExecutionBearer,
} from "@/lib/pro-execution-route";
import { submitProOrderInvoicePayment } from "@/lib/pro-execution-server";
import { NO_STORE_HEADERS } from "@/lib/tidehash-admin-route";
import type { WalletDepositAsset } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/pro/execution/orders/[id]/pay
 * Attaches a BTC, XBT, or USDC payment TXID to a specific unpaid order invoice owned by the user.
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

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body.", code: "INVALID_JSON" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const asset = String(body.asset ?? "").toUpperCase() as WalletDepositAsset;
  const expectedAssetAmount = Number(body.expected_asset_amount);
  const spotRateUsd = Number(body.spot_rate_usd ?? 1);
  const txid = typeof body.txid === "string" ? body.txid : "";

  try {
    const invoice = await submitProOrderInvoicePayment({
      xbtAddress: auth.xbtAddress,
      invoiceId: id,
      asset,
      expectedAssetAmount,
      spotRateUsd,
      txid,
    });
    return NextResponse.json({ invoice }, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}
