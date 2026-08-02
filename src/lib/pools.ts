export type Chain = "ethereum" | "base" | "arbitrum" | "optimism";

export type ChainInfo = {
  id: Chain;
  name: string;
  color: string;
};

export const CHAINS: Record<Chain, ChainInfo> = {
  ethereum: { id: "ethereum", name: "Ethereum", color: "#627EEA" },
  base:     { id: "base",     name: "Base",     color: "#0052FF" },
  arbitrum: { id: "arbitrum", name: "Arbitrum", color: "#28A0F0" },
  optimism: { id: "optimism", name: "Optimism", color: "#FF0420" },
};

export type Token = {
  symbol: string;
  name: string;
  color: string;
  decimals: number;
  chain: Chain;
};

// "trustless" = non-custodial, on-chain, no counterparty (AMM pools, CCTP
// native burn-mint). "custodial" = you're trusting an operator to hold and
// return your funds — the distinction Anchorage/Fireblocks-style custody
// providers put front and center, ahead of price.
export type RiskTier = "trustless" | "custodial";

export type AmmPool = {
  kind: "amm";
  id: string;
  tokenA: string;
  tokenB: string;
  reserveA: number;
  reserveB: number;
  fee: number;
  protocol: "UniswapV2" | "UniswapV3" | "Curve" | "Balancer" | "CEX";
  address?: string;
  live?: boolean;
  chain: Chain;
  riskTier: RiskTier;
};

export type BridgeMode = "standard" | "fast";

// Models Circle's CCTP V2: native USDC burn-and-mint across chains, no
// liquidity pool / slippage involved. Standard Transfer is free but waits for
// source-chain finality; Fast Transfer charges a small fee for near-instant
// settlement via soft-finality attestation. Figures are illustrative,
// grounded in Circle's publicly documented ranges (Fast: 0-14bps, ~8-20s;
// Standard: free, ~13-15min from Ethereum) — see developers.circle.com/cctp/concepts/fees
export type BridgePool = {
  kind: "bridge";
  id: string;
  tokenA: string;
  tokenB: string;
  fee: number;
  mode: BridgeMode;
  timeSeconds: number;
  fromChain: Chain;
  toChain: Chain;
  protocol: "CCTP";
  riskTier: RiskTier;
};

export type Pool = AmmPool | BridgePool;

// CCTP only bridges USDC natively — other assets here are Ethereum-mainnet
// only, matching CCTP's actual scope. Chain-scoped USDC tokens are separate
// graph nodes since you can't AMM-swap between chains, only bridge.
export const TOKENS: Record<string, Token> = {
  ETH:       { symbol: "ETH",  name: "Ethereum",             color: "#627EEA", decimals: 18, chain: "ethereum" },
  USDC:      { symbol: "USDC", name: "USD Coin (Ethereum)",  color: "#2775CA", decimals: 6,  chain: "ethereum" },
  USDT:      { symbol: "USDT", name: "Tether",               color: "#26A17B", decimals: 6,  chain: "ethereum" },
  DAI:       { symbol: "DAI",  name: "Dai",                  color: "#F5AC37", decimals: 18, chain: "ethereum" },
  WBTC:      { symbol: "WBTC", name: "Wrapped Bitcoin",      color: "#F7931A", decimals: 8,  chain: "ethereum" },
  UNI:       { symbol: "UNI",  name: "Uniswap",              color: "#FF007A", decimals: 18, chain: "ethereum" },
  LINK:      { symbol: "LINK", name: "Chainlink",            color: "#375BD2", decimals: 18, chain: "ethereum" },
  ARB:       { symbol: "ARB",  name: "Arbitrum",             color: "#28A0F0", decimals: 18, chain: "ethereum" },
  MATIC:     { symbol: "MATIC",name: "Polygon",              color: "#8247E5", decimals: 18, chain: "ethereum" },
  USDC_BASE: { symbol: "USDC", name: "USD Coin (Base)",      color: "#2775CA", decimals: 6,  chain: "base" },
  USDC_ARB:  { symbol: "USDC", name: "USD Coin (Arbitrum)",  color: "#2775CA", decimals: 6,  chain: "arbitrum" },
  USDC_OP:   { symbol: "USDC", name: "USD Coin (Optimism)",  color: "#2775CA", decimals: 6,  chain: "optimism" },
};

type RawAmmPool = Omit<AmmPool, "kind" | "chain" | "riskTier">;

const RAW_POOLS: RawAmmPool[] = [
  // Uniswap V3
  { id: "eth-usdc-v3-05",  tokenA: "ETH",  tokenB: "USDC",  reserveA: 12000,    reserveB: 38400000,  fee: 0.0005, protocol: "UniswapV3", address: "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640" },
  { id: "eth-usdc-v3-3",   tokenA: "ETH",  tokenB: "USDC",  reserveA: 8000,     reserveB: 25600000,  fee: 0.003,  protocol: "UniswapV3", address: "0x8ad599c3A0ff1De082011EFDDc58f1908eb6e6D5" },
  { id: "eth-wbtc-v3",     tokenA: "ETH",  tokenB: "WBTC",  reserveA: 10000,    reserveB: 153,       fee: 0.003,  protocol: "UniswapV3", address: "0xCBCdF9626bC03E24f779434178A73a0B4bad62eD" },
  { id: "wbtc-usdc-v3",    tokenA: "WBTC", tokenB: "USDC",  reserveA: 500,      reserveB: 32500000,  fee: 0.003,  protocol: "UniswapV3", address: "0x99ac8cA7087fA4A2A1FB6357269965A2014ABc35" },
  { id: "uni-usdc-v3",     tokenA: "UNI",  tokenB: "ETH",   reserveA: 500000,   reserveB: 1563,      fee: 0.003,  protocol: "UniswapV3", address: "0x1d42064Fc4beb5F8aAF85F4617AE8b3b5B8Bd801" },
  { id: "link-usdc-v3",    tokenA: "LINK", tokenB: "ETH",   reserveA: 300000,   reserveB: 2000,      fee: 0.003,  protocol: "UniswapV3", address: "0xa6Cc3C2531FdaA6Ae1A3CA84c2855806728693e8" },
  { id: "arb-usdc-v3",     tokenA: "ARB",  tokenB: "ETH",   reserveA: 2000000,  reserveB: 1111,      fee: 0.003,  protocol: "UniswapV3", address: "0xC6962004f452bE9203591991D15f6b388e09E8D0" },
  // Uniswap V2
  { id: "eth-usdt-v2",     tokenA: "ETH",  tokenB: "USDT",  reserveA: 5000,     reserveB: 16000000,  fee: 0.003,  protocol: "UniswapV2", address: "0x0d4a11d5EEaaC28EC3F61d100daF4d40471f1852" },
  { id: "eth-dai-v2",      tokenA: "ETH",  tokenB: "DAI",   reserveA: 3000,     reserveB: 9600000,   fee: 0.003,  protocol: "UniswapV2", address: "0xA478c2975Ab1Ea89e8196811F51A7B7Ade33eB11" },
  { id: "wbtc-usdt-v2",    tokenA: "WBTC", tokenB: "USDT",  reserveA: 300,      reserveB: 19500000,  fee: 0.003,  protocol: "UniswapV2", address: "0x004375Dff511095CC5A197A54140a24eFEF3A416" },
  { id: "uni-eth-balancer",tokenA: "UNI",  tokenB: "ETH",   reserveA: 100000,   reserveB: 313,       fee: 0.002,  protocol: "Balancer",  address: "0xd3cF5941CC11f6C3f0f845C0a5574A87f72d0a63" },
  // Contract at this address is a plain V2-style pair, not a real Balancer
  // vault — labeled UniswapV2 to match what's actually on-chain (verified via token0()/token1()).
  { id: "link-eth-v2",     tokenA: "LINK", tokenB: "ETH",   reserveA: 80000,    reserveB: 533,       fee: 0.003,  protocol: "UniswapV2", address: "0xa2107FA5B38d9bbd2C461D6EDf11B11A50F6b974" },
  { id: "eth-matic-v2",    tokenA: "ETH",  tokenB: "MATIC", reserveA: 2000,     reserveB: 2600000,   fee: 0.003,  protocol: "UniswapV2", address: "0x819f3450dA6f110BA6Ea52195B3beaFa246062dE" },
  // Curve 3pool
  { id: "usdc-usdt-curve", tokenA: "USDC", tokenB: "USDT",  reserveA: 50000000, reserveB: 50000000,  fee: 0.0001, protocol: "Curve",     address: "0xbEbc44782C7dB0a1A60Cb6fe97d0b483032FF1C7" },
  { id: "usdc-dai-curve",  tokenA: "USDC", tokenB: "DAI",   reserveA: 40000000, reserveB: 40000000,  fee: 0.0001, protocol: "Curve",     address: "0xbEbc44782C7dB0a1A60Cb6fe97d0b483032FF1C7" },
  { id: "usdt-dai-curve",  tokenA: "USDT", tokenB: "DAI",   reserveA: 30000000, reserveB: 30000000,  fee: 0.0001, protocol: "Curve",     address: "0xbEbc44782C7dB0a1A60Cb6fe97d0b483032FF1C7" },
];

const TRUSTLESS_POOLS: AmmPool[] = RAW_POOLS.map((p) => ({
  ...p,
  kind: "amm",
  chain: "ethereum",
  riskTier: "trustless",
}));

// Illustrative custodial venues — deeper liquidity and a tighter effective
// spread than any single DEX pool, but you're trusting an operator to hold
// and return funds rather than a non-custodial contract. No on-chain address:
// a CEX doesn't publish its order book as queryable reserves, so these never
// carry a "live" badge — modeled with a fixed spread-as-fee and deep enough
// reserves that price impact is negligible at realistic trade sizes.
const CEX_POOLS: AmmPool[] = [
  { kind: "amm", id: "coinbase-eth-usdc", tokenA: "ETH", tokenB: "USDC", reserveA: 500_000, reserveB: 1_500_000_000, fee: 0.0003, protocol: "CEX", chain: "ethereum", riskTier: "custodial" },
  { kind: "amm", id: "kraken-eth-usdt",   tokenA: "ETH", tokenB: "USDT", reserveA: 300_000, reserveB: 900_000_000,   fee: 0.0004, protocol: "CEX", chain: "ethereum", riskTier: "custodial" },
];

export const DEFAULT_POOLS: AmmPool[] = [...TRUSTLESS_POOLS, ...CEX_POOLS];

function bridgePair(
  fromChain: Chain,
  toChain: Chain,
  tokenA: string,
  tokenB: string,
  standardTimeSeconds: number,
  fastTimeSeconds: number,
  fastFeeBps: number
): BridgePool[] {
  const pairId = `${fromChain}-${toChain}`;
  return [
    { kind: "bridge", id: `cctp-${pairId}-standard`, tokenA, tokenB, fee: 0, mode: "standard", timeSeconds: standardTimeSeconds, fromChain, toChain, protocol: "CCTP", riskTier: "trustless" },
    { kind: "bridge", id: `cctp-${pairId}-fast`,     tokenA, tokenB, fee: fastFeeBps / 10000, mode: "fast", timeSeconds: fastTimeSeconds, fromChain, toChain, protocol: "CCTP", riskTier: "trustless" },
  ];
}

// Full mesh across 4 domains — CCTP V2 supports direct chain-to-chain
// transfers, not just hub-and-spoke through Ethereum.
export const DEFAULT_BRIDGES: BridgePool[] = [
  ...bridgePair("ethereum", "base",     "USDC",      "USDC_BASE", 900, 15, 1),
  ...bridgePair("ethereum", "arbitrum", "USDC",      "USDC_ARB",  900, 15, 1),
  ...bridgePair("ethereum", "optimism", "USDC",      "USDC_OP",   900, 15, 1),
  ...bridgePair("base",     "arbitrum", "USDC_BASE", "USDC_ARB",  180, 10, 1),
  ...bridgePair("base",     "optimism", "USDC_BASE", "USDC_OP",   180, 10, 1),
  ...bridgePair("arbitrum", "optimism", "USDC_ARB",  "USDC_OP",   180, 10, 1),
];

export function mergeLiveData(
  pools: AmmPool[],
  live: Array<{ id: string; reserveA: number; reserveB: number; ok: boolean }>
): AmmPool[] {
  const liveMap = new Map(live.map((l) => [l.id, l]));
  return pools.map((p) => {
    const l = liveMap.get(p.id);
    if (l && l.ok && l.reserveA > 0 && l.reserveB > 0) {
      return { ...p, reserveA: l.reserveA, reserveB: l.reserveB, live: true };
    }
    return { ...p, live: false };
  });
}
