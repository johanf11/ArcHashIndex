import { NextResponse } from "next/server";
import { fetchMonthlyPricing } from "@/lib/pricing";

export const dynamic = "force-dynamic";

const CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
};

export async function GET() {
  try {
    const payload = await fetchMonthlyPricing();
    return NextResponse.json(payload, {
      status: 200,
      headers: CACHE_HEADERS,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to compute monthly pricing";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
