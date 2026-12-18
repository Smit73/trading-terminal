import { createConfig, custom, injected } from "wagmi";
import { arbitrum, arbitrumSepolia } from "wagmi/chains";
import { getHyperliquidConfig } from "@/lib/hyperliquid/config";

/**
 * Guard transport that explicitly blocks background HTTP RPC calls to external Arbitrum
 * endpoints so Wagmi can never violate our Hyperliquid-only `connect-src` Content Security Policy.
 *
 * All account/market data is queried strictly from Hyperliquid's `/info` API, and EIP-712
 * signatures flow directly through the user's injected EIP-6963 wallet provider.
 */
function createBlockedExternalRpcTransport() {
  return custom({
    async request({ method }) {
      throw new Error(
        `Blocked external EVM RPC request (${method}): perps-ui CSP permits only Hyperliquid endpoints and injected wallet signing.`,
      );
    },
  });
}

/**
 * Creates the minimal Wagmi configuration supporting EIP-6963 injected browser wallets
 * (Rabby, MetaMask, Coinbase Wallet, Phantom) with zero external RPC polling and zero
 * third-party modal/WalletConnect dependencies.
 */
export function createPerpsWagmiConfig() {
  const { isTestnet } = getHyperliquidConfig();
  const chains = isTestnet
    ? ([arbitrumSepolia, arbitrum] as const)
    : ([arbitrum, arbitrumSepolia] as const);

  const blockedTransport = createBlockedExternalRpcTransport();

  return createConfig({
    chains,
    connectors: [injected()],
    multiInjectedProviderDiscovery: true,
    ssr: true,
    transports: {
      [arbitrumSepolia.id]: blockedTransport,
      [arbitrum.id]: blockedTransport,
    },
  });
}
