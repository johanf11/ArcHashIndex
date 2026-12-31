import { NextRequest, NextResponse } from "next/server";
import { verifyAdminSecretCode } from "./pro-queries";
import {
  TideHashPartnerConfigError,
  TideHashPartnerError,
  TideHashValidationError,
} from "./tidehash-partner";

export const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
};

/**
 * Strictly enforces operator-only access via `x-admin-code` verified in constant time.
 * Never accepts regular Pro `xbt_address` passes or `x-xbt-address` headers.
 * Returns a NextResponse on failure, or null when authorized.
 */
export function requireOperatorAdmin(request: NextRequest): NextResponse | null {
  const adminCode = request.headers.get("x-admin-code");
  if (!adminCode || !adminCode.trim()) {
    return NextResponse.json(
      { error: "Operator authentication required (x-admin-code header)." },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const verified = verifyAdminSecretCode(adminCode);
  if (!verified) {
    return NextResponse.json(
      { error: "Forbidden: invalid operator admin code." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  return null;
}

/**
 * Returns raw Idempotency-Key header without trimming so whitespace violations
 * are rejected cleanly by `validateIdempotencyKey` with HTTP 400.
 */
export function getOptionalIdempotencyKey(request: NextRequest): string | undefined {
  const raw = request.headers.get("idempotency-key");
  return raw === null ? undefined : raw;
}

export function tideHashErrorResponse(error: unknown): NextResponse {
  if (error instanceof TideHashPartnerConfigError) {
    return NextResponse.json(
      { error: error.message, code: "TIDEHASH_NOT_CONFIGURED" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  if (error instanceof TideHashValidationError) {
    return NextResponse.json(
      { error: error.message, code: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (error instanceof TideHashPartnerError) {
    // Map upstream 401 to 502 so client UI does not mistake a Partner key issue for a bad x-admin-code.
    const isUpstreamAuth = error.status === 401;
    const status = isUpstreamAuth
      ? 502
      : [400, 402, 403, 404, 409, 429, 503, 504].includes(error.status)
        ? error.status
        : error.status >= 400 && error.status < 600
          ? error.status
          : 502;

    const headers: Record<string, string> = { ...NO_STORE_HEADERS };
    if (status === 429 && error.retryAfterSeconds !== null) {
      headers["Retry-After"] = String(Math.max(1, Math.ceil(error.retryAfterSeconds)));
    }

    return NextResponse.json(
      {
        code: isUpstreamAuth ? "UPSTREAM_AUTH_FAILED" : error.code,
        error: error.message,
        retry_after_seconds: error.retryAfterSeconds,
        daily_cap_reset_utc: error.dailyCapResetUtc,
        idempotency_key: error.idempotencyKey,
        details: error.details,
      },
      { status, headers }
    );
  }

  return NextResponse.json(
    { error: "TideHash Partner API request failed.", code: "UPSTREAM_ERROR" },
    { status: 502, headers: NO_STORE_HEADERS }
  );
}

export function parseOptionalPositiveInt(
  raw: string | null,
  name: string,
  max: number
): { ok: true; value: number | undefined } | { ok: false; response: NextResponse } {
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: undefined };
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `Invalid ${name} parameter (expected integer 1–${max}).`, code: "VALIDATION_ERROR" },
        { status: 400, headers: NO_STORE_HEADERS }
      ),
    };
  }
  return { ok: true, value: parsed };
}

export function parseOptionalNonNegativeInt(
  raw: string | null,
  name: string
): { ok: true; value: number | undefined } | { ok: false; response: NextResponse } {
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: undefined };
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `Invalid ${name} parameter (expected non-negative integer).`, code: "VALIDATION_ERROR" },
        { status: 400, headers: NO_STORE_HEADERS }
      ),
    };
  }
  return { ok: true, value: parsed };
}
