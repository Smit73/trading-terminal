/**
 * Phase 2 placeholder landing shell prior to Phase 3 terminal implementation.
 */
export default function HomePage() {
  const isMainnet = process.env.NEXT_PUBLIC_HL_NETWORK?.trim().toLowerCase() === "mainnet";

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#090b0f] p-6 text-[#eef2f8]">
      <div className="w-full max-w-md rounded-xl border border-[#1c2230] bg-[#0e1117] p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold tracking-tight">perps-ui</h1>
          <span
            className={
              isMainnet
                ? "rounded-full border border-rose-500/40 bg-rose-500/10 px-2.5 py-0.5 text-xs font-medium text-rose-300"
                : "rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-300"
            }
          >
            {isMainnet ? "MAINNET" : "TESTNET"}
          </span>
        </div>
        <p className="mt-3 text-sm text-[#8a94a6]">
          Phase 2 scaffold verified. Ready for Phase 3 trading terminal implementation.
        </p>
      </div>
    </main>
  );
}
