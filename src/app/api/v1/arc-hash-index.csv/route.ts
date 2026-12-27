import { NextRequest, NextResponse } from "next/server";
import { serializeIndexToCsv } from "@/lib/csv";
import { fetchDelayedCsvRows } from "@/lib/queries";
import { SupabaseConfigError } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const CSV_MAX_ROWS = 1344; // 14 days × 96 15-minute snapshots/day

/**
 * Public delayed CSV feed for Google Sheets `=IMPORTDATA(...)` (xbt_blake2b).
 *
 * Raw vs. Effective Spread Assumptions:
 * - `arb_spread_pct_p50` (Col N) is the **Raw Spread** (0% fee, 100% efficiency),
 *   matching the Simple Calculator paper baseline on the difficulty-derived `th_per_xbt_day` (Col H) base.
 * - `arb_spread_pct_eff_p50` (Col T) is the **Effective Spread** (all-in with 3.00%
 *   checkout fee & 75.00% delivered efficiency, multiplier 1.03 / 0.75), matching
 *   the Advanced Calculator.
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
