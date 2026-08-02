import { ethers } from "ethers";
import { Pool } from "./pools";

// Same public RPC used for pool reserves — gas price is free to read, no key
// needed. (Etherscan's gastracker was tried first but the provided key
// returned "Invalid API Key" on both V1 and V2 endpoints.)
const RPC_URL = "https://ethereum.publicnode.com";
const CMC_API_KEY = process.env.COINMARKETCAP_API_KEY;

// Rough, order-of-magnitude gas unit estimates per swap/bridge type.
// Bridge estimate represents the user-facing source-chain burn transaction;
// destination-chain mint is typically relayer-covered for Fast Transfer.
const GAS_UNITS: Record<string, number> = {
  UniswapV2: 120_000,
  UniswapV3: 150_000,
  Curve: 150_000,
  Balancer: 180_000,
  CCTP: 120_000,
};

// L2 execution is roughly two orders of magnitude cheaper than L1 for
// equivalent gas units — an approximation, not a live L2 gas oracle.
const L2_GAS_DISCOUNT = 0.02;

export type GasSnapshot = {
  gasPriceGwei: number;
  ethUsd: number;
  ts: number;
};

async function fetchEthUsdPrice(): Promise<number> {
  if (!CMC_API_KEY) return 0;
  try {
    const res = await fetch(
      "https://pro-api.coinmarketcap.com/v2/cryptocurrency/quotes/latest?symbol=ETH",
      { headers: { "X-CMC_PRO_API_KEY": CMC_API_KEY } }
    );
    if (!res.ok) return 0;
    const data = await res.json();
    return data?.data?.ETH?.[0]?.quote?.USD?.price ?? 0;
  } catch {
    return 0;
  }
}

export async function fetchGasSnapshot(): Promise<GasSnapshot> {
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const [feeData, ethUsd] = await Promise.all([provider.getFeeData(), fetchEthUsdPrice()]);
  const gasPriceGwei = Number(feeData.gasPrice ?? BigInt(0)) / 1e9;
  return { gasPriceGwei, ethUsd, ts: Date.now() };
}

// Pure — safe to call client-side. Only fetchGasSnapshot() touches the network/keys.
export function estimateHopGasUsd(pool: Pool, snapshot: GasSnapshot): number {
  if (!snapshot.gasPriceGwei || !snapshot.ethUsd) return 0;
  const gasUnits = GAS_UNITS[pool.protocol] ?? 150_000;
  const isL1 = pool.kind === "amm" ? pool.chain === "ethereum" : pool.fromChain === "ethereum" || pool.toChain === "ethereum";
  const discount = isL1 ? 1 : L2_GAS_DISCOUNT;
  const gasCostEth = gasUnits * snapshot.gasPriceGwei * 1e-9 * discount;
  return gasCostEth * snapshot.ethUsd;
}
