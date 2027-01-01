import { NextRequest, NextResponse } from "next/server";
import {
  NO_STORE_HEADERS,
  requireOperatorAdmin,
  tideHashErrorResponse,
} from "@/lib/tidehash-admin-route";
import {
  findSettledTopupLedgerEntry,
  getTideHashPartnerClient,
} from "@/lib/tidehash-partner";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const denied = requireOperatorAdmin(request);
  if (denied) return denied;

  const invoiceId = request.nextUrl.searchParams.get("invoice_id")?.trim() || null;

  try {
    const client = getTideHashPartnerClient();
    if (!invoiceId) {
      const balance = await client.getBalance();
      return NextResponse.json(balance, { status: 200, headers: NO_STORE_HEADERS });
    }

    const [balance, ledgerEntries] = await Promise.all([
      client.getBalance(),
      client.getLedger({ limit: 50 }),
    ]);
    const settledEntry = findSettledTopupLedgerEntry(ledgerEntries, invoiceId);

    return NextResponse.json(
      {
        ...balance,
        topup_settlement: {
          invoice_id: invoiceId,
          settled: Boolean(settledEntry),
          entry: settledEntry,
        },
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return tideHashErrorResponse(error);
  }
}
