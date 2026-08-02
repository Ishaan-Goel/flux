import { DEFAULT_POOLS, Pool } from "./pools";

export type Hop = {
  pool: Pool;
  tokenIn: string;
  tokenOut: string;
  amountIn: number;
  amountOut: number;
  timeSeconds: number;
};

export type Route = {
  hops: Hop[];
  tokenIn: string;
  tokenOut: string;
  amountIn: number;
  amountOut: number;
  priceImpact: number; // fraction, e.g. 0.012 = 1.2%
  totalTimeSeconds: number;
};

export type SplitRoute = {
  routes: Array<Route & { fraction: number }>;
  totalAmountOut: number;
  weightedPriceImpact: number;
  settlementTimeSeconds: number; // slowest leg — legs execute in parallel
  optimalityCertificate: {
    marginalRates: number[];
    isOptimal: boolean;
    rateDifferencePercent: number;
  };
};

// Opportunity cost of capital while funds are in-flight (bridging or
// settling). Used only to rank candidate paths so a marginally-better-output
// path that takes 15 minutes doesn't beat one that's nearly as good in 15
// seconds — the same tradeoff CCTP's Standard vs Fast Transfer exposes.
// At a low rate (idle capital), Standard's fee savings dominate; ramp the
// rate up (arbitrage, liquidation, user-facing urgency) and Fast Transfer
// starts winning — the certificate is a function of *your* time value, not
// a fixed constant.
export const DEFAULT_OPPORTUNITY_COST_APR = 0.05;
export const URGENT_OPPORTUNITY_COST_APR = 2.5; // 250% APR — proxy for "time matters a lot right now"

function ratePerSecondFor(apr: number): number {
  return Math.log(1 + apr) / (365 * 24 * 3600);
}

export function timeDiscountedValue(amountOut: number, timeSeconds: number, apr: number = DEFAULT_OPPORTUNITY_COST_APR): number {
  return amountOut * Math.exp(-ratePerSecondFor(apr) * timeSeconds);
}

// Constant-product AMM swap: x*y = k, after fee
function cpmmAmountOut(amountIn: number, reserveIn: number, reserveOut: number, fee: number): number {
  const amountInWithFee = amountIn * (1 - fee);
  return (amountInWithFee * reserveOut) / (reserveIn + amountInWithFee);
}

// Marginal exchange rate (dy/dx) at the current state given amountIn already routed
function cpmmMarginalRate(amountIn: number, reserveIn: number, reserveOut: number, fee: number): number {
  const k = reserveIn * reserveOut;
  const effectiveIn = reserveIn + amountIn * (1 - fee);
  return (k * (1 - fee)) / (effectiveIn * effectiveIn);
}

// CCTP bridges settle at a fixed rate (native burn-and-mint, no slippage);
// AMM swaps land in ~1 block. Used for both simulation and the time-aware
// path ranking below.
function hopTimeSeconds(pool: Pool): number {
  return pool.kind === "bridge" ? pool.timeSeconds : 12;
}

// Compute output for a single-pool hop
function computeHop(pool: Pool, tokenIn: string, amountIn: number): Hop {
  const tokenOut = pool.tokenA === tokenIn ? pool.tokenB : pool.tokenA;
  const amountOut =
    pool.kind === "amm"
      ? cpmmAmountOut(
          amountIn,
          pool.tokenA === tokenIn ? pool.reserveA : pool.reserveB,
          pool.tokenA === tokenIn ? pool.reserveB : pool.reserveA,
          pool.fee
        )
      : amountIn * (1 - pool.fee);
  return { pool, tokenIn, tokenOut, amountIn, amountOut, timeSeconds: hopTimeSeconds(pool) };
}

// Find all paths (up to maxHops) from tokenIn to tokenOut
function findAllPaths(
  tokenIn: string,
  tokenOut: string,
  pools: Pool[],
  maxHops = 3
): Array<Pool[]> {
  const results: Array<Pool[]> = [];
  const adjacency: Record<string, Pool[]> = {};

  for (const pool of pools) {
    adjacency[pool.tokenA] = adjacency[pool.tokenA] || [];
    adjacency[pool.tokenB] = adjacency[pool.tokenB] || [];
    adjacency[pool.tokenA].push(pool);
    adjacency[pool.tokenB].push(pool);
  }

  function dfs(current: string, path: Pool[], visited: Set<string>) {
    if (path.length > maxHops) return;
    if (current === tokenOut && path.length > 0) {
      results.push([...path]);
      return;
    }
    for (const pool of adjacency[current] || []) {
      const next = pool.tokenA === current ? pool.tokenB : pool.tokenA;
      if (!visited.has(pool.id) && !visited.has(next)) {
        visited.add(pool.id);
        visited.add(next);
        path.push(pool);
        dfs(next, path, visited);
        path.pop();
        visited.delete(pool.id);
        visited.delete(next);
      }
    }
  }

  const visited = new Set<string>([tokenIn]);
  dfs(tokenIn, [], visited);
  return results;
}

// Simulate a full multi-hop route for a given amountIn
function simulateRoute(poolPath: Pool[], tokenIn: string, amountIn: number): Route | null {
  const hops: Hop[] = [];
  let currentToken = tokenIn;
  let currentAmount = amountIn;
  let totalTimeSeconds = 0;

  for (const pool of poolPath) {
    if (pool.tokenA !== currentToken && pool.tokenB !== currentToken) return null;
    const hop = computeHop(pool, currentToken, currentAmount);
    hops.push(hop);
    currentToken = hop.tokenOut;
    currentAmount = hop.amountOut;
    totalTimeSeconds += hop.timeSeconds;
  }

  // Price impact: compare to spot price (zero-amount rate) for full path.
  // Bridges have no slippage — their spot rate equals their actual rate.
  let spotOut = amountIn;
  let spotToken = tokenIn;
  for (const pool of poolPath) {
    if (pool.kind === "amm") {
      const [rIn, rOut] = pool.tokenA === spotToken ? [pool.reserveA, pool.reserveB] : [pool.reserveB, pool.reserveA];
      spotOut = spotOut * (rOut / rIn) * (1 - pool.fee);
    } else {
      spotOut = spotOut * (1 - pool.fee);
    }
    spotToken = pool.tokenA === spotToken ? pool.tokenB : pool.tokenA;
  }
  const priceImpact = Math.max(0, (spotOut - currentAmount) / spotOut);

  return {
    hops,
    tokenIn,
    tokenOut: currentToken,
    amountIn,
    amountOut: currentAmount,
    priceImpact,
    totalTimeSeconds,
  };
}

type ReserveState = { rIn: number; rOut: number } | null; // null = bridge leg (no state to update)

// Greedy optimal split: iteratively allocate small chunks to the best marginal route
function optimallySplit(
  poolPaths: Pool[][],
  tokenIn: string,
  totalAmountIn: number,
  apr: number,
  steps = 100
): SplitRoute {
  const allocations = new Array(poolPaths.length).fill(0);
  const pathTimes = poolPaths.map((path) => path.reduce((sum, p) => sum + hopTimeSeconds(p), 0));

  const effectiveReserves: ReserveState[][] = poolPaths.map((path) => {
    let tok = tokenIn;
    return path.map((pool) => {
      if (pool.kind === "bridge") {
        tok = pool.tokenA === tok ? pool.tokenB : pool.tokenA;
        return null;
      }
      const rIn = pool.tokenA === tok ? pool.reserveA : pool.reserveB;
      const rOut = pool.tokenA === tok ? pool.reserveB : pool.reserveA;
      tok = pool.tokenA === tok ? pool.tokenB : pool.tokenA;
      return { rIn, rOut };
    });
  });

  const chunk = totalAmountIn / steps;

  for (let step = 0; step < steps; step++) {
    // For each path, compute marginal rate of routing one chunk through it
    const marginalOuts = poolPaths.map((path, pi) => {
      let amt = chunk;
      const res = effectiveReserves[pi];
      for (let h = 0; h < path.length; h++) {
        const pool = path[h];
        if (pool.kind === "bridge") {
          amt = amt * (1 - pool.fee);
        } else {
          const state = res[h]!;
          amt = cpmmAmountOut(amt, state.rIn, state.rOut, pool.fee);
        }
      }
      return amt;
    });

    // Pick the path with the highest *time-discounted* marginal output —
    // under high urgency (high apr) this can flip the winner from Standard
    // to Fast Transfer even though Fast's raw output is always lower.
    const discountedMarginalOuts = marginalOuts.map((out, pi) => timeDiscountedValue(out, pathTimes[pi], apr));
    const best = discountedMarginalOuts.indexOf(Math.max(...discountedMarginalOuts));
    allocations[best] += chunk;

    // Update reserves for chosen path
    let amt = chunk;
    for (let h = 0; h < poolPaths[best].length; h++) {
      const pool = poolPaths[best][h];
      if (pool.kind === "bridge") {
        amt = amt * (1 - pool.fee);
        continue;
      }
      const state = effectiveReserves[best][h]!;
      const out = cpmmAmountOut(amt, state.rIn, state.rOut, pool.fee);
      state.rIn += amt * (1 - pool.fee);
      state.rOut -= out;
      amt = out;
    }
  }

  // Simulate full routes for each allocation
  const routes: Array<Route & { fraction: number }> = [];
  let totalOut = 0;

  for (let pi = 0; pi < poolPaths.length; pi++) {
    if (allocations[pi] < 1e-10) continue;
    const route = simulateRoute(poolPaths[pi], tokenIn, allocations[pi]);
    if (!route) continue;
    routes.push({ ...route, fraction: allocations[pi] / totalAmountIn });
    totalOut += route.amountOut;
  }

  // Optimality certificate: time-discounted marginal rates across used paths
  // should be equal — this is the actual quantity the allocator equalizes,
  // so it's the honest thing to certify (not the raw, undiscounted rate).
  const marginalRates = routes.map((r) => {
    let rate = 1;
    let tok = tokenIn;
    for (const hop of r.hops) {
      if (hop.pool.kind === "bridge") {
        rate *= 1 - hop.pool.fee;
      } else {
        const [rIn, rOut] = hop.pool.tokenA === tok ? [hop.pool.reserveA, hop.pool.reserveB] : [hop.pool.reserveB, hop.pool.reserveA];
        rate *= cpmmMarginalRate(hop.amountIn, rIn, rOut, hop.pool.fee);
      }
      tok = hop.tokenOut;
    }
    return rate * Math.exp(-ratePerSecondFor(apr) * r.totalTimeSeconds);
  });

  const maxRate = Math.max(...marginalRates);
  const minRate = Math.min(...marginalRates);
  const rateDifferencePercent = maxRate > 0 ? ((maxRate - minRate) / maxRate) * 100 : 0;

  const weightedImpact = routes.reduce((acc, r) => acc + r.priceImpact * r.fraction, 0);
  // Legs execute in parallel — the trade completes when the slowest one does.
  const settlementTimeSeconds = routes.length > 0 ? Math.max(...routes.map((r) => r.totalTimeSeconds)) : 0;

  return {
    routes,
    totalAmountOut: totalOut,
    weightedPriceImpact: weightedImpact,
    settlementTimeSeconds,
    optimalityCertificate: {
      marginalRates,
      isOptimal: rateDifferencePercent < 2,
      rateDifferencePercent,
    },
  };
}

export function findBestRoutes(
  tokenIn: string,
  tokenOut: string,
  amountIn: number,
  pools: Pool[] = DEFAULT_POOLS,
  apr: number = DEFAULT_OPPORTUNITY_COST_APR,
  // Hard deadline, e.g. "settle within 60s" (a liquidation threshold, an
  // arbitrage window). Note: at realistic CCTP fee levels (~1bp), smooth
  // continuous-compounding opportunity cost alone essentially never
  // justifies Fast Transfer's fee for a several-minute wait — the implied
  // rate needed is absurd (>1000% APR). Fast Transfer earns its fee when
  // there's a hard deadline, not just "time has some cost." This constraint
  // models that directly: it mechanically excludes any path that can't
  // settle in time, rather than hoping a discount rate happens to prefer it.
  maxSettlementSeconds?: number,
  // Default excludes custodial venues (CEX-style) — trustless-by-default
  // mirrors how institutional custody providers (Anchorage, Fireblocks) treat
  // counterparty risk as the first filter, not an afterthought behind price.
  // Opting in can still win on pure output if a custodial venue's tighter
  // spread outweighs its non-custodial alternatives.
  includeCustodial: boolean = false,
): SplitRoute | null {
  if (tokenIn === tokenOut || amountIn <= 0) return null;

  const eligiblePools = includeCustodial ? pools : pools.filter((p) => p.riskTier === "trustless");
  const allPaths = findAllPaths(tokenIn, tokenOut, eligiblePools, 3);
  if (allPaths.length === 0) return null;

  // Score by time-discounted output, not raw output, so a path that's only
  // marginally better but takes 15 minutes longer (Standard vs Fast Transfer)
  // doesn't crowd out a faster near-equal path. Keep top 4.
  const scored = allPaths
    .map((path) => ({ path, route: simulateRoute(path, tokenIn, amountIn) }))
    .filter((x) => x.route !== null)
    .filter((x) => maxSettlementSeconds === undefined || x.route!.totalTimeSeconds <= maxSettlementSeconds)
    .sort(
      (a, b) =>
        timeDiscountedValue(b.route!.amountOut, b.route!.totalTimeSeconds, apr) -
        timeDiscountedValue(a.route!.amountOut, a.route!.totalTimeSeconds, apr)
    )
    .slice(0, 4);

  if (scored.length === 0) return null;

  return optimallySplit(
    scored.map((s) => s.path),
    tokenIn,
    amountIn,
    apr,
  );
}

export type ExactOutputResult = {
  route: SplitRoute;
  requiredAmountIn: number;
};

// Exact-output mode: "I want exactly N USDC out — how much ETH do I need to
// put in?" Real DEX aggregators (e.g. OKX's router contracts) support this
// alongside exact-input; naive AMMs quote exact-input by default because it's
// a direct formula, while exact-output requires inverting a nonlinear,
// multi-path function — there's no closed form once routing splits across
// several pools with different curves, so this solves it by bisection: pick
// an amountIn candidate, run the normal exact-input solver, and adjust until
// the resulting output converges on the target.
export function findRoutesForExactOutput(
  tokenIn: string,
  tokenOut: string,
  desiredAmountOut: number,
  pools: Pool[] = DEFAULT_POOLS,
  apr: number = DEFAULT_OPPORTUNITY_COST_APR,
  maxSettlementSeconds?: number,
  includeCustodial: boolean = false,
  tolerance = 1e-6,
  maxIterations = 60,
): ExactOutputResult | null {
  if (tokenIn === tokenOut || desiredAmountOut <= 0) return null;

  // Bracket: output is monotonically increasing in input (more capital in
  // never yields less out for these AMM/bridge models), so bisection is safe
  // once we have a hi bound that overshoots the target.
  let lo = 0;
  let hi = desiredAmountOut; // starting guess: bridges/stables are ~1:1, so this is a reasonable seed
  let hiRoute = findBestRoutes(tokenIn, tokenOut, hi, pools, apr, maxSettlementSeconds, includeCustodial);

  let expandCount = 0;
  while ((!hiRoute || hiRoute.totalAmountOut < desiredAmountOut) && expandCount < 40) {
    hi *= 2;
    hiRoute = findBestRoutes(tokenIn, tokenOut, hi, pools, apr, maxSettlementSeconds, includeCustodial);
    expandCount += 1;
  }
  if (!hiRoute || hiRoute.totalAmountOut < desiredAmountOut) return null; // pool too shallow to ever reach the target

  let bestRoute = hiRoute;
  let bestAmountIn = hi;

  for (let i = 0; i < maxIterations; i++) {
    const mid = (lo + hi) / 2;
    const route = findBestRoutes(tokenIn, tokenOut, mid, pools, apr, maxSettlementSeconds, includeCustodial);
    if (!route) { lo = mid; continue; }

    if (Math.abs(route.totalAmountOut - desiredAmountOut) / desiredAmountOut < tolerance) {
      return { route, requiredAmountIn: mid };
    }

    if (route.totalAmountOut < desiredAmountOut) {
      lo = mid;
    } else {
      hi = mid;
      bestRoute = route;
      bestAmountIn = mid;
    }
  }

  return { route: bestRoute, requiredAmountIn: bestAmountIn };
}
