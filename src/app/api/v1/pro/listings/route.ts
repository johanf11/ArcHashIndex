import { NextRequest, NextResponse } from "next/server";
import {
  buildProLockedPayload,
  fetchProRawListings,
  normalizeXbtAddress,
  verifyAdminSecretCode,
  verifyProSubscription,
} from "@/lib/pro-queries";
import { SupabaseAdminConfigError } from "@/lib/supabase-admin";
import type { ProListingsStatusFilter } from "@/lib/types";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
};

interface ParsedListingsQuery {
  maxSats: number | null;
  status: ProListingsStatusFilter;
  limit: number;
}

function parseListingsQuery(
  searchParams: URLSearchParams
): { ok: true; value: ParsedListingsQuery } | { ok: false; error: string } {
  const rawMaxSats = searchParams.get("max_sats");
  let maxSats: number | null = null;
  if (rawMaxSats !== null && rawMaxSats.trim() !== "") {
    const parsed = Number(rawMaxSats);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return { ok: false, error: "Invalid max_sats parameter (must be a non-negative number)." };
    }
    maxSats = parsed;
  }

  const rawStatus = searchParams.get("status")?.trim().toLowerCase() ?? "available";
  if (rawStatus !== "available" && rawStatus !== "all") {
    return { ok: false, error: "Invalid status parameter (must be 'available' or 'all')." };
  }
  const status: ProListingsStatusFilter = rawStatus;

  const rawLimit = searchParams.get("limit");
  let limit = 50;
  if (rawLimit !== null && rawLimit.trim() !== "") {
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return { ok: false, error: "Invalid limit parameter (must be an integer between 1 and 100)." };
    }
    limit = Math.min(100, parsed);
  }

  return { ok: true, value: { maxSats, status, limit } };
}

export async function GET(request: NextRequest) {
  const adminCode = request.headers.get("x-admin-code");
  const adminSubscription = verifyAdminSecretCode(adminCode);

  if (!adminSubscription) {
    const rawAddress =
      request.nextUrl.searchParams.get("xbt_address") ?? request.headers.get("x-xbt-address");
    const address = normalizeXbtAddress(rawAddress);

    if (!address) {
      return NextResponse.json(
        {
          error:
            "Missing or invalid public xbt_address (pass ?xbt_address=... or x-xbt-address header).",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    try {
      const verification = await verifyProSubscription(address);
      if (verification.status !== "active") {
        return NextResponse.json(buildProLockedPayload(verification), {
          status: 403,
          headers: NO_STORE_HEADERS,
        });
      }
    } catch (error) {
      if (error instanceof SupabaseAdminConfigError) {
        return NextResponse.json(
          { error: error.message },
          { status: 503, headers: NO_STORE_HEADERS }
        );
      }
      const message = error instanceof Error ? error.message : "Failed to verify Pro subscription";
      return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE_HEADERS });
    }
  }

  const parsedQuery = parseListingsQuery(request.nextUrl.searchParams);
  if (!parsedQuery.ok) {
    return NextResponse.json(
      { error: parsedQuery.error },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const payload = await fetchProRawListings(parsedQuery.value);
    if (!payload) {
      return NextResponse.json(
        { error: "No live xbt_blake2b listings snapshot available yet." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(payload, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    if (error instanceof SupabaseAdminConfigError) {
      return NextResponse.json(
        { error: error.message },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }
    const message = error instanceof Error ? error.message : "Failed to fetch Pro raw listings";
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE_HEADERS });
  }
}
