import type { Metadata } from "next";
import { ProCalculatorWorkspace } from "@/components/ProCalculatorWorkspace";
import { DEFAULT_GOOGLE_SHEET_URL, DEFAULT_SITE_URL } from "@/lib/constants";
import { fetchDashboardData } from "@/lib/queries";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pro Hash Arbitrage Calculator — Arc Hash Index (XBT/Blake2b)",
  description:
    "Wallet-gated Pro Hash Arbitrage Calculator for Bitcoin XBT (Blake2b). Verify a public XBT address for live P10–P90 rates or model on delayed P50.",
};

export default async function CalculatorPage() {
  const data = await fetchDashboardData();
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? DEFAULT_SITE_URL).replace(/\/+$/, "");
  const googleSheetUrl = process.env.NEXT_PUBLIC_GOOGLE_SHEET_URL ?? DEFAULT_GOOGLE_SHEET_URL;

  return (
    <ProCalculatorWorkspace
      initialDelayed={data.latest}
      isPreview={data.isPreview}
      siteUrl={siteUrl}
      googleSheetUrl={googleSheetUrl}
    />
  );
}
