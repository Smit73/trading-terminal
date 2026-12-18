import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "perps-ui | Hyperliquid Perpetuals Terminal",
  description: "Non-custodial perpetual futures trading frontend on Hyperliquid (Testnet default).",
};

/**
 * Root App Router layout enforcing dark terminal canvas and metadata.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#090b0f] text-[#eef2f8] antialiased">{children}</body>
    </html>
  );
}
