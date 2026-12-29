import type { Metadata } from "next";
import { IBM_Plex_Mono, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plus-jakarta-sans",
  display: "swap",
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-ibm-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Arc Hash Index — Bitcoin XBT (Blake2b) Hashrate Rental Benchmark",
  description:
    "Manipulation-resistant clearing rates (P50), hashprice, capacity utilization, and public CSV feed for the Bitcoin XBT (Blake2b) hashrate rental market.",
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/favicon-dark-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/arcxbt-icon-dark.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${plusJakartaSans.variable} ${ibmPlexMono.variable}`}
    >
      <body className="min-h-screen bg-canvas font-sans text-ink antialiased transition-colors duration-150">
        {children}
      </body>
    </html>
  );
}
