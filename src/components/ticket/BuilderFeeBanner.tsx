"use client";

import { useState } from "react";
import { ShieldCheckIcon } from "@/components/icons/Icons";
import { useTradingExecution } from "@/hooks/useTradingExecution";
import type { BuilderConfig } from "@/lib/hyperliquid/builder";
import { useAccountStore } from "@/stores/account-store";
import { useTicketStore } from "@/stores/ticket-store";

interface BuilderFeeBannerProps {
  builderConfig: BuilderConfig;
}

/**
 * Non-blocking 1-click Builder Fee Approval banner displayed ONLY when a valid builder
 * address is configured, connected wallet != builder address, and `info.maxBuilderFee`
 * is below the configured fee. Explicitly displays exact builder address and fee rate
 * prior to main-wallet `approveBuilderFee` signing.
 */
export function BuilderFeeBanner({ builderConfig }: BuilderFeeBannerProps) {
  const execution = useTradingExecution();
  const [isApproving, setIsApproving] = useState(false);

  const handleApprove = async () => {
    setIsApproving(true);
    try {
      const approved = await execution.approveBuilderFee({
        builderAddress: builderConfig.address,
        feeTenthsBps: builderConfig.feeTenthsBps,
        maxFeeRatePercent: builderConfig.maxFeeRatePercent,
      });
      useAccountStore.getState().setApprovedMaxBuilderFee(approved);
      useTicketStore
        .getState()
        .pushAlert(
          "success",
          `Approved builder fee up to ${builderConfig.maxFeeRatePercent} for ${builderConfig.address.slice(0, 6)}...${builderConfig.address.slice(-4)}.`,
        );
    } catch (err: unknown) {
      useTicketStore
        .getState()
        .pushAlert(
          "warning",
          err instanceof Error ? err.message : "Builder fee approval was not completed.",
          true,
        );
    } finally {
      setIsApproving(false);
    }
  };

  return (
    <div className="rounded-lg border border-sky-500/30 bg-sky-500/8 p-2.5 text-[11px]">
      <div className="flex items-start gap-2">
        <ShieldCheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium text-[#eef2f8]">
            Optional Builder Fee ({builderConfig.maxFeeRatePercent})
          </p>
          <p className="break-all font-mono-num text-[10px] text-[#8a94a6]">
            Builder: {builderConfig.address}
          </p>
          <p className="text-[10px] leading-snug text-[#7d8799]">
            Signed once by your main wallet. Orders remain unblocked and submit without builder fees
            if skipped.
          </p>
          <button
            type="button"
            disabled={isApproving}
            onClick={() => void handleApprove()}
            className="mt-1 rounded-md bg-sky-500/20 px-2.5 py-1 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/30 disabled:opacity-50"
          >
            {isApproving
              ? "Confirm in Main Wallet..."
              : `Approve ${builderConfig.maxFeeRatePercent} Builder Fee`}
          </button>
        </div>
      </div>
    </div>
  );
}
