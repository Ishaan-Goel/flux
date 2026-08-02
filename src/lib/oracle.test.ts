import { describe, it, expect } from "vitest";
import { poolOracleDivergence } from "./oracle";
import { AmmPool } from "./pools";

function ammPool(overrides: Partial<AmmPool> = {}): AmmPool {
  return {
    kind: "amm",
    id: "test-pool",
    tokenA: "ETH",
    tokenB: "USDC",
    reserveA: 1000,
    reserveB: 2000000,
    fee: 0.003,
    protocol: "UniswapV2",
    chain: "ethereum",
    riskTier: "trustless",
    ...overrides,
  };
}

describe("poolOracleDivergence", () => {
  it("is ~0 when the pool ratio exactly matches the oracle price", () => {
    // 1000 ETH / 2,000,000 USDC => pool implies 1 ETH = 2000 USDC
    const pool = ammPool({ reserveA: 1000, reserveB: 2000000 });
    const divergence = poolOracleDivergence(pool, { ETH: 2000, USDC: 1 });
    expect(divergence).toBeCloseTo(0, 6);
  });

  it("detects a stale/mispriced pool", () => {
    // Pool still implies 2000 USDC/ETH, but oracle now says 2200
    const pool = ammPool({ reserveA: 1000, reserveB: 2000000 });
    const divergence = poolOracleDivergence(pool, { ETH: 2200, USDC: 1 });
    expect(divergence).toBeCloseTo((2200 - 2000) / 2200, 6);
  });

  it("returns null when a reference price is missing", () => {
    const pool = ammPool({ tokenA: "UNKNOWN_TOKEN" });
    const divergence = poolOracleDivergence(pool, { USDC: 1 });
    expect(divergence).toBeNull();
  });
});
