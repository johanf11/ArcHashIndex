import { NextRequest, NextResponse } from "next/server";
import { VALID_HISTORY_RANGES } from "@/lib/constants";
import { fetchIndexHistory, isValidHistoryRange } from "@/lib/queries";
import { SupabaseConfigError } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const rawRange = request.nextUrl.searchParams.get("range")?.toLowerCase() ?? "30d";
    if (!isValidHistoryRange(rawRange)) {
      return NextResponse.json(
        {
          error: `Invalid range parameter '${rawRange}'. Expected one of: ${VALID_HISTORY_RANGES.join(", ")}.`,
        },
        { status: 400 }
      );
    }

    const history = await fetchIndexHistory(rawRange);
    return NextResponse.json(history, {
      status: 200,
      headers: {
        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
      },
    });
  } catch (error) {
    if (error instanceof SupabaseConfigError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : "Failed to load index history";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
