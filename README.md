# Flux — Cross-Chain Multi-Path USDC Router

**By [Ishaan Goel](https://github.com/Ishaan-Goel)**

Liquidity is fragmented — across pools, across fee tiers, across chains. Getting the best execution means solving one optimization problem across all of it at once, not picking a venue and hoping. This project is that solver: it splits a trade across AMM pools *and* CCTP-style cross-chain bridges simultaneously, and proves the split is optimal — not just plausible.

Pulls **live on-chain reserves from Ethereum mainnet** (Uniswap V2/V3, Curve) plus **live gas price and ETH/USD conversion**, models USDC bridging between Ethereum, **Base**, Arbitrum, and Optimism as **CCTP V2-style Standard/Fast Transfer hops**, and finds the provably-optimal split across same-chain swaps, cross-chain bridges, or composite swap-then-bridge routes. Every allocation ships with a **time-aware optimality certificate**, extending the convex allocation framework from [arXiv:2607.22540](https://arxiv.org/abs/2607.22540) to account for settlement time, not just output.

## Why this exists

Dumping a large trade into one pool moves the price against you — splitting across venues gets more out, but the optimal split is a constrained optimization problem, not a guess. That's the exact problem **smart order routing** solves at the exchange level: aggregate fragmented liquidity across venues and market makers, then route to minimize market impact. This project implements that idea from scratch — no wrapped SDK — and extends it one layer further, to cross-chain movement.

Moving USDC across chains has an analogous tradeoff: Circle's CCTP V2 offers a free **Standard Transfer** (~13–15 min, waits for source-chain finality) or a small-fee **Fast Transfer** (~8–20s, soft-finality attestation) — structurally the same fee/speed tradeoff as choosing between AMM fee tiers. So the router treats swap hops and bridge hops as one graph, competing on equal footing, and picks whichever mix actually maximizes value under real constraints — including a hard settlement deadline, not just price.

## How it works

1. **Live data layer** — real reserves from 12 mainnet pools (Uniswap V2 `getReserves()`, Uniswap V3 `slot0()` + `liquidity()`, Curve `balances()`), each verified against on-chain `token0()`/`token1()` rather than a hand-guessed ordering (see Correctness note below), plus live gas price (`eth_gasPrice`), ETH/USD (CoinMarketCap), and live reference prices from **Pyth** for oracle-divergence checks — all cached 30s server-side.
2. **Path discovery** — DFS enumerates every path up to 3 hops across a token graph spanning 4 chains (Ethereum, Base, Arbitrum, Optimism) — swap edges within a chain, CCTP bridge edges between them.
3. **Path scoring** — each candidate is simulated with constant-product AMM math for swaps and a linear fee model (no slippage — native burn-and-mint) for bridges; paths are filtered by an optional **settlement deadline** and **counterparty risk tier**, then ranked by **time-discounted output**, not raw output.
4. **Optimal split** — a greedy marginal-allocation loop divides the trade into chunks and routes each to whichever path offers the best *time-discounted* marginal value, converging to equal time-discounted marginal rates across all active paths — the same convergence condition a smart order router hits when it's extracted all the available price improvement across venues.
5. **Time-aware optimality certificate** — reports the time-discounted marginal-rate spread (certified optimal under 2%), settlement time, and estimated gas cost (USD) per path and in aggregate. Backed by a property-based test suite (Vitest + fast-check) that generates random pool configurations and asserts the certificate's convergence claim actually holds, rather than trusting a handful of manually-checked examples.

### Design note: why Fast Transfer needs a deadline, not just a discount rate

At CCTP's realistic ~1bp Fast Transfer fee, a smooth continuous-compounding opportunity-cost rate essentially never justifies paying that fee to save ~15 minutes — the implied annualized rate needed is absurd (>1000% APR). That's not a bug in the model; it matches reality. Fast Transfer earns its fee when there's a **hard deadline** — a liquidation threshold, an arbitrage window, a user-facing latency promise — which is a discontinuous cost, not a smooth discount rate. So alongside the continuous time-discount (which still ranks candidate paths and drives the allocator), the app exposes a **max settlement time** control that mechanically excludes any path — including Standard Transfer — that can't meet it. Tighten it below Standard's ~15 minutes and the router provably switches to Fast Transfer, because it's the only thing left that fits.

### Oracle-aware pricing

Every AMM pool's implied price is checked live against **Pyth** reference feeds — the same oracle network Jump Crypto built and market makers watch before routing size through a venue. A pool quoting far from oracle is either stale or thin; the divergence is surfaced per path rather than assumed away. (Curve pools are deliberately excluded from this check — their stableswap invariant tolerates imbalanced reserves without moving off-peg, so a naive constant-product-implied price isn't a fair comparison there.)

### Counterparty-risk-aware routing

Pools are tagged `trustless` (non-custodial, on-chain — every AMM pool and every CCTP bridge) or `custodial` (you're trusting an operator to hold and return funds — modeled here as CEX-style venues with deeper liquidity but a real counterparty). Routing defaults to **trustless-only**, mirroring how institutional custody providers like Anchorage and Fireblocks treat counterparty risk as the first filter, ahead of price. Opting in to custodial venues can still win on pure output — at large trade sizes, once DEX price impact starts to bite, a deep custodial venue's tighter effective spread can beat it by 5–50%+ — but only when you've explicitly said that risk is acceptable.

### Correctness notes: this caught two real bugs

**Token ordering.** Wiring up the oracle check surfaced a genuine data bug: two V3 pools had a hand-guessed `token0IsA` boolean that was simply wrong, and two more pools had their token ordering mismatched between the on-chain fetch layer and the router's canonical pool definitions — both silently producing nonsensical reserve ratios (in one case, an 18,000,000% "divergence" from oracle). The fix wasn't a patch to two numbers: `onchain.ts` now derives token identity from `token0()`/`token1()` verified against known addresses at request time, and pulls `tokenA`/`tokenB` from a single canonical source instead of maintaining a second, driftable copy. A pool whose on-chain pair doesn't match what's expected now fails closed to mock data instead of returning silently-wrong numbers.

**Stale fallback data competing on equal footing.** A subtler bug turned up from actually using the running app: a handful of pools intentionally fall back to hardcoded mock reserves when their live fetch fails (an unverified address, a migrated pool). Those mock numbers were built purely as placeholders and were never meant to be realistic — but the router had no way to know that, so it happily routed real trade size through a mock pool implying a wildly stale ETH price, because on paper it looked like the best deal. The fix: once live data has successfully loaded, any pool that was supposed to be fetched but wasn't (`address` set, `live` false) is excluded from routing entirely, rather than letting placeholder numbers compete against accurate ones as if they were equally trustworthy.

## Stack

- **Next.js 16** (App Router, Turbopack) + **React 19** + **TypeScript**
- **ethers.js v6** for on-chain reads (no wallet, no transactions — read-only)
- **Tailwind CSS v4**, styled as a dark cryptofinance UI (deep forest-green canvas, single mint accent, pill controls) with a landing hero above the working app
- **Framer Motion** for panel transitions
- **Vitest + fast-check** for property-based tests over the routing math
- Zero external routing/state SDKs — the AMM math, path search, greedy allocation, and CCTP bridge model are from-scratch implementations

## Testing

```bash
npm test
```

26 tests across three files: AMM/bridge swap math against known formulas, property-based tests asserting the optimality certificate's convergence claim holds across randomized pool configurations, deadline/risk-tier filtering regressions, exact-output bisection (including a round-trip property test against exact-input), and a live-mainnet sanity check that guards against the exact class of token-ordering bug described above.

## Running locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). No API key required for pool/gas data — defaults to public endpoints (gas cost shows `—` if `COINMARKETCAP_API_KEY` is unset). Optionally set in `.env.local`:

- `ALCHEMY_KEY` — higher-throughput RPC reads (falls back to a public node otherwise)
- `COINMARKETCAP_API_KEY` — live ETH/USD price for gas-cost-in-USD display

## Try it

- **Composite route**: swap ETH → USDC (Base). With no deadline, the router picks a mix of direct Uniswap V3 swaps and USDC→Base bridges, defaulting to free Standard Transfer.
- **Force Fast Transfer**: same trade, set **Max Settlement Time** to 30s. Standard Transfer (~900s) no longer fits — the router provably reallocates onto Fast Transfer, and the certificate updates to reflect it.
- **Direct L2-to-L2**: USDC (Base) → USDC (Arbitrum) routes directly via CCTP, without hopping through Ethereum — matching CCTP V2's actual N-to-N domain support.
- **Custodial tradeoff**: swap a large amount of ETH → USDC (try 5,000+) with **Include Custodial** enabled vs. **Trustless Only**. At real-world trade sizes, DEX price impact starts to bite and a deep custodial venue's tighter spread pulls ahead — a genuine, quantified risk/reward tradeoff, not a cosmetic toggle.
- **Exact-output mode**: switch to **Exact Output**, ask for a specific amount of USDC, and the router bisects over the same routing engine to solve for the ETH input required — the inverse of the default exact-input quote.

## Screenshots

**Landing**

![Landing hero](public/screenshots/hero.png)

**Swap interface — idle**

![Swap interface, idle state](public/screenshots/app-idle.png)

**Full routing result** — 500 ETH → USDC, split across 4 paths (direct Uniswap V3 pools plus two Curve-routed paths through USDT/DAI), with the route graph, time-discounted optimality certificate, and per-path breakdown all populated:

![Routing result: 500 ETH to USDC across 4 paths](public/screenshots/app-result.png)

---

## Author

**Ishaan Goel** — [GitHub](https://github.com/Ishaan-Goel) · [LinkedIn](https://www.linkedin.com/in/ishaangoelcodes/)

---

### Tags

`#DeFi` `#Blockchain` `#Ethereum` `#CCTP` `#USDC` `#Stablecoins` `#CrossChain` `#BaseL2` `#SmartOrderRouting` `#MarketMicrostructure` `#DigitalAssetCustody` `#PropertyBasedTesting` `#OnChainData` `#Web3` `#TypeScript` `#NextJS` `#React` `#SoftwareEngineering` `#QuantitativeFinance` `#TradeExecution` `#OpenSource` `#FullStackDevelopment` `#DecentralizedFinance` `#Fintech`
