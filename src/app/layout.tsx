import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppProviders } from "@/components/providers/AppProviders";
import "./globals.css";

export const metadata: Metadata = {
  title: "perps-ui | Hyperliquid Perpetuals Terminal",
  description: "Non-custodial perpetual futures trading frontend on Hyperliquid (Testnet default).",
};

/**
 * Root App Router layout mounting Wagmi, Hyperliquid market/account bootstraps, and
 * dark terminal styling.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#080a0f] text-[#eef2f8] antialiased">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
