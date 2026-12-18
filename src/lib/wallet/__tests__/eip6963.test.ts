import { describe, expect, it } from "vitest";
import { validateWalletIconDataUri } from "../eip6963";
import { EphemeralSessionAgentManager, SESSION_AGENT_TTL_MS } from "../session-agent";

const OWNER_A = "0x1111111111111111111111111111111111111111" as const;
const OWNER_B = "0x2222222222222222222222222222222222222222" as const;

describe("EIP-6963 wallet icon data URI validator", () => {
  it("accepts valid allowlisted data:image/ URIs", () => {
    const png =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const svgBase64 = "data:image/svg+xml;base64,PHN2Zy8+";
    const webp = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

    expect(validateWalletIconDataUri(png)).toBe(png);
    expect(validateWalletIconDataUri(svgBase64)).toBe(svgBase64);
    expect(validateWalletIconDataUri(webp)).toBe(webp);
  });

  it("rejects remote URLs, javascript URIs, non-image data URIs, and raw inline SVG markup", () => {
    expect(validateWalletIconDataUri("https://evil.example/icon.png")).toBeNull();
    expect(validateWalletIconDataUri("http://evil.example/icon.svg")).toBeNull();
    expect(validateWalletIconDataUri("javascript:alert(1)")).toBeNull();
    expect(validateWalletIconDataUri("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(validateWalletIconDataUri("<svg onload=alert(1)></svg>")).toBeNull();
    expect(validateWalletIconDataUri("data:image/png;base64,")).toBeNull();
    expect(validateWalletIconDataUri("data:image/svg+xml;base64,abc\n<script>")).toBeNull();
    expect(validateWalletIconDataUri(undefined)).toBeNull();
  });
});

describe("EphemeralSessionAgentManager security lifecycle", () => {
  it("generates fresh in-memory keypairs, activates on approval, and wipes on account switch or disconnect", () => {
    const manager = new EphemeralSessionAgentManager();
    const now = 1_700_000_000_000;

    const prepared = manager.preparePendingSession(OWNER_A, now);
    expect(prepared.agentAddress).toMatch(/^0x[a-fA-F0-9]{40}$/);
    expect(prepared.agentName).toBe(`perpsui valid_until ${String(now + SESSION_AGENT_TTL_MS)}`);
    expect(manager.getActiveMetadata(now)).toBeNull();

    const activated = manager.activatePendingSession(prepared.agentAddress, OWNER_A, now);
    expect(activated.agentAddress).toBe(prepared.agentAddress);
    expect(manager.getActiveSignerForOwner(OWNER_A, now)).not.toBeNull();

    // Switching account immediately wipes the session
    expect(manager.getActiveSignerForOwner(OWNER_B, now)).toBeNull();
    expect(manager.getActiveMetadata(now)).toBeNull();
    expect(manager.isAddressRetired(prepared.agentAddress)).toBe(true);
  });

  it("never reuses retired agent addresses and auto-expires after TTL", () => {
    const manager = new EphemeralSessionAgentManager();
    const now = 1_700_000_000_000;

    const first = manager.preparePendingSession(OWNER_A, now);
    manager.activatePendingSession(first.agentAddress, OWNER_A, now);

    // Expired after 24h -> auto-wiped
    expect(manager.getActiveSignerForOwner(OWNER_A, now + SESSION_AGENT_TTL_MS + 1)).toBeNull();
    expect(manager.isAddressRetired(first.agentAddress)).toBe(true);

    // Preparing a new session generates a distinct fresh keypair
    const second = manager.preparePendingSession(OWNER_A, now + SESSION_AGENT_TTL_MS + 100);
    expect(second.agentAddress.toLowerCase()).not.toBe(first.agentAddress.toLowerCase());
  });
});
