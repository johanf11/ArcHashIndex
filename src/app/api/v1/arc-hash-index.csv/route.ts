import { NextRequest, NextResponse } from "next/server";
import { serializeIndexToCsv } from "@/lib/csv";
import { fetchDelayedCsvRows } from "@/lib/queries";
import { SupabaseConfigError } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const CSV_MAX_ROWS = 1344; // 14 days × 96 15-minute snapshots/day

/**
 * Public delayed 22-column (A–V) CSV feed for Google Sheets `=IMPORTDATA(...)` (xbt_blake2b).
 *
 * Raw vs. Effective Spread Assumptions:
 * - Cols L–N (`raw_breakeven_*`, `raw_arb_spread_pct_p50`): **Raw** baseline (0% fee, 100% eff — Simple Calculator).
 * - Cols O–P (`eff_breakeven_xbt_btc_p50`, `eff_breakeven_xbt_usd_p50`): generated view columns.
 *   Absent values stay blank, or use the 1.03/0.75 helper only when the stored value is missing. Never coerced to 0.
 * - Col Q (`eff_arb_spread_pct_p50`): **Effective** all-in spread (3.00% fee, 75.00% eff — Advanced Calculator).
 * - Col R (`regime_signal`): derived from `eff_arb_spread_pct_p50` vs. ±15% buffer.
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const rawLimit = searchParams.get("limit");
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : CSV_MAX_ROWS;
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), CSV_MAX_ROWS)
      : CSV_MAX_ROWS;

    const rawOrder = searchParams.get("order")?.toLowerCase();
    const order: "asc" | "desc" = rawOrder === "asc" ? "asc" : "desc";

    const rows = await fetchDelayedCsvRows({ limit, order });
    const csv = serializeIndexToCsv(rows);

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="arc-hash-index.csv"',
        "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof SupabaseConfigError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : "Failed to generate arc-hash-index CSV";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
