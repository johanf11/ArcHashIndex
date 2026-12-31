import { NextRequest, NextResponse } from "next/server";
import {
  ExecutionAuthError,
  ExecutionSchemaNotReadyError,
  requireActiveProForExecution,
  verifyExecutionSessionToken,
} from "./pro-execution-server";
import { NO_STORE_HEADERS, tideHashErrorResponse } from "./tidehash-admin-route";

export async function requireProExecutionBearer(
  request: NextRequest
): Promise<{ xbtAddress: string } | { response: NextResponse }> {
  const authHeader = request.headers.get("authorization");
  const xbtAddress = verifyExecutionSessionToken(authHeader);
  if (!xbtAddress) {
    return {
      response: NextResponse.json(
        {
          error: "Execution session locked. Unlock with your wallet passphrase to continue.",
          code: "EXECUTION_AUTH_REQUIRED",
        },
        { status: 401, headers: NO_STORE_HEADERS }
      ),
    };
  }

  try {
    await requireActiveProForExecution(xbtAddress);
  } catch (err) {
    return { response: proExecutionErrorResponse(err) };
  }

  return { xbtAddress };
}

export function proExecutionErrorResponse(error: unknown): NextResponse {
  if (error instanceof ExecutionAuthError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status, headers: NO_STORE_HEADERS }
    );
  }
  if (error instanceof ExecutionSchemaNotReadyError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status, headers: NO_STORE_HEADERS }
    );
  }
  return tideHashErrorResponse(error);
}
