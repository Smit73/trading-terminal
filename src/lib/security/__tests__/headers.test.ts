import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy, buildSecurityHeaders, isMainnetNetwork } from "../headers";

describe("security headers & CSP", () => {
  it("defaults to testnet when NEXT_PUBLIC_HL_NETWORK is unset or invalid", () => {
    expect(isMainnetNetwork(undefined)).toBe(false);
    expect(isMainnetNetwork("")).toBe(false);
    expect(isMainnetNetwork("testnet")).toBe(false);
    expect(isMainnetNetwork("arbitrary")).toBe(false);
    expect(isMainnetNetwork("mainnet")).toBe(true);
    expect(isMainnetNetwork(" MAINNET ")).toBe(true);
  });

  it("locks production connect-src strictly to official Hyperliquid origins (allowing Mainnet read-only feeds on Testnet)", () => {
    const csp = buildContentSecurityPolicy({ isProduction: true, network: undefined });

    expect(csp).toContain("https://api.hyperliquid-testnet.xyz");
    expect(csp).toContain("wss://api.hyperliquid-testnet.xyz");
    expect(csp).toContain("https://api.hyperliquid.xyz");
    expect(csp).toContain("wss://api.hyperliquid.xyz");
    expect(csp).not.toContain("arbitrum");
    expect(csp).not.toContain("alchemy");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toContain("localhost");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("img-src 'self' data:");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("restricts Mainnet builds strictly to Hyperliquid Mainnet origins", () => {
    const csp = buildContentSecurityPolicy({ isProduction: true, network: "mainnet" });

    expect(csp).toContain("https://api.hyperliquid.xyz");
    expect(csp).toContain("wss://api.hyperliquid.xyz");
    expect(csp).not.toContain("hyperliquid-testnet.xyz");
  });

  it("relaxes only localhost HMR and unsafe-eval in development without upgrade-insecure-requests", () => {
    const csp = buildContentSecurityPolicy({ isProduction: false, network: "testnet" });

    expect(csp).toContain("ws://localhost:*");
    expect(csp).toContain("http://localhost:*");
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("emits core defense-in-depth HTTP headers", () => {
    const headers = buildSecurityHeaders({ isProduction: true, network: "testnet" });
    const headerMap = new Map(headers.map((h) => [h.key, h.value]));

    expect(headerMap.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headerMap.get("X-Frame-Options")).toBe("DENY");
    expect(headerMap.get("Referrer-Policy")).toBe("no-referrer");
    expect(headerMap.get("Strict-Transport-Security")).toContain("max-age=63072000");
  });
});
