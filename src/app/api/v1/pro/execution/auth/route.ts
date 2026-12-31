import { NextRequest, NextResponse } from "next/server";
import { proExecutionErrorResponse } from "@/lib/pro-execution-route";
import {
  getProExecutionAccountStatus,
  setupOrUnlockProExecutionAccount,
} from "@/lib/pro-execution-server";
import { NO_STORE_HEADERS } from "@/lib/tidehash-admin-route";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const xbtAddress = request.nextUrl.searchParams.get("xbt_address") ?? "";
  try {
    const status = await getProExecutionAccountStatus(xbtAddress);
    return NextResponse.json(status, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected object");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body.", code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const xbtAddress = typeof body.xbt_address === "string" ? body.xbt_address : "";
  const passphrase = typeof body.passphrase === "string" ? body.passphrase : "";
  const mode = body.mode === "setup" ? "setup" : "unlock";

  try {
    const session = await setupOrUnlockProExecutionAccount({
      xbtAddress,
      passphrase,
      mode,
    });
    return NextResponse.json(
      {
        token: session.token,
        expires_at: session.expires_at,
        created: session.created,
      },
      { status: session.created ? 201 : 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}
