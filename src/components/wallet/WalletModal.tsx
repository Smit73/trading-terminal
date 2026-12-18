"use client";

import { useMemo } from "react";
import { useConnect, useConnectors } from "wagmi";
import { CloseIcon, ShieldCheckIcon, WalletIcon } from "@/components/icons/Icons";
import { validateWalletIconDataUri } from "@/lib/wallet/eip6963";

interface WalletModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Custom dark-mode EIP-6963 wallet connection modal (Rabby, MetaMask, Coinbase Wallet, Phantom).
 *
 * Security invariants:
 * - Zero WalletConnect / RainbowKit external dependencies or remote network calls.
 * - Wallet icons render strictly inside `<img>` elements after passing `validateWalletIconDataUri`
 *   (strict `data:image/` allowlist), preventing SVG script execution / XSS.
 */
export function WalletModal({ open, onClose }: WalletModalProps) {
  const connectors = useConnectors();
  const { mutate: connect, isPending, error, reset } = useConnect();

  const discoveredConnectors = useMemo(() => {
    const specificEip6963 = connectors.filter((c) => c.id !== "injected");
    if (specificEip6963.length > 0) {
      return specificEip6963;
    }
    return connectors;
  }, [connectors]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallet-modal-title"
      onClick={() => {
        reset();
        onClose();
      }}
    >
      <div
        className="w-full max-w-sm rounded-xl border border-[#1f2738] bg-[#0d1118] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#1a2130] px-4 py-3">
          <h2 id="wallet-modal-title" className="text-sm font-semibold text-[#eef2f8]">
            Connect Wallet
          </h2>
          <button
            type="button"
            onClick={() => {
              reset();
              onClose();
            }}
            className="rounded-md p-1 text-[#7d8799] transition hover:bg-[#161c28] hover:text-[#eef2f8]"
            aria-label="Close wallet modal"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2 p-4">
          {discoveredConnectors.length === 0 ? (
            <div className="rounded-lg border border-[#1c2333] bg-[#0a0d13] p-4 text-center text-xs text-[#8a94a6]">
              No EIP-6963 browser wallet detected. Install Rabby, MetaMask, Coinbase Wallet, or
              Phantom to sign non-custodial Hyperliquid actions.
            </div>
          ) : (
            discoveredConnectors.map((connector) => {
              const safeIconUri = validateWalletIconDataUri(connector.icon);
              return (
                <button
                  key={connector.uid}
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    connect(
                      { connector },
                      {
                        onSuccess: () => {
                          onClose();
                        },
                      },
                    );
                  }}
                  className="flex w-full items-center justify-between rounded-lg border border-[#1d2536] bg-[#111622] px-3.5 py-2.5 text-left transition hover:border-[#2e3a54] hover:bg-[#151c2b] disabled:opacity-50"
                >
                  <div className="flex items-center gap-3">
                    {safeIconUri ? (
                      /* eslint-disable-next-line @next/next/no-img-element -- Security invariant: EIP-6963 data:image/ icons must render strictly in native <img> tags */
                      <img
                        src={safeIconUri}
                        alt=""
                        width={24}
                        height={24}
                        className="h-6 w-6 rounded-md object-contain"
                      />
                    ) : (
                      <div className="flex h-6 w-6 items-center justify-center rounded-md bg-[#1a2234] text-[#8a94a6]">
                        <WalletIcon className="h-4 w-4" />
                      </div>
                    )}
                    <span className="text-sm font-medium text-[#eef2f8]">{connector.name}</span>
                  </div>
                  <span className="text-[11px] text-[#7d8799]">
                    {connector.id === "injected" ? "Injected" : "EIP-6963"}
                  </span>
                </button>
              );
            })
          )}

          {error ? (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error.message}
            </div>
          ) : null}

          <div className="flex items-start gap-2 rounded-lg border border-[#182030] bg-[#0a0d13] px-3 py-2.5 text-[11px] leading-relaxed text-[#7d8799]">
            <ShieldCheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>
              Non-custodial client-side signing only. Zero private keys are persisted or sent to any
              backend.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
