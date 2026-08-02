import { ethers } from "ethers";
import { DEFAULT_POOLS } from "./pools";

// Alchemy key's free-tier quota was already exhausted by another project,
// so default to the public RPC (verified working).
const RPC_URL = "https://ethereum.publicnode.com";

const PAIR_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
];

const V3_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() view returns (uint128)",
];

const CURVE_3POOL_ABI = [
  "function balances(uint256 i) view returns (uint256)",
];

export type LivePoolData = {
  id: string;
  reserveA: number;
  reserveB: number;
  ok: boolean;
};

const DECIMALS: Record<string, number> = {
  ETH: 18, WETH: 18, USDC: 6, USDT: 6, DAI: 18,
  WBTC: 8, UNI: 18, LINK: 18, ARB: 18, MATIC: 18,
};

// Real mainnet addresses, individually verified via token0()/token1() against
// each pool contract below — a prior version of this file hardcoded a
// `token0IsA` boolean per pool by hand, which was wrong for 2 of 6 pools and
// silently corrupted their reserve labeling. Deriving token0/token1 identity
// from these addresses at request time removes that entire class of bug.
const KNOWN_ADDRESSES: Record<string, string> = {
  "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2": "ETH", // WETH
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": "USDC",
  "0xdac17f958d2ee523a2206206994597c13d831ec7": "USDT",
  "0x6b175474e89094c44da98b954eedeac495271d0f": "DAI",
  "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599": "WBTC",
  "0x1f9840a85d5af5bf1d1762f925bdaddc4201f984": "UNI",
  "0x514910771af9ca656af840dff83e8264ecf986ca": "LINK",
  "0x7d1afa7b718fb893db30a3abc0cfc608aacfebb0": "MATIC",
};

function fromRaw(raw: bigint, symbol: string): number {
  return Number(raw) / 10 ** (DECIMALS[symbol] ?? 18);
}

// v3 virtual reserves from sqrtPriceX96 and liquidity — always in true
// on-chain token0/token1 order. Caller maps token0/token1 -> tokenA/tokenB
// afterward, once token0's real identity has been verified.
function v3VirtualReserves(sqrtPriceX96: bigint, liquidity: bigint, decimals0: number, decimals1: number) {
  const Q96 = BigInt(2) ** BigInt(96);
  const sqrtP = Number(sqrtPriceX96) / Number(Q96);
  const L = Number(liquidity);
  return {
    reserve0: L / sqrtP / 10 ** decimals0,
    reserve1: L * sqrtP / 10 ** decimals1,
  };
}

type PoolMeta = {
  id: string;
  address: string;
  type: "v2" | "v3" | "curve";
  idxA?: number; // curve only
  idxB?: number;
};

// Metadata only — tokenA/tokenB/fee/protocol live in pools.ts's DEFAULT_POOLS
// (single source of truth, keyed by id) so the two can no longer drift apart.
const POOL_META: PoolMeta[] = [
  { id: "eth-usdc-v3-05", address: "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640", type: "v3" },
  // eth-usdc-v3-3: falls back to mock (pool migrated to V3.1)
  { id: "eth-wbtc-v3", address: "0xcbcdf9626bc03e24f779434178a73a0b4bad62ed", type: "v3" },
  { id: "wbtc-usdc-v3", address: "0x99ac8ca7087fa4a2a1fb6357269965a2014abc35", type: "v3" },
  { id: "uni-usdc-v3", address: "0x1d42064fc4beb5f8aaf85f4617ae8b3b5b8bd801", type: "v3" },
  { id: "link-usdc-v3", address: "0xa6cc3c2531fdaa6ae1a3ca84c2855806728693e8", type: "v3" },
  // arb-usdc-v3: falls back to mock (address unverified)
  { id: "eth-usdt-v2", address: "0x0d4a11d5eeaac28ec3f61d100daf4d40471f1852", type: "v2" },
  { id: "eth-dai-v2", address: "0xa478c2975ab1ea89e8196811f51a7b7ade33eb11", type: "v2" },
  // wbtc-usdt-v2: falls back to mock (address actually points to a WBTC/USDC pool, verified on-chain)
  { id: "link-eth-v2", address: "0xa2107fa5b38d9bbd2c461d6edf11b11a50f6b974", type: "v2" },
  { id: "eth-matic-v2", address: "0x819f3450da6f110ba6ea52195b3beafa246062de", type: "v2" },
  // Curve 3pool coin ordering verified on-chain: coins(0)=DAI, coins(1)=USDC, coins(2)=USDT
  { id: "usdc-usdt-curve", address: "0xbebc44782c7db0a1a60cb6fe97d0b483032ff1c7", type: "curve", idxA: 1, idxB: 2 },
  { id: "usdc-dai-curve", address: "0xbebc44782c7db0a1a60cb6fe97d0b483032ff1c7", type: "curve", idxA: 1, idxB: 0 },
  { id: "usdt-dai-curve", address: "0xbebc44782c7db0a1a60cb6fe97d0b483032ff1c7", type: "curve", idxA: 2, idxB: 0 },
];

const poolTokens = new Map(DEFAULT_POOLS.map((p) => [p.id, { tokenA: p.tokenA, tokenB: p.tokenB }]));

export async function fetchLivePoolData(): Promise<LivePoolData[]> {
  const provider = new ethers.JsonRpcProvider(RPC_URL);

  const results = await Promise.allSettled(
    POOL_META.map(async (meta) => {
      const tokens = poolTokens.get(meta.id);
      if (!tokens) throw new Error(`no DEFAULT_POOLS entry for ${meta.id}`);
      const { tokenA, tokenB } = tokens;

      if (meta.type === "curve") {
        const contract = new ethers.Contract(meta.address, CURVE_3POOL_ABI, provider);
        const [balA, balB] = await Promise.all([contract.balances(meta.idxA!), contract.balances(meta.idxB!)]);
        return { id: meta.id, reserveA: fromRaw(balA, tokenA), reserveB: fromRaw(balB, tokenB), ok: true };
      }

      const abi = meta.type === "v3" ? V3_ABI : PAIR_ABI;
      const contract = new ethers.Contract(meta.address, abi, provider);
      const [token0, token1] = await Promise.all([contract.token0(), contract.token1()]);
      const symbol0 = KNOWN_ADDRESSES[token0.toLowerCase()];
      const symbol1 = KNOWN_ADDRESSES[token1.toLowerCase()];

      // Determine which on-chain slot (0 or 1) is tokenA, verified against
      // real addresses rather than assumed — a mismatch here means either a
      // wrong address or an unexpected pair, so fail closed to mock data.
      let token0IsA: boolean;
      if (symbol0 === tokenA && symbol1 === tokenB) token0IsA = true;
      else if (symbol0 === tokenB && symbol1 === tokenA) token0IsA = false;
      else throw new Error(`${meta.id}: on-chain pair (${symbol0}/${symbol1}) doesn't match expected (${tokenA}/${tokenB})`);

      const decA = DECIMALS[tokenA] ?? 18;
      const decB = DECIMALS[tokenB] ?? 18;

      if (meta.type === "v3") {
        const [slot0Result, liq] = await Promise.all([contract.slot0(), contract.liquidity()]);
        const { reserve0, reserve1 } = v3VirtualReserves(
          slot0Result[0],
          liq,
          token0IsA ? decA : decB,
          token0IsA ? decB : decA,
        );
        return {
          id: meta.id,
          reserveA: token0IsA ? reserve0 : reserve1,
          reserveB: token0IsA ? reserve1 : reserve0,
          ok: true,
        };
      }

      // v2
      const [r0, r1] = await contract.getReserves();
      return {
        id: meta.id,
        reserveA: fromRaw(token0IsA ? r0 : r1, tokenA),
        reserveB: fromRaw(token0IsA ? r1 : r0, tokenB),
        ok: true,
      };
    })
  );

  return results.map((r, i) => {
    if (r.status === "fulfilled") return r.value;
    console.warn(`Pool ${POOL_META[i].id} fetch failed:`, (r as PromiseRejectedResult).reason?.message);
    return { id: POOL_META[i].id, reserveA: 0, reserveB: 0, ok: false };
  });
}
