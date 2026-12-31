import { NextRequest, NextResponse } from "next/server";
import {
  NO_STORE_HEADERS,
  requireOperatorAdmin,
  tideHashErrorResponse,
} from "@/lib/tidehash-admin-route";
import {
  buildMarketSnapshot,
  getTideHashPartnerClient,
  isTideHashPartnerConfigured,
} from "@/lib/tidehash-partner";
import { TIDEHASH_REFERRAL_CODE } from "@/lib/mrr-links";
import type { PartnerDeskOverviewPayload } from "@/lib/types";

export const dynamic = "force-dynamic";

function settledError(result: PromiseSettledResult<unknown>): string | null {
  if (result.status === "fulfilled") {
    return null;
  }
  return result.reason instanceof Error
    ? result.reason.message
    : "TideHash request failed.";
}

export async function GET(request: NextRequest) {
  const denied = requireOperatorAdmin(request);
  if (denied) return denied;

  if (!isTideHashPartnerConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        error: "TideHash Partner API is not configured (set TIDEHASH_PARTNER_API_KEY).",
        code: "TIDEHASH_NOT_CONFIGURED",
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const client = getTideHashPartnerClient();
    const referralCode = process.env.TIDEHASH_REFERRAL_CODE?.trim() || TIDEHASH_REFERRAL_CODE;

    const [balanceRes, ordersRes, referralsRes, orderbookRes, statsRes, pricingRes] =
      await Promise.allSettled([
        client.getBalance(),
        client.listOrders({ limit: 50 }),
        client.getReferrals({ code: referralCode }),
        client.getOrderbook(),
        client.getStats(),
        client.getPricing(),
      ]);

    const orderbook = orderbookRes.status === "fulfilled" ? orderbookRes.value : null;
    const stats = statsRes.status === "fulfilled" ? statsRes.value : null;
    const pricing = pricingRes.status === "fulfilled" ? pricingRes.value : null;

    const payload: PartnerDeskOverviewPayload = {
      configured: true,
      fetched_at: new Date().toISOString(),
      market: orderbook || stats || pricing ? buildMarketSnapshot(orderbook, stats, pricing) : null,
      balance: balanceRes.status === "fulfilled" ? balanceRes.value : null,
      orders: ordersRes.status === "fulfilled" ? ordersRes.value : null,
      referrals: referralsRes.status === "fulfilled" ? referralsRes.value : null,
      errors: {
        balance: settledError(balanceRes),
        orders: settledError(ordersRes),
        referrals: settledError(referralsRes),
        orderbook: settledError(orderbookRes),
        stats: settledError(statsRes),
        pricing: settledError(pricingRes),
      },
    };

    return NextResponse.json(payload, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return tideHashErrorResponse(error);
  }
}
