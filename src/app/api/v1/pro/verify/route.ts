import { NextRequest, NextResponse } from "next/server";
import { CHAIN_ID } from "@/lib/constants";
import {
  buildProLockedPayload,
  fetchLiveProIndex,
  normalizeXbtAddress,
  verifyAdminSecretCode,
  verifyProSubscription,
  verifyTestCustomerCode,
} from "@/lib/pro-queries";
import { SupabaseAdminConfigError } from "@/lib/supabase-admin";
import type { ProLiveIndexPayload, ProVerifySuccessPayload } from "@/lib/types";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
};

export async function POST(request: NextRequest) {
  let body: { xbt_address?: unknown; admin_code?: unknown } | null = null;
  try {
    body = (await request.json()) as { xbt_address?: unknown; admin_code?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body. Expected { \"xbt_address\": \"...\" }." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const rawAdminCode = typeof body?.admin_code === "string" ? body.admin_code : null;
  const rawAddress = typeof body?.xbt_address === "string" ? body.xbt_address : null;

  // Check server-side admin secret code (accepted via explicit admin_code or directly in the unlock input)
  const adminSubscription =
    verifyAdminSecretCode(rawAdminCode) ?? verifyAdminSecretCode(rawAddress);

  if (adminSubscription) {
    let live: ProLiveIndexPayload | null = null;
    try {
      live = await fetchLiveProIndex(adminSubscription);
    } catch (error) {
      if (!(error instanceof SupabaseAdminConfigError)) {
        const message = error instanceof Error ? error.message : "Failed to fetch live Pro index";
        return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE_HEADERS });
      }
    }

    const payload: ProVerifySuccessPayload = {
      authorized: true,
      chain_id: CHAIN_ID,
      subscription: adminSubscription,
      live,
    };

    return NextResponse.json(payload, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  }

  // Check server-side Test Customer unlock code (returns a standard tier="pro" customer session)
  const testCustomerSubscription = verifyTestCustomerCode(rawAddress);
  if (testCustomerSubscription) {
    let live: ProLiveIndexPayload | null = null;
    try {
      live = await fetchLiveProIndex(testCustomerSubscription);
    } catch (error) {
      if (!(error instanceof SupabaseAdminConfigError)) {
        const message = error instanceof Error ? error.message : "Failed to fetch live Pro index";
        return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE_HEADERS });
      }
    }

    const payload: ProVerifySuccessPayload = {
      authorized: true,
      chain_id: CHAIN_ID,
      subscription: testCustomerSubscription,
      live,
    };

    return NextResponse.json(payload, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  }

  // If caller explicitly submitted admin_code and it didn't match, reject cleanly
  if (rawAdminCode !== null && rawAddress === null) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const address = normalizeXbtAddress(rawAddress);
  if (!address) {
    return NextResponse.json(
      {
        error:
          "Please provide a valid public XBT wallet address (8–128 alphanumeric characters).",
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
    const payload: ProVerifySuccessPayload = {
      authorized: true,
      chain_id: CHAIN_ID,
      subscription: verification.subscription,
      live,
    };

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
    const message = error instanceof Error ? error.message : "Failed to verify Pro wallet pass";
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE_HEADERS });
  }
}
