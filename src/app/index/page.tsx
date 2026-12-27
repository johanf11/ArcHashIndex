import type { Metadata } from "next";
import { IndexDashboard } from "@/components/IndexDashboard";
import { DEFAULT_FREE_GOOGLE_SHEET_URL, DEFAULT_SITE_URL } from "@/lib/constants";
import { fetchDashboardData } from "@/lib/queries";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Arc Hash Index — XBT/Blake2b Daily Ticker & Benchmark",
  description:
    "Delayed public benchmark for Bitcoin XBT (Blake2b) rental pricing, intrinsic network yield, all-in effective cost at 85% efficiency, and Google Sheets IMPORTDATA feed.",
};

export default async function IndexPage() {
  const data = await fetchDashboardData();
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? DEFAULT_SITE_URL).replace(/\/+$/, "");
  const googleSheetUrl =
    process.env.NEXT_PUBLIC_FREE_GOOGLE_SHEET_URL?.trim() || DEFAULT_FREE_GOOGLE_SHEET_URL;

  return (
    <IndexDashboard
      initialData={data}
      siteUrl={siteUrl}
      googleSheetUrl={googleSheetUrl}
    />
  );
}
