"use client";

import { useState } from "react";
import { CloseIcon, ShieldCheckIcon, ZapIcon } from "@/components/icons/Icons";
import { useTradingExecution } from "@/hooks/useTradingExecution";
import { sessionAgentManager } from "@/lib/wallet/session-agent";
import { useSessionStore } from "@/stores/session-store";
import { useTicketStore } from "@/stores/ticket-store";

/**
 * Explicit confirmation dialog displayed before prompting the user's main wallet for
 * `approveAgent`. Shows the exact generated ephemeral agent address and 24h expiry.
 */
export function AgentApprovalModal() {
  const pendingSession = useSessionStore((s) => s.pendingSession);
  const isApproving = useSessionStore((s) => s.isApprovingAgent);
  const execution = useTradingExecution();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!pendingSession) {
    return null;
  }

  const expiryFormatted = new Date(pendingSession.expiresAtMs).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const handleClose = () => {
    if (isApproving) return;
    sessionAgentManager.discardPendingSession();
    useSessionStore.getState().setPendingSession(null);
    setErrorMessage(null);
  };

  const handleApprove = async () => {
    setErrorMessage(null);
    useSessionStore.getState().setApprovingAgent(true);
    try {
      await execution.approveSessionAgent({ metadata: pendingSession });
      useSessionStore.getState().setPendingSession(null);
      useTicketStore
        .getState()
        .pushAlert("success", "1-Click Session enabled in memory for this tab (24h TTL).");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Agent approval failed.";
      setErrorMessage(msg);
    } finally {
      useSessionStore.getState().setApprovingAgent(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="agent-modal-title"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-[#1f2738] bg-[#0d1118] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#1a2130] px-4 py-3">
          <div className="flex items-center gap-2">
            <ZapIcon className="h-4 w-4 text-emerald-400" />
            <h2 id="agent-modal-title" className="text-sm font-semibold text-[#eef2f8]">
              Enable 1-Click Session Trading
            </h2>
          </div>
          <button
            type="button"
            disabled={isApproving}
            onClick={handleClose}
            className="rounded-md p-1 text-[#7d8799] transition hover:bg-[#161c28] hover:text-[#eef2f8] disabled:opacity-40"
            aria-label="Close session approval modal"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4 text-xs">
          <p className="leading-relaxed text-[#9ca6b8]">
            Sign once with your main wallet to authorize a temporary in-memory Hyperliquid agent
            wallet for popup-free orders, cancels, and leverage updates.
          </p>

          <div className="space-y-2 rounded-lg border border-[#1b2334] bg-[#090c12] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#7d8799]">Ephemeral Agent Address</span>
              <span className="font-mono-num text-[11px] text-[#eef2f8]">
                {pendingSession.agentAddress}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#7d8799]">Protocol Expiry (`valid_until`)</span>
              <span className="font-mono-num text-[#eef2f8]">{expiryFormatted} (24h)</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#7d8799]">Permissions</span>
              <span className="text-emerald-400">Trade &amp; Cancel Only (No Withdrawals)</span>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg border border-[#182030] bg-[#0a0d13] px-3 py-2 text-[11px] leading-relaxed text-[#7d8799]">
            <ShieldCheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>
              Keypair exists strictly in JS memory—never saved to storage or logs, wiped immediately
              on reload, disconnect, or account change, and never reused.
            </span>
          </div>

          {errorMessage ? (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-300">
              {errorMessage}
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={isApproving}
              onClick={handleClose}
              className="rounded-lg border border-[#222b3d] px-3.5 py-2 font-medium text-[#9ca6b8] transition hover:bg-[#141a26] hover:text-[#eef2f8] disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isApproving}
              onClick={() => void handleApprove()}
              className="rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-[#06120d] transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {isApproving ? "Confirm in Main Wallet..." : "Approve Session Agent"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
