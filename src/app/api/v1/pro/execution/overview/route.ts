import { NextRequest, NextResponse } from "next/server";
import {
  proExecutionErrorResponse,
  requireProExecutionBearer,
} from "@/lib/pro-execution-route";
import {
  getProExecutionOverview,
  updateProExecutionDefaults,
} from "@/lib/pro-execution-server";
import { NO_STORE_HEADERS } from "@/lib/tidehash-admin-route";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireProExecutionBearer(request);
  if ("response" in auth) return auth.response;

  try {
    const overview = await getProExecutionOverview(auth.xbtAddress);
    return NextResponse.json(overview, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireProExecutionBearer(request);
  if ("response" in auth) return auth.response;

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

  try {
    const updated = await updateProExecutionDefaults({
      xbtAddress: auth.xbtAddress,
      defaultPoolUrl: typeof body.default_pool_url === "string" ? body.default_pool_url : "",
      defaultWorker: typeof body.default_worker === "string" ? body.default_worker : "",
    });
    return NextResponse.json(updated, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return proExecutionErrorResponse(error);
  }
}
