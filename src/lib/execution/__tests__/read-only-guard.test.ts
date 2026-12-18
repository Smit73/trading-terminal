import { describe, expect, it, vi } from "vitest";
import { isReadOnlyMainnetDataMode } from "@/lib/hyperliquid/clients";
import { READ_ONLY_MAINNET_ERROR, createLiveHyperliquidAdapter } from "../live-hyperliquid-adapter";

describe("Read-Only Mainnet Market Data execution guard", () => {
  it("detects view-only mainnet mode strictly when execution is Testnet and market data is Mainnet", () => {
    expect(isReadOnlyMainnetDataMode("testnet", "mainnet")).toBe(true);
    expect(isReadOnlyMainnetDataMode("testnet", "testnet")).toBe(false);
    expect(isReadOnlyMainnetDataMode("mainnet", "mainnet")).toBe(false);
    expect(isReadOnlyMainnetDataMode("mainnet", "testnet")).toBe(false);
  });

  it("hard-disables placeOrder, cancelOrder, closePosition, and updateLeverage in view-only mode", async () => {
    const onRefreshAccount = vi.fn(async () => {});
    const adapter = createLiveHyperliquidAdapter({
      connectedAddress: "0x1111111111111111111111111111111111111111",
      walletClient: undefined,
      isReadOnlyMarketData: true,
      onRefreshAccount,
    });

    expect(adapter.isReadOnlyMarketData).toBe(true);

    await expect(
      adapter.placeOrder({
        coin: "BTC",
        payload: {
          orders: [
            { a: 0, b: true, p: "85000", s: "0.01", r: false, t: { limit: { tif: "Ioc" } } },
          ],
          grouping: "na",
        },
        requestedEntrySize: "0.01",
        isIocEntry: true,
        expectedChildCount: 0,
      }),
    ).rejects.toThrow(READ_ONLY_MAINNET_ERROR);

    await expect(adapter.cancelOrder({ assetIndex: 0, coin: "BTC", oid: 123 })).rejects.toThrow(
      READ_ONLY_MAINNET_ERROR,
    );

    await expect(
      adapter.closePosition({
        coin: "BTC",
        payload: {
          orders: [
            { a: 0, b: false, p: "84000", s: "0.01", r: true, t: { limit: { tif: "Ioc" } } },
          ],
          grouping: "na",
        },
        closeSize: "0.01",
      }),
    ).rejects.toThrow(READ_ONLY_MAINNET_ERROR);

    await expect(
      adapter.updateLeverage({ assetIndex: 0, coin: "BTC", isCross: true, leverage: 5 }),
    ).rejects.toThrow(READ_ONLY_MAINNET_ERROR);

    expect(onRefreshAccount).not.toHaveBeenCalled();
  });
});
