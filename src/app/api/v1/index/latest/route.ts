import { NextResponse } from "next/server";
import { fetchLatestDelayedIndex } from "@/lib/queries";
import { SupabaseConfigError } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const latest = await fetchLatestDelayedIndex();
    if (!latest) {
      return NextResponse.json(
        { error: "No delayed xbt_blake2b index snapshot available yet." },
        { status: 404 }
      );
    }

    return NextResponse.json(latest, {
      status: 200,
      headers: {
        "Cache-Control": "public, s-maxage=120, stale-while-revalidate=300",
      },
    });
  } catch (error) {
    if (error instanceof SupabaseConfigError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : "Failed to load latest delayed index";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
