import { create } from "zustand";
import type { PublicSessionAgentMetadata } from "@/lib/wallet/session-agent";

interface SessionState {
  /** Public metadata of the active in-memory agent wallet (NEVER contains private keys). */
  activeSession: PublicSessionAgentMetadata | null;
  /** Public metadata awaiting explicit main-wallet `approveAgent` confirmation in modal. */
  pendingSession: PublicSessionAgentMetadata | null;
  isApprovingAgent: boolean;
  setActiveSession: (session: PublicSessionAgentMetadata | null) => void;
  setPendingSession: (session: PublicSessionAgentMetadata | null) => void;
  setApprovingAgent: (approving: boolean) => void;
  clearSessionState: () => void;
}

/**
 * Stores strictly non-sensitive public Session Agent UI state (`agentAddress`, `expiresAtMs`).
 * All private key material remains isolated inside `sessionAgentManager` in JS memory.
 */
export const useSessionStore = create<SessionState>((set) => ({
  activeSession: null,
  pendingSession: null,
  isApprovingAgent: false,

  setActiveSession: (activeSession) => set({ activeSession }),
  setPendingSession: (pendingSession) => set({ pendingSession }),
  setApprovingAgent: (isApprovingAgent) => set({ isApprovingAgent }),
  clearSessionState: () =>
    set({
      activeSession: null,
      pendingSession: null,
      isApprovingAgent: false,
    }),
}));
