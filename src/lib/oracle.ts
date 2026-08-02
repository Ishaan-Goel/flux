import { AmmPool } from "./pools";

// Pyth Hermes — fully public, no API key. This is the same oracle network
// Jump Crypto built and market makers reference to detect stale/mispriced
// AMM pools before trading against them.
const HERMES_URL = "https://hermes.pyth.network/v2/updates/price/latest";

const STABLES = new Set(["USDC", "USDT", "DAI"]);

// Verified live against Hermes — see feed lookup at hermes.pyth.network/v2/price_feeds
const PYTH_FEED_IDS: Record<string, string> = {
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
  WBTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43", // BTC/USD used as WBTC proxy
  LINK: "8ac0c70fff57e9aefdf5edf44b51d62c2d433653cbb2cf5cc06bb115af04d221",
  UNI: "78d185a741d07edb3412b09008b7c5cfb9bbbd7d568bf00ba737b456ba171501",
  ARB: "3fa4252848f9f0a1480be62745a4629d9eb1322aebab8a791e344b3b9c1adcf5",
  MATIC: "ffd11c5a1cfd42f80afb2df4d9f264c15f956d68153335374ec10722edd70472", // POL/USD used as MATIC proxy (Polygon rebrand)
};

export type OraclePrices = Record<string, number>; // token symbol -> USD price

export async function fetchOraclePrices(): Promise<OraclePrices> {
  const params = Object.values(PYTH_FEED_IDS).map((id) => `ids[]=${id}`).join("&");
  const res = await fetch(`${HERMES_URL}?${params}`);
  if (!res.ok) throw new Error(`Hermes fetch failed: ${res.status}`);
  const data = await res.json();

  const prices: OraclePrices = {};
  for (const [symbol, feedId] of Object.entries(PYTH_FEED_IDS)) {
    const parsed = data.parsed?.find((p: { id: string }) => p.id === feedId);
    if (parsed) {
      prices[symbol] = Number(parsed.price.price) * 10 ** parsed.price.expo;
    }
  }
  for (const s of STABLES) prices[s] = 1;
  return prices;
}

// Pure — safe client-side. Compares a pool's implied price (from its own
// reserves) against the Pyth reference price for the same asset. A pool
// quoting a large divergence from oracle is either stale or thin — exactly
// what a market maker checks before routing size through it.
//
// Deliberately returns null for Curve: its stableswap invariant tolerates
// meaningfully imbalanced reserves without moving off-peg, so the naive
// constant-product implied price (reserveB/reserveA) isn't a fair read on a
// stableswap pool — showing a number here would be confidently wrong rather
// than honestly absent.
export function poolOracleDivergence(pool: AmmPool, oracle: OraclePrices): number | null {
  if (pool.protocol === "Curve") return null;
  const priceA = oracle[pool.tokenA];
  const priceB = oracle[pool.tokenB];
  if (priceA == null || priceB == null || pool.reserveA <= 0 || pool.reserveB <= 0) return null;
  const impliedPriceA = (pool.reserveB / pool.reserveA) * priceB;
  return Math.abs(impliedPriceA - priceA) / priceA;
}
