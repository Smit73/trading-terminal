import type { AbstractViemLocalAccount } from "@nktkas/hyperliquid/signing";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

/** Protocol-level expiration window appended via `valid_until` on `approveAgent` (`24h`). */
export const SESSION_AGENT_TTL_MS = 24 * 60 * 60 * 1000;

/** Prefix used in `approveAgent` `agentName` (must be `<= 16` chars before `valid_until`). */
export const SESSION_AGENT_NAME_PREFIX = "perpsui";

/** Non-sensitive public metadata safe to display in React UI / Zustand state. */
export interface PublicSessionAgentMetadata {
  agentAddress: `0x${string}`;
  agentName: string;
  expiresAtMs: number;
  ownerAddress: `0x${string}`;
}

interface InternalAgentRecord {
  account: PrivateKeyAccount;
  metadata: PublicSessionAgentMetadata;
}

type SessionChangeListener = (active: PublicSessionAgentMetadata | null) => void;

/**
 * Ephemeral in-memory Session Agent manager.
 *
 * Security invariants:
 * 1. Private key material lives strictly inside `PrivateKeyAccount` closures in JS memory —
 *    never written to `localStorage`, `sessionStorage`, cookies, IndexedDB, React state,
 *    Zustand stores, or console logs.
 * 2. Every generated address is permanently added to `retiredAddresses` upon wipe/replacement
 *    so a deregistered or previously used agent address can NEVER be reused (preventing
 *    Hyperliquid nonce-pruning replay risks).
 * 3. Must be wiped immediately on reload, wallet disconnect, or `onAccountsChanged`.
 */
export class EphemeralSessionAgentManager {
  private pending: InternalAgentRecord | null = null;
  private active: InternalAgentRecord | null = null;
  private readonly retiredAddresses = new Set<string>();
  private readonly listeners = new Set<SessionChangeListener>();

  /** Subscribes to public activation/wipe notifications (never exposes key material). */
  subscribe(listener: SessionChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(nowMs: number = Date.now()): void {
    const publicMeta = this.getActiveMetadata(nowMs);
    for (const listener of this.listeners) {
      listener(publicMeta);
    }
  }

  private retireRecord(record: InternalAgentRecord | null): void {
    if (record !== null) {
      this.retiredAddresses.add(record.metadata.agentAddress.toLowerCase());
    }
  }

  /**
   * Generates a brand-new ephemeral keypair strictly in JS memory for a specific connected
   * main wallet address, returning only public metadata for explicit UI confirmation prior
   * to main-wallet `approveAgent` signing.
   */
  preparePendingSession(
    ownerAddress: `0x${string}`,
    nowMs: number = Date.now(),
  ): PublicSessionAgentMetadata {
    this.retireRecord(this.pending);
    this.pending = null;

    let account = privateKeyToAccount(generatePrivateKey());
    // Defense-in-depth guarantee: never reuse any address generated earlier in this runtime.
    let attempts = 0;
    while (this.retiredAddresses.has(account.address.toLowerCase()) && attempts < 10) {
      account = privateKeyToAccount(generatePrivateKey());
      attempts += 1;
    }

    const expiresAtMs = nowMs + SESSION_AGENT_TTL_MS;
    const metadata: PublicSessionAgentMetadata = {
      agentAddress: account.address,
      agentName: `${SESSION_AGENT_NAME_PREFIX} valid_until ${String(expiresAtMs)}`,
      expiresAtMs,
      ownerAddress: ownerAddress.toLowerCase() as `0x${string}`,
    };

    this.pending = { account, metadata };
    return { ...metadata };
  }

  /**
   * Promotes the prepared in-memory agent to active ONLY after main-wallet `approveAgent`
   * confirms on Hyperliquid, retiring any previously active session keypair.
   */
  activatePendingSession(
    expectedAgentAddress: `0x${string}`,
    expectedOwnerAddress: `0x${string}`,
    nowMs: number = Date.now(),
  ): PublicSessionAgentMetadata {
    if (this.pending === null) {
      throw new Error("No prepared session agent available to activate.");
    }
    if (
      this.pending.metadata.agentAddress.toLowerCase() !== expectedAgentAddress.toLowerCase() ||
      this.pending.metadata.ownerAddress.toLowerCase() !== expectedOwnerAddress.toLowerCase()
    ) {
      this.wipeAll();
      throw new Error("Session agent mismatch during activation; wiped for safety.");
    }

    const activatedRecord = this.pending;
    this.retireRecord(this.active);
    this.active = activatedRecord;
    this.pending = null;
    this.emit(nowMs);
    return { ...activatedRecord.metadata };
  }

  /** Cancels an unapproved pending keypair and retires its address immediately. */
  discardPendingSession(): void {
    this.retireRecord(this.pending);
    this.pending = null;
  }

  /**
   * Returns public metadata of the active session agent, or `null` if inactive or expired.
   * Automatically wipes expired sessions on read.
   */
  getActiveMetadata(nowMs: number = Date.now()): PublicSessionAgentMetadata | null {
    if (this.active === null) {
      return null;
    }
    if (nowMs >= this.active.metadata.expiresAtMs) {
      this.wipeAll();
      return null;
    }
    return { ...this.active.metadata };
  }

  /**
   * Returns the in-memory `AbstractViemLocalAccount` signer for `ExchangeClient` when active
   * and owned by `connectedAddress`; returns `null` otherwise.
   */
  getActiveSignerForOwner(
    connectedAddress: `0x${string}` | undefined,
    nowMs: number = Date.now(),
  ): AbstractViemLocalAccount | null {
    if (!connectedAddress || this.active === null) {
      return null;
    }
    if (nowMs >= this.active.metadata.expiresAtMs) {
      this.wipeAll();
      return null;
    }
    if (this.active.metadata.ownerAddress.toLowerCase() !== connectedAddress.toLowerCase()) {
      this.wipeAll();
      return null;
    }

    const account = this.active.account;
    return {
      address: account.address,
      signTypedData: async (params) => {
        return account.signTypedData({
          domain: params.domain,
          types: params.types,
          primaryType: params.primaryType,
          message: params.message,
        });
      },
    };
  }

  /** Returns true when an address has been retired and cannot be reused. */
  isAddressRetired(address: string): boolean {
    return this.retiredAddresses.has(address.toLowerCase());
  }

  /**
   * Immediately purges active and pending in-memory keypairs and retires their addresses.
   * Must be invoked on wallet disconnect, `onAccountsChanged`, manual logout, and page unload.
   */
  wipeAll(): void {
    const hadActive = this.active !== null;
    this.retireRecord(this.pending);
    this.retireRecord(this.active);
    this.pending = null;
    this.active = null;
    if (hadActive) {
      this.emit();
    }
  }
}

/** Singleton browser-memory session agent manager. */
export const sessionAgentManager = new EphemeralSessionAgentManager();
