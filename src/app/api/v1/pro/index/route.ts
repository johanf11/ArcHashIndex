import { NextRequest, NextResponse } from "next/server";
import {
  buildProLockedPayload,
  fetchLiveProIndex,
  normalizeXbtAddress,
  verifyAdminSecretCode,
  verifyProSubscription,
} from "@/lib/pro-queries";
import { SupabaseAdminConfigError } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
};

export async function GET(request: NextRequest) {
  const adminCode = request.headers.get("x-admin-code");
  const adminSubscription = verifyAdminSecretCode(adminCode);

  if (adminSubscription) {
    try {
      const live = await fetchLiveProIndex(adminSubscription);
      if (!live) {
        return NextResponse.json(
          { error: "No live xbt_blake2b snapshot available yet." },
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }
      return NextResponse.json(live, {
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
      const message = error instanceof Error ? error.message : "Failed to fetch live Pro index";
      return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE_HEADERS });
    }
  }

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

    const live = await fetchLiveProIndex(verification.subscription);
    if (!live) {
      return NextResponse.json(
        { error: "No live xbt_blake2b snapshot available yet." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(live, {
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
    const message = error instanceof Error ? error.message : "Failed to fetch live Pro index";
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE_HEADERS });
  }
}
