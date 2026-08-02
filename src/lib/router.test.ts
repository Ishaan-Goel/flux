import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { findBestRoutes, findRoutesForExactOutput, DEFAULT_OPPORTUNITY_COST_APR } from "./router";
import { AmmPool, BridgePool, DEFAULT_POOLS, DEFAULT_BRIDGES } from "./pools";

function ammPool(overrides: Partial<AmmPool> = {}): AmmPool {
  return {
    kind: "amm",
    id: "test-pool",
    tokenA: "A",
    tokenB: "B",
    reserveA: 100,
    reserveB: 100,
    fee: 0,
    protocol: "UniswapV2",
    chain: "ethereum",
    riskTier: "trustless",
    ...overrides,
  };
}

function bridgePool(overrides: Partial<BridgePool> = {}): BridgePool {
  return {
    kind: "bridge",
    id: "test-bridge",
    tokenA: "USDC_X",
    tokenB: "USDC_Y",
    fee: 0.0001,
    mode: "fast",
    timeSeconds: 15,
    fromChain: "ethereum",
    toChain: "base",
    protocol: "CCTP",
    riskTier: "trustless",
    ...overrides,
  };
}

describe("AMM swap math", () => {
  it("matches the constant-product formula exactly (zero fee)", () => {
    const pool = ammPool({ reserveA: 100, reserveB: 100, fee: 0 });
    const result = findBestRoutes("A", "B", 10, [pool]);
    expect(result).not.toBeNull();
    // (10 * 100) / (100 + 10) = 9.0909...
    expect(result!.totalAmountOut).toBeCloseTo(1000 / 110, 6);
  });

  it("applies the fee before the constant-product calculation", () => {
    const pool = ammPool({ reserveA: 100, reserveB: 100, fee: 0.003 });
    const result = findBestRoutes("A", "B", 10, [pool]);
    const amountInWithFee = 10 * (1 - 0.003);
    const expected = (amountInWithFee * 100) / (100 + amountInWithFee);
    expect(result!.totalAmountOut).toBeCloseTo(expected, 6);
  });

  it("price impact is never negative", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 10, max: 100000, noNaN: true }),
        fc.double({ min: 10, max: 100000, noNaN: true }),
        fc.double({ min: 0.01, max: 5000, noNaN: true }),
        (rA, rB, amt) => {
          const pool = ammPool({ reserveA: rA, reserveB: rB, fee: 0.003 });
          const result = findBestRoutes("A", "B", amt, [pool]);
          expect(result).not.toBeNull();
          expect(result!.weightedPriceImpact).toBeGreaterThanOrEqual(0);
        }
      ),
      { numRuns: 200 }
    );
  });
});

describe("Bridge hop math (CCTP-style, no slippage)", () => {
  it("output is exactly amountIn * (1 - fee), independent of trade size", () => {
    fc.assert(
      fc.property(fc.double({ min: 1, max: 1_000_000, noNaN: true }), (amt) => {
        const bridge = bridgePool({ fee: 0.0001 });
        const result = findBestRoutes("USDC_X", "USDC_Y", amt, [bridge]);
        expect(result).not.toBeNull();
        expect(result!.totalAmountOut).toBeCloseTo(amt * (1 - 0.0001), 6);
      }),
      { numRuns: 100 }
    );
  });

  it("reports zero price impact — bridges have no slippage curve", () => {
    const bridge = bridgePool({ fee: 0.0001 });
    const result = findBestRoutes("USDC_X", "USDC_Y", 5000, [bridge]);
    expect(result!.weightedPriceImpact).toBeCloseTo(0, 9);
  });
});

describe("Optimality certificate — convergence property", () => {
  it("splitting across parallel pools never underperforms dumping into the single best pool", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            reserveA: fc.double({ min: 100, max: 1_000_000, noNaN: true }),
            reserveB: fc.double({ min: 100, max: 1_000_000, noNaN: true }),
          }),
          { minLength: 2, maxLength: 4 }
        ),
        fc.double({ min: 1, max: 5000, noNaN: true }),
        (poolConfigs, amountIn) => {
          const pools = poolConfigs.map((cfg, i) =>
            ammPool({ id: `pool-${i}`, reserveA: cfg.reserveA, reserveB: cfg.reserveB, fee: 0.003 })
          );

          const split = findBestRoutes("A", "B", amountIn, pools);
          expect(split).not.toBeNull();

          // Best single-pool-only outcome, for comparison
          const singlePoolBest = Math.max(
            ...pools.map((p) => {
              const r = findBestRoutes("A", "B", amountIn, [p]);
              return r ? r.totalAmountOut : 0;
            })
          );

          // Splitting must be at least as good as the best individual pool
          // (allow tiny float tolerance for the discretized greedy allocator)
          expect(split!.totalAmountOut).toBeGreaterThanOrEqual(singlePoolBest * 0.999);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("converges to equal marginal rates across active paths (spread stays small)", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            reserveA: fc.double({ min: 1000, max: 1_000_000, noNaN: true }),
            reserveB: fc.double({ min: 1000, max: 1_000_000, noNaN: true }),
          }),
          { minLength: 2, maxLength: 4 }
        ),
        fc.double({ min: 100, max: 5000, noNaN: true }),
        (poolConfigs, amountIn) => {
          const pools = poolConfigs.map((cfg, i) =>
            ammPool({ id: `pool-${i}`, reserveA: cfg.reserveA, reserveB: cfg.reserveB, fee: 0.003 })
          );
          const split = findBestRoutes("A", "B", amountIn, pools);
          expect(split).not.toBeNull();
          // The discretized greedy allocator (100 steps) should get close;
          // this is the actual claim the "CERTIFIED" badge makes in the UI.
          expect(split!.optimalityCertificate.rateDifferencePercent).toBeLessThan(5);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("allocation fractions across routes sum to ~1", () => {
    const pools = [
      ammPool({ id: "p1", reserveA: 10000, reserveB: 20000, fee: 0.003 }),
      ammPool({ id: "p2", reserveA: 5000, reserveB: 9500, fee: 0.003 }),
    ];
    const result = findBestRoutes("A", "B", 1000, pools);
    const totalFraction = result!.routes.reduce((s, r) => s + r.fraction, 0);
    expect(totalFraction).toBeCloseTo(1, 2);
  });
});

describe("Deadline constraint — CCTP Standard vs Fast Transfer", () => {
  const pools = [...DEFAULT_POOLS, ...DEFAULT_BRIDGES];

  it("with no deadline, prefers free Standard Transfer over Fast", () => {
    const result = findBestRoutes("USDC", "USDC_BASE", 1000, pools, DEFAULT_OPPORTUNITY_COST_APR, undefined);
    expect(result).not.toBeNull();
    expect(result!.routes).toHaveLength(1);
    const hop = result!.routes[0].hops[0];
    expect(hop.pool.kind).toBe("bridge");
    if (hop.pool.kind === "bridge") expect(hop.pool.mode).toBe("standard");
  });

  it("a tight deadline mechanically forces Fast Transfer", () => {
    const result = findBestRoutes("USDC", "USDC_BASE", 1000, pools, DEFAULT_OPPORTUNITY_COST_APR, 30);
    expect(result).not.toBeNull();
    const hop = result!.routes[0].hops[0];
    expect(hop.pool.kind).toBe("bridge");
    if (hop.pool.kind === "bridge") expect(hop.pool.mode).toBe("fast");
    expect(result!.settlementTimeSeconds).toBeLessThanOrEqual(30);
  });

  it("an impossible deadline returns null rather than a route that violates it", () => {
    const result = findBestRoutes("USDC", "USDC_BASE", 1000, pools, DEFAULT_OPPORTUNITY_COST_APR, 5);
    expect(result).toBeNull();
  });

  it("routes L2-to-L2 directly via CCTP without hopping through Ethereum", () => {
    const result = findBestRoutes("USDC_BASE", "USDC_ARB", 500, pools);
    expect(result).not.toBeNull();
    expect(result!.routes[0].hops).toHaveLength(1);
  });
});

describe("Risk-tier filtering — trustless by default", () => {
  it("excludes custodial venues unless explicitly opted in", () => {
    const trustlessPool = ammPool({ id: "dex", reserveA: 1000, reserveB: 2_000_000, riskTier: "trustless" });
    const custodialPool = ammPool({ id: "cex", reserveA: 1_000_000, reserveB: 2_000_000_000, fee: 0.0005, riskTier: "custodial" });

    const defaultResult = findBestRoutes("A", "B", 100, [trustlessPool, custodialPool]);
    expect(defaultResult).not.toBeNull();
    expect(defaultResult!.routes.every((r) => r.hops.every((h) => h.pool.kind === "amm" && h.pool.riskTier === "trustless"))).toBe(true);

    const withCustodial = findBestRoutes("A", "B", 100, [trustlessPool, custodialPool], DEFAULT_OPPORTUNITY_COST_APR, undefined, true);
    expect(withCustodial).not.toBeNull();
    const usesCustodial = withCustodial!.routes.some((r) => r.hops.some((h) => h.pool.kind === "amm" && h.pool.riskTier === "custodial"));
    expect(usesCustodial).toBe(true);
  });

  it("returns null when the only available venue is custodial and it's excluded", () => {
    const custodialOnly = ammPool({ riskTier: "custodial" });
    expect(findBestRoutes("A", "B", 100, [custodialOnly])).toBeNull();
    expect(findBestRoutes("A", "B", 100, [custodialOnly], DEFAULT_OPPORTUNITY_COST_APR, undefined, true)).not.toBeNull();
  });
});

describe("Exact-output mode", () => {
  it("finds an input amount that produces (approximately) the desired output", () => {
    const pool = ammPool({ reserveA: 100_000, reserveB: 200_000, fee: 0.003 });
    const result = findRoutesForExactOutput("A", "B", 5000, [pool]);
    expect(result).not.toBeNull();
    expect(result!.route.totalAmountOut).toBeCloseTo(5000, 0);
    // Sanity: solved amountIn, fed back through exact-input, reproduces ~5000 out
    const verify = findBestRoutes("A", "B", result!.requiredAmountIn, [pool]);
    expect(verify!.totalAmountOut).toBeCloseTo(5000, 0);
  });

  it("agrees with exact-input on the forward direction (round-trip)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 10_000, max: 1_000_000, noNaN: true }),
        fc.double({ min: 10_000, max: 1_000_000, noNaN: true }),
        fc.double({ min: 100, max: 5000, noNaN: true }),
        (rA, rB, amountIn) => {
          const pool = ammPool({ reserveA: rA, reserveB: rB, fee: 0.003 });
          const forward = findBestRoutes("A", "B", amountIn, [pool]);
          expect(forward).not.toBeNull();

          const inverted = findRoutesForExactOutput("A", "B", forward!.totalAmountOut, [pool]);
          expect(inverted).not.toBeNull();
          // Solved amountIn should recover the original within ~0.1%
          expect(inverted!.requiredAmountIn).toBeCloseTo(amountIn, -Math.floor(Math.log10(amountIn)) + 2);
        }
      ),
      { numRuns: 50 }
    );
  });

  it("returns null when the target output exceeds the pool's total reserve (unreachable)", () => {
    const pool = ammPool({ reserveA: 1000, reserveB: 1000, fee: 0.003 });
    // Constant-product AMM output asymptotically approaches reserveB but never reaches it
    const result = findRoutesForExactOutput("A", "B", 1000, [pool]);
    expect(result).toBeNull();
  });

  it("returns null for same-token or non-positive target", () => {
    expect(findRoutesForExactOutput("A", "A", 100, [ammPool()])).toBeNull();
    expect(findRoutesForExactOutput("A", "B", 0, [ammPool()])).toBeNull();
  });
});

describe("Edge cases", () => {
  it("returns null when tokenIn equals tokenOut", () => {
    expect(findBestRoutes("A", "A", 100, [ammPool()])).toBeNull();
  });

  it("returns null for zero or negative amount", () => {
    expect(findBestRoutes("A", "B", 0, [ammPool()])).toBeNull();
    expect(findBestRoutes("A", "B", -5, [ammPool()])).toBeNull();
  });

  it("returns null when no path connects the tokens", () => {
    const pool = ammPool({ tokenA: "A", tokenB: "B" });
    expect(findBestRoutes("A", "Z", 100, [pool])).toBeNull();
  });
});
