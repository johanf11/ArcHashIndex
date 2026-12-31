import { NextRequest, NextResponse } from "next/server";
import {
  proExecutionErrorResponse,
  requireProExecutionBearer,
} from "@/lib/pro-execution-route";
import { submitProPrepaidDeposit } from "@/lib/pro-execution-server";
import { NO_STORE_HEADERS } from "@/lib/tidehash-admin-route";
import type { WalletDepositAsset } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/pro/execution/deposits
 * Submits a BTC, XBT, or USDC pre-fund TXID toward the user's capped ($500 max) prepaid balance.
 */
export async function POST(request: NextRequest) {
  const auth = await requireProExecutionBearer(request);
  if ("response" in auth) {
    return auth.response;
  }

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
  const quotedUsd = Number(body.quoted_usd);
  const expectedAssetAmount = Number(body.expected_asset_amount);
  const spotRateUsd = Number(body.spot_rate_usd ?? 1);
  const txid = typeof body.txid === "string" ? body.txid : "";

  try {
    const deposit = await submitProPrepaidDeposit({
      xbtAddress: auth.xbtAddress,
      asset,
      quotedUsd,
      expectedAssetAmount,
      spotRateUsd,
      txid,
    });
    return NextResponse.json({ deposit }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}
