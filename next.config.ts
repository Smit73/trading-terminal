import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  async headers() {
    const isProduction = process.env.NODE_ENV === "production";
    const network = process.env.NEXT_PUBLIC_HL_NETWORK;

    return [
      {
        source: "/(.*)",
        headers: buildSecurityHeaders({ isProduction, network }),
      },
    ];
  },
};

export default nextConfig;
