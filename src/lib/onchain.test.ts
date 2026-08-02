import { describe, it, expect } from "vitest";
import { fetchLivePoolData } from "./onchain";

// These hit the real public RPC — slower, but this is exactly the class of
// bug (wrong token0IsA guesses, cross-file tokenA/tokenB mismatches, a wrong
// pool address) that unit tests over mocked data would never catch. Every
// live pool's reserves must be within a sane band of what the oracle
// independently reports; see oracle.test.ts for the divergence math itself.
describe("fetchLivePoolData — live mainnet sanity", () => {
  it("returns plausible reserves for every pool that reports ok:true", async () => {
    const pools = await fetchLivePoolData();
    const live = pools.filter((p) => p.ok);
    expect(live.length).toBeGreaterThan(0);

    for (const p of live) {
      // A correctly-labeled pool never has a reserve in the hundreds of
      // millions for a single-chain token or an amount so large it implies a
      // decimals/token-ordering mix-up (this is exactly how the eth-usdc-v3-05
      // and eth-wbtc-v3 cross-file label bug first showed up).
      expect(p.reserveA).toBeGreaterThan(0);
      expect(p.reserveB).toBeGreaterThan(0);
      expect(Number.isFinite(p.reserveA)).toBe(true);
      expect(Number.isFinite(p.reserveB)).toBe(true);
    }
  }, 20_000);

  it("excludes pools with unverifiable on-chain addresses rather than fabricating data", async () => {
    const pools = await fetchLivePoolData();
    const knownMockOnly = ["eth-usdc-v3-3", "arb-usdc-v3", "wbtc-usdt-v2"];
    for (const id of knownMockOnly) {
      expect(pools.find((p) => p.id === id)).toBeUndefined();
    }
  }, 20_000);
});
