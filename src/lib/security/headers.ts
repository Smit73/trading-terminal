/**
 * Resolves whether the application is explicitly targeting Hyperliquid Mainnet.
 * Defaults to Testnet for every unset or non-"mainnet" value to uphold the
 * Testnet-first safety invariant.
 */
export function isMainnetNetwork(rawNetwork: string | undefined): boolean {
  return rawNetwork?.trim().toLowerCase() === "mainnet";
}

/**
 * Builds the strict Content-Security-Policy header value for `perps-ui`.
 *
 * Security guarantees:
 * - Locks `connect-src` strictly to `'self'` plus official Hyperliquid HTTP/WS origins:
 *   Testnet (`api.hyperliquid-testnet.xyz`) and Mainnet (`api.hyperliquid.xyz`) so the
 *   terminal can default to Testnet trading while optionally offering Read-Only Mainnet
 *   Market Data viewing—without ever permitting external EVM RPCs or third-party hosts.
 * - Blocks third-party RPC polling, inline `<object>`, framing, and base-URI hijacking.
 * - Keeps `img-src` restricted to `'self'` and `data:` so validated EIP-6963 `data:image/`
 *   icons render strictly inside `<img>` tags without remote asset leaks.
 * - Relaxes only localhost HMR and `'unsafe-eval'` outside production so `next dev`
 *   operates with zero console errors.
 */
export function buildContentSecurityPolicy(options: {
  isProduction: boolean;
  network: string | undefined;
}): string {
  const mainnet = isMainnetNetwork(options.network);

  // Mainnet builds only need Mainnet origins; Testnet builds allow Testnet plus official
  // Mainnet origins strictly for Read-Only Mainnet Market Data viewing.
  const hlConnectOrigins = mainnet
    ? ["https://api.hyperliquid.xyz", "wss://api.hyperliquid.xyz"]
    : [
        "https://api.hyperliquid-testnet.xyz",
        "wss://api.hyperliquid-testnet.xyz",
        "https://api.hyperliquid.xyz",
        "wss://api.hyperliquid.xyz",
      ];

  const devConnectOrigins = options.isProduction
    ? []
    : ["http://localhost:*", "http://127.0.0.1:*", "ws://localhost:*", "ws://127.0.0.1:*"];

  const scriptSrc = options.isProduction
    ? ["'self'", "'unsafe-inline'"]
    : ["'self'", "'unsafe-inline'", "'unsafe-eval'"];

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${["'self'", ...hlConnectOrigins, ...devConnectOrigins].join(" ")}`,
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    ...(options.isProduction ? ["upgrade-insecure-requests"] : []),
  ];

  return directives.join("; ");
}

/**
 * Builds the full HTTP security header list applied to all routes.
 */
export function buildSecurityHeaders(options: {
  isProduction: boolean;
  network: string | undefined;
}): Array<{ key: string; value: string }> {
  const headers: Array<{ key: string; value: string }> = [
    {
      key: "Content-Security-Policy",
      value: buildContentSecurityPolicy(options),
    },
    {
      key: "X-Content-Type-Options",
      value: "nosniff",
    },
    {
      key: "X-Frame-Options",
      value: "DENY",
    },
    {
      key: "Referrer-Policy",
      value: "no-referrer",
    },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
    {
      key: "Cross-Origin-Opener-Policy",
      value: "same-origin",
    },
    {
      key: "Cross-Origin-Resource-Policy",
      value: "same-origin",
    },
  ];

  if (options.isProduction) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains",
    });
  }

  return headers;
}
