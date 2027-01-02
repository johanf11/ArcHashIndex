import { NextRequest, NextResponse } from "next/server";
import { CHAIN_ID, type SatPassPaymentAsset } from "@/lib/constants";
import { fetchMonthlyPricing, resolveDynamicPassTierForSats } from "@/lib/pricing";
import {
  extractPaidSatsToAddress,
  fetchTransactionForAsset,
  getConfiguredTreasuryAddressForAsset,
  grantOrExtendProSubscription,
  hasSharedTreasuryAddressConflict,
  normalizeSatPassPaymentAsset,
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
  let body: { xbt_address?: unknown; txid?: unknown; payment_asset?: unknown } | null = null;
  try {
    body = (await request.json()) as {
      xbt_address?: unknown;
      txid?: unknown;
      payment_asset?: unknown;
    };
  } catch {
    return NextResponse.json(
      {
        error:
          "Invalid JSON body. Expected { \"xbt_address\": \"...\", \"txid\": \"...\", \"payment_asset\"?: \"XBT\" | \"BTC\" }.",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  let paymentAsset: SatPassPaymentAsset = "XBT";
  if (body?.payment_asset !== undefined && body?.payment_asset !== null && body?.payment_asset !== "") {
    const parsedAsset = normalizeSatPassPaymentAsset(body.payment_asset);
    if (!parsedAsset) {
      return NextResponse.json(
        { error: "Invalid payment_asset. Expected \"XBT\" or \"BTC\"." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    paymentAsset = parsedAsset;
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
      {
        error: `Please provide a valid 64-character hexadecimal ${paymentAsset} transaction ID (TXID).`,
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (paymentAsset === "BTC" && hasSharedTreasuryAddressConflict()) {
    return NextResponse.json(
      {
        error:
          "BTC treasury address cannot match the XBT treasury address. Configure a separate BTC receiving address.",
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const treasuryAddress = getConfiguredTreasuryAddressForAsset(paymentAsset);
  if (!treasuryAddress) {
    return NextResponse.json(
      {
        error:
          paymentAsset === "BTC"
            ? "On-chain BTC treasury payment address is not configured yet. Please check back or pay with XBT."
            : "On-chain XBT treasury payment address is not configured yet. Please check back once live payments are enabled.",
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const chainDisplay = paymentAsset === "BTC" ? "Bitcoin (BTC)" : "XBT (Blake2b)";

  try {
    const [tx, pricing] = await Promise.all([
      fetchTransactionForAsset(paymentAsset, txid),
      fetchMonthlyPricing(),
    ]);
    if (!tx) {
      return NextResponse.json(
        {
          error: `Transaction not found on the ${chainDisplay} chain yet. Wait a moment for mempool propagation and try again.`,
        },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const paidSats = extractPaidSatsToAddress(tx, treasuryAddress);
    const pass = resolveDynamicPassTierForSats(paidSats, pricing.tiers, paymentAsset);
    if (!pass) {
      const minSats = Math.min(
        ...pricing.tiers.map((p) => (paymentAsset === "BTC" ? p.btc_price_sats : p.price_sats))
      );
      return NextResponse.json(
        {
          error:
            paidSats > 0
              ? `Transaction sent ${paidSats.toLocaleString("en-US")} ${paymentAsset} sats to the treasury, which is below the ${minSats.toLocaleString("en-US")} ${paymentAsset} sat minimum for a 1-Month Pass.`
              : `No output in this transaction pays the ArcXBT ${paymentAsset} treasury address.`,
          payment_asset: paymentAsset,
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
      paymentAsset,
      paidSats,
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
          payment_asset: paymentAsset,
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
    const message =
      error instanceof Error ? error.message : `Failed to verify ${paymentAsset} payment`;
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE_HEADERS });
  }
}
