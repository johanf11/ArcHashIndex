import { NextResponse } from "next/server";
import { fetchLatestDailyTicker } from "@/lib/queries";
import { SupabaseConfigError } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const ticker = await fetchLatestDailyTicker();
    if (!ticker) {
      return NextResponse.json(
        { error: "No daily ticker available yet for xbt_blake2b." },
        { status: 404 }
      );
    }

    return NextResponse.json(ticker, {
      status: 200,
      headers: {
        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
      },
    });
  } catch (error) {
    if (error instanceof SupabaseConfigError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : "Failed to load daily ticker";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
