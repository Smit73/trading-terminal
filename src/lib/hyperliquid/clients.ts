import {
  ExchangeClient,
  HttpTransport,
  InfoClient,
  SubscriptionClient,
  WebSocketTransport,
} from "@nktkas/hyperliquid";
import type { AbstractWallet } from "@nktkas/hyperliquid/signing";
import { getHyperliquidConfig, type HyperliquidNetwork } from "./config";

/**
 * Default L1 action expiration deadline window (`60s`).
 * Prevents stale signed orders/cancels from executing after temporary network stalls.
 */
export const L1_ACTION_EXPIRES_AFTER_MS = 60_000;

const NETWORK_ENDPOINTS: Record<
  HyperliquidNetwork,
  { isTestnet: boolean; httpUrl: string; wsUrl: string }
> = {
  testnet: {
    isTestnet: true,
    httpUrl: "https://api.hyperliquid-testnet.xyz",
    wsUrl: "wss://api.hyperliquid-testnet.xyz/ws",
  },
  mainnet: {
    isTestnet: false,
    httpUrl: "https://api.hyperliquid.xyz",
    wsUrl: "wss://api.hyperliquid.xyz/ws",
  },
};

const httpTransports: Partial<Record<HyperliquidNetwork, HttpTransport>> = {};
const infoClients: Partial<Record<HyperliquidNetwork, InfoClient>> = {};
const wsTransports: Partial<Record<HyperliquidNetwork, WebSocketTransport>> = {};
const subscriptionClients: Partial<Record<HyperliquidNetwork, SubscriptionClient>> = {};

/**
 * Returns true when the terminal is running in Testnet execution mode while inspecting
 * live Mainnet market data strictly in read-only view mode.
 */
export function isReadOnlyMainnetDataMode(
  executionNetwork: HyperliquidNetwork,
  marketDataSource: HyperliquidNetwork,
): boolean {
  return executionNetwork === "testnet" && marketDataSource === "mainnet";
}

/**
 * Returns an isolated `HttpTransport` for the requested Hyperliquid network (defaults to
 * the configured execution network, which is Testnet unless `NEXT_PUBLIC_HL_NETWORK=mainnet`).
 */
export function getHttpTransport(network?: HyperliquidNetwork): HttpTransport {
  const target = network ?? getHyperliquidConfig().network;
  let transport = httpTransports[target];
  if (!transport) {
    const endpoint = NETWORK_ENDPOINTS[target];
    transport = new HttpTransport({
      isTestnet: endpoint.isTestnet,
      apiUrl: endpoint.httpUrl,
      timeout: 15_000,
    });
    httpTransports[target] = transport;
  }
  return transport;
}

/** Returns an isolated read-only `InfoClient` for the requested Hyperliquid network. */
export function getInfoClient(network?: HyperliquidNetwork): InfoClient {
  const target = network ?? getHyperliquidConfig().network;
  let client = infoClients[target];
  if (!client) {
    client = new InfoClient({
      transport: getHttpTransport(target),
    });
    infoClients[target] = client;
  }
  return client;
}

/**
 * Returns a browser-only isolated `WebSocketTransport` (`resubscribe: true`) lazily created
 * per network so Mainnet sockets are never opened unless the user enables Mainnet viewing.
 */
export function getWebSocketTransport(network?: HyperliquidNetwork): WebSocketTransport {
  if (typeof window === "undefined") {
    throw new Error("WebSocketTransport is browser-only and cannot be instantiated during SSR.");
  }
  const target = network ?? getHyperliquidConfig().network;
  let transport = wsTransports[target];
  if (!transport) {
    const endpoint = NETWORK_ENDPOINTS[target];
    transport = new WebSocketTransport({
      isTestnet: endpoint.isTestnet,
      url: endpoint.wsUrl,
      resubscribe: true,
      timeout: 15_000,
    });
    wsTransports[target] = transport;
  }
  return transport;
}

/** Returns a browser-only isolated `SubscriptionClient` for the requested Hyperliquid network. */
export function getSubscriptionClient(network?: HyperliquidNetwork): SubscriptionClient {
  const target = network ?? getHyperliquidConfig().network;
  let client = subscriptionClients[target];
  if (!client) {
    client = new SubscriptionClient({
      transport: getWebSocketTransport(target),
    });
    subscriptionClients[target] = client;
  }
  return client;
}

/**
 * Creates an `ExchangeClient` for supported L1 trading actions (`order`, `cancel`, `updateLeverage`)
 * strictly pinned to the configured execution network (NEVER the read-only market-data view source)
 * with an automatic `expiresAfter` deadline (`Date.now() + 60_000`).
 */
export function createL1ExchangeClient(wallet: AbstractWallet): ExchangeClient {
  const executionNetwork = getHyperliquidConfig().network;
  return new ExchangeClient({
    transport: getHttpTransport(executionNetwork),
    wallet,
    defaultExpiresAfter: () => Date.now() + L1_ACTION_EXPIRES_AFTER_MS,
  });
}

/**
 * Creates an `ExchangeClient` bound strictly to the user's connected **main wallet** on the
 * configured execution network for user-signed EIP-712 actions (`approveAgent`, `approveBuilderFee`).
 */
export function createMainWalletExchangeClient(wallet: AbstractWallet): ExchangeClient {
  const executionNetwork = getHyperliquidConfig().network;
  return new ExchangeClient({
    transport: getHttpTransport(executionNetwork),
    wallet,
  });
}
