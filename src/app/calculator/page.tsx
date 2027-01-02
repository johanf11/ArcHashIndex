import type { Metadata } from "next";
import { ProCalculatorWorkspace } from "@/components/ProCalculatorWorkspace";
import {
  DEFAULT_PRO_GOOGLE_SHEET_URL,
  DEFAULT_SITE_URL,
  PLACEHOLDER_BTC_PAYMENT_ADDRESS,
  PLACEHOLDER_XBT_PAYMENT_ADDRESS,
} from "@/lib/constants";
import { buildMrrMarketplaceUrl } from "@/lib/mrr-links";
import { fetchMonthlyPricing } from "@/lib/pricing";
import { fetchDashboardData } from "@/lib/queries";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pro Hash Arbitrage Calculator — Arc Hash Index (XBT/Blake2b)",
  description:
    "Wallet-gated Pro Hash Arbitrage Calculator for Bitcoin XBT (Blake2b). Verify a public XBT address with an active sat pass for live P10–P90 rates.",
};

export default async function CalculatorPage() {
  const [data, initialPricing] = await Promise.all([
    fetchDashboardData(),
    fetchMonthlyPricing(),
  ]);
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? DEFAULT_SITE_URL).replace(/\/+$/, "");
  const googleSheetUrl =
    process.env.NEXT_PUBLIC_PRO_GOOGLE_SHEET_URL?.trim() ||
    process.env.NEXT_PUBLIC_GOOGLE_SHEET_URL?.trim() ||
    DEFAULT_PRO_GOOGLE_SHEET_URL;
  const xbtPaymentAddress =
    process.env.NEXT_PUBLIC_PRO_PAYMENT_XBT_ADDRESS?.trim() || PLACEHOLDER_XBT_PAYMENT_ADDRESS;
  const btcPaymentAddress =
    process.env.NEXT_PUBLIC_PRO_PAYMENT_BTC_ADDRESS?.trim() ||
    process.env.NEXT_PUBLIC_DEPOSIT_BTC_ADDRESS?.trim() ||
    PLACEHOLDER_BTC_PAYMENT_ADDRESS;
  const mrrReferralCode =
    process.env.MRR_REFERRAL_CODE?.trim() ||
    process.env.NEXT_PUBLIC_MRR_REFERRAL_PARAM?.trim() ||
    null;
  const mrrMarketplaceUrl = buildMrrMarketplaceUrl(mrrReferralCode);

  return (
    <ProCalculatorWorkspace
      initialDelayed={data.latest}
      initialSpotSummary={data.spotSummary}
      initialPricing={initialPricing}
      isPreview={data.isPreview}
      siteUrl={siteUrl}
      googleSheetUrl={googleSheetUrl}
      xbtPaymentAddress={xbtPaymentAddress}
      btcPaymentAddress={btcPaymentAddress}
      mrrMarketplaceUrl={mrrMarketplaceUrl}
      hasMrrReferral={Boolean(mrrReferralCode)}
    />
  );
}
