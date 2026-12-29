import { NextRequest, NextResponse } from "next/server";
import { CHAIN_ID } from "@/lib/constants";
import { fetchMonthlyPricing, resolveDynamicPassTierForSats } from "@/lib/pricing";
import {
  extractPaidSatsToAddress,
  fetchXbtTransaction,
  getConfiguredXbtTreasuryAddress,
  grantOrExtendProSubscription,
  normalizeTxid,
  PaymentConflictError,
} from "@/lib/pro-payments";
import { fetchLiveProIndex, normalizeXbtAddress } from "@/lib/pro-queries";
import { SupabaseAdminConfigError } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
};

export async function POST(request: NextRequest) {
  let body: { xbt_address?: unknown; txid?: unknown } | null = null;
  try {
    body = (await request.json()) as { xbt_address?: unknown; txid?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body. Expected { \"xbt_address\": \"...\", \"txid\": \"...\" }." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const address = normalizeXbtAddress(
    typeof body?.xbt_address === "string" ? body.xbt_address : null
  );
  if (!address) {
    return NextResponse.json(
      { error: "Please provide a valid public XBT wallet address (8–128 alphanumeric characters)." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const txid = normalizeTxid(typeof body?.txid === "string" ? body.txid : null);
  if (!txid) {
    return NextResponse.json(
      { error: "Please provide a valid 64-character hexadecimal XBT transaction ID (TXID)." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const treasuryAddress = getConfiguredXbtTreasuryAddress();
  if (!treasuryAddress) {
    return NextResponse.json(
      {
        error:
          "On-chain XBT treasury payment address is not configured yet. Please check back once live payments are enabled.",
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const [tx, pricing] = await Promise.all([
      fetchXbtTransaction(txid),
      fetchMonthlyPricing(),
    ]);
    if (!tx) {
      return NextResponse.json(
        {
          error:
            "Transaction not found on the XBT (Blake2b) chain yet. Wait a moment for mempool propagation and try again.",
        },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const paidSats = extractPaidSatsToAddress(tx, treasuryAddress);
    const pass = resolveDynamicPassTierForSats(paidSats, pricing.tiers);
    if (!pass) {
      const minSats = Math.min(...pricing.tiers.map((p) => p.price_sats));
      return NextResponse.json(
        {
          error:
            paidSats > 0
              ? `Transaction sent ${paidSats.toLocaleString("en-US")} XBT sats to the treasury, which is below the ${minSats.toLocaleString("en-US")} XBT sat minimum for a 1-Month Pass.`
              : "No output in this transaction pays the ArcXBT treasury address.",
          paid_sats: paidSats,
          min_required_sats: minSats,
          pass_options: pricing.tiers,
        },
        { status: 402, headers: NO_STORE_HEADERS }
      );
    }

    const { subscription, alreadyClaimed } = await grantOrExtendProSubscription({
      xbtAddress: address,
      paymentTxid: txid,
      pass,
    });

    const live = await fetchLiveProIndex(subscription);

    return NextResponse.json(
      {
        authorized: true,
        chain_id: CHAIN_ID,
        subscription,
        live,
        payment: {
          txid,
          paid_sats: paidSats,
          duration_days: pass.duration_days,
          pass_label: pass.label,
          already_claimed: alreadyClaimed,
        },
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    if (error instanceof PaymentConflictError) {
      return NextResponse.json(
        { error: error.message },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }
    if (error instanceof SupabaseAdminConfigError) {
      return NextResponse.json(
        { error: error.message },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }
    const message = error instanceof Error ? error.message : "Failed to verify XBT payment";
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE_HEADERS });
  }
}
