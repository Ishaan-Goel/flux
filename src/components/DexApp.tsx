"use client";

import { useState, useTransition, useCallback, useEffect, useRef, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Zap, ArrowDownUp, RefreshCw, AlertTriangle, ChevronRight, Clock,
  Activity, Timer, ExternalLink, Wifi, Fuel, Radar, ShieldCheck, ShieldAlert,
} from "lucide-react";
import { findBestRoutes, findRoutesForExactOutput, SplitRoute, DEFAULT_OPPORTUNITY_COST_APR } from "@/lib/router";
import { DEFAULT_POOLS, DEFAULT_BRIDGES, TOKENS, CHAINS, mergeLiveData, Pool, AmmPool } from "@/lib/pools";
import { estimateHopGasUsd, GasSnapshot } from "@/lib/gas";
import { poolOracleDivergence, OraclePrices } from "@/lib/oracle";
import { PillButton } from "./ui/pill-button";
import { Card, GlowCard } from "./ui/glow-card";
import { Tag } from "./ui/tag";
import PoolGraph from "./PoolGraph";

// This app is a dense routing visualizer, not a marketing surface — it needs
// to distinguish ~7 protocol/venue types at a glance, which a strict
// single-accent palette can't do. Per-protocol hues are a deliberate,
// disclosed exception to the reference system's "mint is the only chromatic
// voice" rule; every other surface (backgrounds, borders, buttons, cards)
// follows the token system exactly.
const PROTOCOL_COLORS: Record<string, string> = {
  UniswapV3: "#FF007A",
  UniswapV2: "#a78bfa",
  Curve:     "#60a5fa",
  Balancer:  "#34d399",
  CEX:       "#fb923c",
  CCTP_fast: "#97fcd7",
  CCTP_standard: "#33998c",
};

function hopColorKey(protocol: string, mode?: string): string {
  return protocol === "CCTP" ? `CCTP_${mode}` : protocol;
}

function hopShortLabel(protocol: string, mode?: string): string {
  if (protocol === "CCTP") return mode === "fast" ? "⚡Fast" : "CCTP";
  if (protocol === "UniswapV3") return "V3";
  if (protocol === "UniswapV2") return "V2";
  return protocol.slice(0, 4);
}

function tokenLabel(key: string): string {
  const t = TOKENS[key];
  if (!t) return key;
  return t.chain === "ethereum" ? t.symbol : `${t.symbol} (${CHAINS[t.chain].name})`;
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} hr`;
}

function formatUsd(v: number): string {
  if (!v) return "—";
  if (v < 0.01) return "<$0.01";
  return `$${v.toFixed(2)}`;
}

function divergenceColor(d: number | null): string {
  if (d === null) return "text-mist-gray/50";
  if (d > 0.02) return "text-red-400";
  if (d > 0.005) return "text-yellow-300";
  return "text-mint-glow";
}

// ── token selector ────────────────────────────────────────────────────────────
function TokenBtn({ value, onChange, exclude }: { value: string; onChange: (key: string) => void; exclude: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const token = TOKENS[value];

  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 bg-midnight-tide/60 hover:bg-midnight-tide border border-charcoal-hairline rounded-[60px] px-4 py-2 text-pure-light font-body text-sm transition-colors"
      >
        <span className="w-5 h-5 flex items-center justify-center text-xs font-bold" style={{ color: token.color }}>
          {token.symbol[0]}
        </span>
        {token.symbol}
        {token.chain !== "ethereum" && (
          <span className="text-[9px] px-1.5 py-0.5 rounded-[60px] border" style={{ borderColor: CHAINS[token.chain].color, color: CHAINS[token.chain].color }}>
            {CHAINS[token.chain].name}
          </span>
        )}
        <span className="text-mist-gray text-xs">▾</span>
      </button>
      {open && (
        <div className="absolute top-full mt-1 left-0 z-50 bg-shadow-teal border border-charcoal-hairline rounded-xl min-w-[190px] shadow-glow max-h-80 overflow-y-auto sidebar-scroll">
          {Object.entries(TOKENS).filter(([key]) => key !== exclude).map(([key, t]) => (
            <button key={key} onClick={() => { onChange(key); setOpen(false); }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-midnight-tide/60 font-body text-xs transition-colors ${key === value ? "bg-midnight-tide/60" : ""}`}>
              <span className="font-bold" style={{ color: t.color }}>{t.symbol[0]}</span>
              <div>
                <div className="text-pure-light flex items-center gap-1.5">
                  {t.symbol}
                  {t.chain !== "ethereum" && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded-[60px] border" style={{ borderColor: CHAINS[t.chain].color, color: CHAINS[t.chain].color }}>
                      {CHAINS[t.chain].name}
                    </span>
                  )}
                </div>
                <div className="text-mist-gray text-xs">{t.name}</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── block progress bar ────────────────────────────────────────────────────────
function BlockBar({ value, max, color = "bg-mint-glow", blocks = 20 }: { value: number; max: number; color?: string; blocks?: number }) {
  const filled = Math.floor((value / max) * blocks);
  return (
    <div className="flex gap-0.5">
      {Array.from({ length: blocks }, (_, i) => (
        <div key={i} className={`w-2 h-2.5 rounded-sm transition-all duration-300 ${i < filled ? color : "bg-white/10"}`} />
      ))}
    </div>
  );
}

const DEADLINE_OPTIONS: Array<{ label: string; value: number | undefined }> = [
  { label: "Unlimited", value: undefined },
  { label: "5 min", value: 300 },
  { label: "1 min", value: 60 },
  { label: "30s", value: 30 },
];

type SwapMode = "exact-in" | "exact-out";

// Small pill-segmented control, reused for the three binary/quaternary toggles
function SegmentedControl<T extends string>({ options, value, onChange }: { options: Array<{ label: string; value: T }>; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1.5">
      {options.map(opt => (
        <button key={opt.label}
          onClick={() => onChange(opt.value)}
          className={`flex-1 text-xs py-2 rounded-[60px] border transition-colors font-body ${
            value === opt.value
              ? "bg-mint-glow border-mint-glow text-midnight-tide font-medium"
              : "bg-transparent border-charcoal-hairline text-mist-gray hover:border-mint-glow/50"
          }`}>
          {opt.label}
        </button>
      ))}
    </div>
  );
}

// ── main component ────────────────────────────────────────────────────────────
export default function DexApp() {
  const [tokenIn, setTokenIn] = useState("ETH");
  const [tokenOut, setTokenOut] = useState("USDC");
  const [swapMode, setSwapMode] = useState<SwapMode>("exact-in");
  const [amount, setAmount] = useState("1");
  const [deadline, setDeadline] = useState<number | undefined>(undefined);
  const [includeCustodial, setIncludeCustodial] = useState(false);
  const [result, setResult] = useState<SplitRoute | null>(null);
  const [requiredAmountIn, setRequiredAmountIn] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ammPools, setAmmPools] = useState<AmmPool[]>(DEFAULT_POOLS);
  const [liveStatus, setLiveStatus] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const [lastFetch, setLastFetch] = useState<number | null>(null);
  const [gasSnapshot, setGasSnapshot] = useState<GasSnapshot | null>(null);
  const [oraclePrices, setOraclePrices] = useState<OraclePrices | null>(null);
  const [isPending, startTransition] = useTransition();
  const [history, setHistory] = useState<Array<{ tokenIn: string; tokenOut: string; amount: string; out: string; ts: number }>>([]);

  // Once live data has loaded, never let a pool whose fetch failed compete on
  // its stale fallback numbers — mock reserves can look artificially
  // attractive (e.g. implying a wildly stale ETH price) and get selected over
  // an accurate live pool purely because the router doesn't know the data is
  // fake. CEX pools (no on-chain address) are exempt — they're intentionally
  // unfetchable, not failed fetches. Before the first successful fetch,
  // nothing is filtered so the app stays usable while data is loading or if
  // the live layer is down entirely.
  const pools: Pool[] = useMemo(() => {
    const usable = liveStatus === "ok" ? ammPools.filter(p => !p.address || p.live) : ammPools;
    return [...usable, ...DEFAULT_BRIDGES];
  }, [ammPools, liveStatus]);

  const fetchAll = useCallback(async () => {
    setLiveStatus("loading");
    try {
      const [poolsRes, gasRes, oracleRes] = await Promise.all([fetch("/api/pools"), fetch("/api/gas"), fetch("/api/oracle")]);
      if (!poolsRes.ok) throw new Error("pools fetch failed");
      const { pools: live, ts } = await poolsRes.json();
      setAmmPools(mergeLiveData(DEFAULT_POOLS, live));
      setLiveStatus("ok");
      setLastFetch(ts);
      if (gasRes.ok) setGasSnapshot(await gasRes.json());
      if (oracleRes.ok) {
        const { prices } = await oracleRes.json();
        setOraclePrices(prices);
      }
    } catch {
      setLiveStatus("error");
    }
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  function handleFind() {
    const amt = parseFloat(amount);
    startTransition(() => {
      if (swapMode === "exact-in") {
        const res = findBestRoutes(tokenIn, tokenOut, amt, pools, DEFAULT_OPPORTUNITY_COST_APR, deadline, includeCustodial);
        setResult(res);
        setRequiredAmountIn(null);
        if (res) {
          setNotice(null);
          setHistory(h => [{
            tokenIn, tokenOut, amount,
            out: res.totalAmountOut.toLocaleString(undefined, { maximumFractionDigits: 4 }),
            ts: Date.now()
          }, ...h].slice(0, 8));
        } else {
          setNotice(
            deadline !== undefined
              ? `No route settles within ${formatDuration(deadline)} — loosen the deadline or pick a different pair.`
              : "No route found between these tokens."
          );
        }
      } else {
        const solved = findRoutesForExactOutput(tokenIn, tokenOut, amt, pools, DEFAULT_OPPORTUNITY_COST_APR, deadline, includeCustodial);
        setResult(solved?.route ?? null);
        setRequiredAmountIn(solved?.requiredAmountIn ?? null);
        if (solved) {
          setNotice(null);
          setHistory(h => [{
            tokenIn, tokenOut,
            amount: solved.requiredAmountIn.toLocaleString(undefined, { maximumFractionDigits: 4 }),
            out: amt.toLocaleString(undefined, { maximumFractionDigits: 4 }),
            ts: Date.now()
          }, ...h].slice(0, 8));
        } else {
          setNotice("Target output unreachable — the pools involved don't have enough depth to ever produce that much, or no path fits the deadline.");
        }
      }
    });
  }

  function handleSwap() {
    setTokenIn(tokenOut);
    setTokenOut(tokenIn);
    setResult(null);
    setRequiredAmountIn(null);
  }

  const liveAmmCount = ammPools.filter(p => p.live).length;
  const impactPct = result ? result.weightedPriceImpact * 100 : 0;
  const impactColor = impactPct > 5 ? "text-red-400" : impactPct > 1 ? "text-yellow-300" : "text-mint-glow";

  const totalGasUsd = useMemo(() => {
    if (!result || !gasSnapshot) return 0;
    return result.routes.reduce(
      (sum, r) => sum + r.hops.reduce((s, h) => s + estimateHopGasUsd(h.pool, gasSnapshot), 0),
      0
    );
  }, [result, gasSnapshot]);

  const hasCrossChain = result?.routes.some(r => r.hops.some(h => h.pool.kind === "bridge")) ?? false;
  const hasCustodial = result?.routes.some(r => r.hops.some(h => h.pool.kind === "amm" && h.pool.riskTier === "custodial")) ?? false;

  const maxDivergence = useMemo(() => {
    if (!result || !oraclePrices) return null;
    let max: number | null = null;
    for (const route of result.routes) {
      for (const hop of route.hops) {
        if (hop.pool.kind !== "amm") continue;
        const d = poolOracleDivergence(hop.pool, oraclePrices);
        if (d !== null && (max === null || d > max)) max = d;
      }
    }
    return max;
  }, [result, oraclePrices]);

  return (
    <div className="min-h-screen bg-forest-depths text-pure-light font-body flex flex-col md:flex-row">

      {/* ── Left Sidebar ────────────────────────────────────────── */}
      <div className="w-full md:w-64 border-b md:border-b-0 md:border-r border-charcoal-hairline p-4 flex flex-col flex-shrink-0">

        {/* Data source status */}
        <Card className="mb-5 p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <div className={`w-1.5 h-1.5 rounded-full ${liveStatus === "ok" ? "bg-mint-glow" : liveStatus === "loading" ? "bg-yellow-300 animate-pulse" : liveStatus === "error" ? "bg-red-400" : "bg-mist-gray/40"}`} />
              <span className="text-mist-gray text-xs uppercase tracking-wider">On-Chain Data</span>
            </div>
            <button onClick={fetchAll} className="text-mist-gray hover:text-mint-glow transition-colors">
              <RefreshCw size={10} className={liveStatus === "loading" ? "animate-spin" : ""} />
            </button>
          </div>
          <div className="text-xs text-mist-gray">
            {liveStatus === "loading" && "Fetching mainnet..."}
            {liveStatus === "ok" && <><span className="text-mint-glow">{liveAmmCount}/{ammPools.length}</span> pools live</>}
            {liveStatus === "error" && <span className="text-red-400">RPC error — using mock</span>}
            {liveStatus === "idle" && "Not connected"}
          </div>
          {gasSnapshot && gasSnapshot.ethUsd > 0 && (
            <div className="text-xs text-mist-gray/70 flex items-center gap-1">
              <Fuel size={9} /> {gasSnapshot.gasPriceGwei.toFixed(2)} gwei · ETH ${gasSnapshot.ethUsd.toFixed(0)}
            </div>
          )}
          {oraclePrices && (
            <div className="text-xs text-mist-gray/70 flex items-center gap-1">
              <Radar size={9} /> Pyth oracle: {Object.keys(oraclePrices).length} feeds live
            </div>
          )}
          {lastFetch && (
            <div className="text-mist-gray/50 text-xs">
              Updated {Math.round((Date.now() - lastFetch) / 1000)}s ago
            </div>
          )}
        </Card>

        {/* Route history */}
        <div className="mb-auto">
          <span className="text-mist-gray text-xs uppercase tracking-wider block mb-2">Route History</span>
          {history.length === 0 ? (
            <div className="text-mist-gray/50 text-xs text-center py-3">No routes yet</div>
          ) : (
            <div className="space-y-1 max-h-48 overflow-y-auto sidebar-scroll">
              {history.map((h, i) => (
                <Card key={i} className="p-2 text-xs">
                  <div className="text-pure-light/80">{tokenLabel(h.tokenIn)} → {tokenLabel(h.tokenOut)}</div>
                  <div className="text-mist-gray">{h.amount} → {h.out}</div>
                </Card>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-4 pt-4 border-t border-charcoal-hairline space-y-1.5">
          <a href="https://developers.circle.com/cctp/concepts/fees" target="_blank" rel="noopener noreferrer"
            className="flex items-center gap-1 text-mist-gray hover:text-mint-glow text-xs transition-colors">
            <ExternalLink size={10} />
            CCTP V2 fee docs
          </a>
          <a href="https://arxiv.org/abs/2607.22540" target="_blank" rel="noopener noreferrer"
            className="flex items-center gap-1 text-mist-gray hover:text-mint-glow text-xs transition-colors">
            <ExternalLink size={10} />
            arXiv:2607.22540
          </a>
        </div>
      </div>

      {/* ── Main Content ─────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0">

        {/* Top bar */}
        <div className="border-b border-charcoal-hairline px-4 py-3 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-4">
            <h1 className="text-sm font-body text-pure-light">Cross-Chain Multi-Path Optimizer</h1>
            <div className="text-xs text-mist-gray hidden lg:block">Convex Allocation · CCTP-Style Bridging · Time-Aware Certificate</div>
          </div>
          <div className="flex items-center gap-3 text-xs text-mist-gray">
            <div className="flex items-center gap-1">
              <div className={`w-1.5 h-1.5 rounded-full ${liveStatus === "ok" ? "bg-mint-glow" : "bg-mist-gray/30"}`} />
              {liveStatus === "ok" ? "Mainnet" : "Simulation"}
            </div>
            <div className="flex items-center gap-1">
              <Activity size={10} />
              {liveAmmCount} live pools
            </div>
          </div>
        </div>

        {/* Swap card area */}
        <div className="flex-1 flex flex-col items-center justify-start overflow-y-auto p-6 gap-4 sidebar-scroll">

          {/* Swap input */}
          <GlowCard className="w-full max-w-lg p-6 space-y-4">
            {/* Exact-in / exact-out mode toggle */}
            <SegmentedControl
              options={[{ label: "Exact Input", value: "exact-in" as SwapMode }, { label: "Exact Output", value: "exact-out" as SwapMode }]}
              value={swapMode}
              onChange={v => { setSwapMode(v); setResult(null); setRequiredAmountIn(null); }}
            />

            <div className="text-mist-gray text-xs uppercase tracking-wider">
              {swapMode === "exact-in" ? "You Pay" : "You Want"}
            </div>
            <div className="flex items-center gap-3">
              <input
                type="number" value={amount} min="0" step="any"
                onChange={e => { setAmount(e.target.value); setResult(null); setRequiredAmountIn(null); }}
                className="flex-1 bg-transparent text-3xl font-display text-pure-light outline-none placeholder-mist-gray/30 min-w-0"
                placeholder="0.0"
              />
              <TokenBtn value={tokenIn} onChange={s => { setTokenIn(s); setResult(null); setRequiredAmountIn(null); }} exclude={tokenOut} />
            </div>

            <div className="flex justify-center">
              <button onClick={handleSwap}
                className="rounded-full border border-charcoal-hairline bg-midnight-tide/40 hover:bg-midnight-tide p-2.5 transition-colors text-mist-gray hover:text-mint-glow">
                <ArrowDownUp size={14} />
              </button>
            </div>

            <div className="text-mist-gray text-xs uppercase tracking-wider">
              {swapMode === "exact-in" ? "You Receive" : "Required Input"}
            </div>
            <div className="flex items-center gap-3">
              <div className="flex-1 text-3xl font-display min-w-0 truncate">
                {swapMode === "exact-in"
                  ? (result ? result.totalAmountOut.toLocaleString(undefined, { maximumFractionDigits: 6 }) : <span className="text-mist-gray/30">—</span>)
                  : (requiredAmountIn !== null ? requiredAmountIn.toLocaleString(undefined, { maximumFractionDigits: 6 }) : <span className="text-mist-gray/30">—</span>)
                }
              </div>
              <TokenBtn value={tokenOut} onChange={s => { setTokenOut(s); setResult(null); setRequiredAmountIn(null); }} exclude={tokenIn} />
            </div>

            {result && (
              <div className="flex items-center justify-between text-xs text-mist-gray pt-2 border-t border-charcoal-hairline">
                <span>
                  1 {tokenLabel(tokenIn)} ≈ {(result.totalAmountOut / (swapMode === "exact-in" ? parseFloat(amount) : (requiredAmountIn ?? 1))).toLocaleString(undefined, { maximumFractionDigits: 4 })} {tokenLabel(tokenOut)}
                </span>
                <span className={impactColor}>{impactPct.toFixed(3)}% impact</span>
              </div>
            )}

            {/* Deadline control */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-1.5 text-mist-gray text-xs uppercase tracking-wider">
                <Timer size={11} /> Max Settlement Time
              </div>
              <SegmentedControl options={DEADLINE_OPTIONS.map(o => ({ label: o.label, value: o.value === undefined ? "__none__" : String(o.value) }))}
                value={deadline === undefined ? "__none__" : String(deadline)}
                onChange={v => { setDeadline(v === "__none__" ? undefined : Number(v)); setResult(null); setRequiredAmountIn(null); }}
              />
              <div className="text-mist-gray/60 text-xs leading-relaxed">
                A tight deadline mechanically forces CCTP Fast Transfer over Standard when bridging is required — this is what actually justifies Fast&apos;s fee, not a smooth discount rate.
              </div>
            </div>

            {/* Counterparty risk control */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-1.5 text-mist-gray text-xs uppercase tracking-wider">
                {includeCustodial ? <ShieldAlert size={11} /> : <ShieldCheck size={11} />} Counterparty Risk
              </div>
              <SegmentedControl
                options={[{ label: "Trustless Only", value: "trustless" }, { label: "Include Custodial", value: "custodial" }]}
                value={includeCustodial ? "custodial" : "trustless"}
                onChange={v => { setIncludeCustodial(v === "custodial"); setResult(null); setRequiredAmountIn(null); }}
              />
              <div className="text-mist-gray/60 text-xs leading-relaxed">
                Trustless-only excludes custodial venues (CEX-style) by default, mirroring how custody providers treat counterparty risk as the first filter — ahead of price, not behind it.
              </div>
            </div>

            <PillButton onClick={handleFind}
              disabled={isPending || !amount || parseFloat(amount) <= 0 || tokenIn === tokenOut}
              className="w-full"
            >
              {isPending ? (
                <span className="animate-pulse">Computing optimal routes…</span>
              ) : (
                <><Zap size={14} /> {swapMode === "exact-in" ? "Find Best Route" : "Solve Required Input"}</>
              )}
            </PillButton>

            {notice && (
              <div className="flex items-center gap-2 text-xs text-yellow-300 border border-yellow-300/20 bg-yellow-300/5 rounded-xl px-3 py-2.5">
                <AlertTriangle size={12} className="flex-shrink-0" />
                {notice}
              </div>
            )}
          </GlowCard>

          {/* Route graph */}
          <AnimatePresence>
            {result && (
              <motion.div key="graph"
                initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                className="w-full max-w-lg"
              >
                <Card className="p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-mint-glow" />
                      <span className="text-mist-gray text-xs uppercase tracking-wider">Route Graph</span>
                    </div>
                    <div className="flex gap-3 text-xs text-mist-gray/50 flex-wrap justify-end">
                      {Object.entries(PROTOCOL_COLORS).map(([p, c]) => (
                        <span key={p} className="flex items-center gap-1">
                          <span className="w-2 h-0.5 inline-block" style={{ backgroundColor: c }} />
                          {p === "UniswapV3" ? "V3" : p === "UniswapV2" ? "V2" : p === "CCTP_fast" ? "CCTP Fast" : p === "CCTP_standard" ? "CCTP Std" : p}
                        </span>
                      ))}
                    </div>
                  </div>
                  <PoolGraph result={result} tokenIn={tokenIn} tokenOut={tokenOut} />
                </Card>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* ── Right Sidebar ─────────────────────────────────────────── */}
      <div className="w-full md:w-80 border-t md:border-t-0 md:border-l border-charcoal-hairline flex flex-col flex-shrink-0">
        <div className="flex-1 overflow-y-auto p-4 space-y-3 sidebar-scroll">

          {/* Routing Status */}
          <Card className="p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <div className={`w-1.5 h-1.5 rounded-full ${result ? "bg-mint-glow" : "bg-mist-gray/30"}`} />
                <span className="text-mist-gray text-xs uppercase tracking-wider">Routing Status</span>
              </div>
              <span className="text-xs text-mist-gray/70">{result ? "COMPLETE" : "IDLE"}</span>
            </div>
            {result ? (
              <div className="space-y-3">
                <div className="flex justify-between items-end">
                  <span className="text-mist-gray text-xs">Output</span>
                  <span className="text-xl font-display text-pure-light">
                    {result.totalAmountOut.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                  </span>
                </div>
                <div className="text-mist-gray text-xs -mt-2 text-right">{tokenLabel(tokenOut)}</div>
                <div className="flex justify-between text-xs text-mist-gray">
                  <span>Paths used</span>
                  <span className="text-pure-light">{result.routes.length}</span>
                </div>
                <div className="flex justify-between text-xs text-mist-gray">
                  <span>Price impact</span>
                  <span className={impactColor}>{impactPct.toFixed(3)}%</span>
                </div>
                <div className="flex justify-between text-xs text-mist-gray">
                  <span className="flex items-center gap-1"><Clock size={10} /> Settlement time</span>
                  <span className="text-pure-light">{formatDuration(result.settlementTimeSeconds)}</span>
                </div>
                <div className="flex justify-between text-xs text-mist-gray">
                  <span className="flex items-center gap-1"><Fuel size={10} /> Est. gas cost</span>
                  <span className="text-pure-light">{formatUsd(totalGasUsd)}</span>
                </div>
                {maxDivergence !== null && (
                  <div className="flex justify-between text-xs text-mist-gray">
                    <span className="flex items-center gap-1"><Radar size={10} /> Max vs Pyth oracle</span>
                    <span className={divergenceColor(maxDivergence)}>{(maxDivergence * 100).toFixed(3)}%</span>
                  </div>
                )}
                {hasCrossChain && (
                  <div className="text-xs text-mint-glow/80 border-t border-charcoal-hairline pt-2 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-mint-glow flex-shrink-0" />
                    Route includes CCTP-style cross-chain bridging
                  </div>
                )}
                {hasCustodial ? (
                  <div className="text-xs text-orange-300/90 border-t border-charcoal-hairline pt-2 flex items-center gap-1">
                    <ShieldAlert size={10} className="flex-shrink-0" />
                    Route includes a custodial venue — counterparty risk, not just price
                  </div>
                ) : (
                  <div className="text-xs text-mint-glow/70 border-t border-charcoal-hairline pt-2 flex items-center gap-1">
                    <ShieldCheck size={10} className="flex-shrink-0" />
                    Fully trustless — no custodial counterparty
                  </div>
                )}
              </div>
            ) : (
              <div className="text-mist-gray/50 text-xs text-center py-2">Enter an amount and click Find Best Route</div>
            )}
          </Card>

          {/* Optimality Certificate */}
          {result && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
              <Card className="p-4">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <div className={`w-1.5 h-1.5 rounded-full ${result.optimalityCertificate.isOptimal ? "bg-mint-glow" : "bg-yellow-300"}`} />
                    <span className="text-mist-gray text-xs uppercase tracking-wider">Optimality</span>
                  </div>
                  <span className={`text-xs ${result.optimalityCertificate.isOptimal ? "text-mint-glow" : "text-yellow-300"}`}>
                    {result.optimalityCertificate.isOptimal ? "CERTIFIED" : "APPROX"}
                  </span>
                </div>
                <div className="text-xs text-mist-gray mb-3">
                  Time-discounted marginal rate spread across active paths
                </div>
                <div className="flex justify-between items-end mb-2">
                  <span className="text-mist-gray text-xs">Δ Rate</span>
                  <span className="text-lg font-display text-pure-light">
                    {result.optimalityCertificate.rateDifferencePercent.toFixed(3)}%
                  </span>
                </div>
                <BlockBar
                  value={Math.max(0, 100 - result.optimalityCertificate.rateDifferencePercent * 10)}
                  max={100}
                  color={result.optimalityCertificate.isOptimal ? "bg-mint-glow" : "bg-yellow-300"}
                />
                <div className="flex justify-between mt-1 text-mist-gray/50 text-xs">
                  <span>suboptimal</span><span>optimal</span>
                </div>
                <div className="space-y-2 mt-3">
                  {result.optimalityCertificate.marginalRates.map((rate, i) => (
                    <div key={i} className="flex items-center gap-2 text-xs">
                      <span className="text-mist-gray w-12">Path {i + 1}</span>
                      <div className="flex-1 bg-white/8 h-1.5 rounded-full overflow-hidden">
                        <div className="h-full bg-mint-glow" style={{ width: `${(rate / Math.max(...result.optimalityCertificate.marginalRates)) * 100}%` }} />
                      </div>
                      <span className="text-mist-gray w-20 text-right">{rate.toExponential(2)}</span>
                    </div>
                  ))}
                </div>
              </Card>
            </motion.div>
          )}

          {/* Route Breakdown */}
          {result && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}>
              <Card className="p-4">
                <div className="flex items-center gap-2 mb-3">
                  <div className="w-1.5 h-1.5 rounded-full bg-mint-glow" />
                  <span className="text-mist-gray text-xs uppercase tracking-wider">Path Breakdown</span>
                </div>
                <div className="space-y-2">
                  {result.routes.map((route, i) => {
                    const routeGasUsd = gasSnapshot
                      ? route.hops.reduce((s, h) => s + estimateHopGasUsd(h.pool, gasSnapshot), 0)
                      : 0;
                    const routeDivergence = oraclePrices
                      ? route.hops.reduce<number | null>((max, h) => {
                          if (h.pool.kind !== "amm") return max;
                          const d = poolOracleDivergence(h.pool, oraclePrices);
                          if (d === null) return max;
                          return max === null || d > max ? d : max;
                        }, null)
                      : null;
                    return (
                      <div key={i} className="border border-charcoal-hairline rounded-xl p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1 flex-wrap">
                            {route.hops.map((hop, hi) => {
                              const colorKey = hopColorKey(hop.pool.protocol, hop.pool.kind === "bridge" ? hop.pool.mode : undefined);
                              const color = PROTOCOL_COLORS[colorKey] || "#888";
                              return (
                                <span key={hi} className="flex items-center gap-1 text-xs">
                                  {hi === 0 && <span style={{ color: TOKENS[tokenIn]?.color }} className="font-bold">{tokenLabel(tokenIn)}</span>}
                                  <ChevronRight size={8} className="text-mist-gray/40" />
                                  <span className="px-1.5 py-0.5 rounded-[60px] text-xs" style={{ color, backgroundColor: color + "18" }}>
                                    {hopShortLabel(hop.pool.protocol, hop.pool.kind === "bridge" ? hop.pool.mode : undefined)}
                                  </span>
                                  <ChevronRight size={8} className="text-mist-gray/40" />
                                  <span style={{ color: TOKENS[hop.tokenOut]?.color }} className="font-bold">{tokenLabel(hop.tokenOut)}</span>
                                </span>
                              );
                            })}
                          </div>
                          <span className="text-mint-glow font-medium text-sm ml-2">{(route.fraction * 100).toFixed(0)}%</span>
                        </div>
                        <div className="flex gap-2 text-xs text-mist-gray/70 border-t border-charcoal-hairline pt-1.5 flex-wrap">
                          <span>{route.amountIn.toLocaleString(undefined, { maximumFractionDigits: 4 })} → {route.amountOut.toLocaleString(undefined, { maximumFractionDigits: 4 })}</span>
                          <span className="flex items-center gap-0.5"><Clock size={9} />{formatDuration(route.totalTimeSeconds)}</span>
                          {gasSnapshot && <span className="flex items-center gap-0.5"><Fuel size={9} />{formatUsd(routeGasUsd)}</span>}
                          {routeDivergence !== null && (
                            <span className={`flex items-center gap-0.5 ${divergenceColor(routeDivergence)}`}>
                              <Radar size={9} />{(routeDivergence * 100).toFixed(2)}% vs oracle
                            </span>
                          )}
                          {route.hops.some(h => h.pool.kind === "amm" && h.pool.riskTier === "custodial") && (
                            <span className="flex items-center gap-0.5 text-orange-300">
                              <ShieldAlert size={9} />custodial
                            </span>
                          )}
                          {route.hops.some(h => h.pool.kind === "amm" && h.pool.live) && (
                            <span className="ml-auto flex items-center gap-0.5 text-mint-glow"><Wifi size={8} />live</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            </motion.div>
          )}

          {/* CCTP cross-chain info */}
          <Card className="p-4 border-mint-glow/20">
            <div className="flex items-center gap-2 mb-3">
              <div className="w-1.5 h-1.5 rounded-full bg-mint-glow" />
              <span className="text-mint-glow/90 text-xs uppercase tracking-wider">Cross-Chain (CCTP-Style)</span>
            </div>
            <div className="space-y-2 text-xs text-mist-gray leading-relaxed">
              <p>USDC bridges between Ethereum, Base, Arbitrum, and Optimism as native burn-and-mint hops — no pooled liquidity, no slippage.</p>
              <p><span className="text-mint-glow/80 font-medium">Standard Transfer</span> — free, waits ~13–15 min for source-chain finality.</p>
              <p><span className="text-mint-glow/80 font-medium">Fast Transfer</span> — ~1bp fee, settles in ~8–20s via soft-finality attestation.</p>
              <p className="text-mist-gray/60">Modeled on Circle&apos;s CCTP V2. At realistic fees, smooth opportunity cost rarely justifies Fast Transfer for a multi-minute wait — a hard deadline (the control above) is what actually does.</p>
            </div>
          </Card>

          {/* Oracle-aware pricing info */}
          <Card className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <div className="w-1.5 h-1.5 rounded-full bg-mist-gray" />
              <span className="text-mist-gray text-xs uppercase tracking-wider flex items-center gap-1">
                <Radar size={11} /> Oracle-Aware Pricing
              </span>
            </div>
            <div className="space-y-2 text-xs text-mist-gray/80 leading-relaxed">
              <p>Every AMM pool&apos;s implied price is checked live against <span className="text-pure-light/90 font-medium">Pyth</span> reference feeds — the same oracle network Jump Crypto built and market makers watch before routing size through a venue.</p>
              <p className="text-mist-gray/50">A pool quoting far from oracle is either stale or thin — exactly the signal a smart order router uses to avoid bad fills, shown here as a divergence % per path.</p>
            </div>
          </Card>

          {/* Risk-weighted routing info */}
          <Card className="p-4 border-orange-300/20">
            <div className="flex items-center gap-2 mb-3">
              <div className="w-1.5 h-1.5 rounded-full bg-orange-300" />
              <span className="text-orange-300/90 text-xs uppercase tracking-wider flex items-center gap-1">
                <ShieldAlert size={11} /> Counterparty-Risk-Aware Routing
              </span>
            </div>
            <div className="space-y-2 text-xs text-mist-gray leading-relaxed">
              <p>Custodial venues (CEX-style) are tagged and <span className="text-orange-300/80 font-medium">excluded by default</span> — the same trustless-first posture institutional custody providers like Anchorage and Fireblocks take toward counterparty risk.</p>
              <p className="text-mist-gray/50">Opting in to custodial venues can still win on raw output if their tighter spread outweighs it — the router will use them, but only when you&apos;ve explicitly said the risk is acceptable.</p>
            </div>
          </Card>

          {/* Pool legend */}
          <Card className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <div className="w-1.5 h-1.5 rounded-full bg-mist-gray/50" />
              <span className="text-mist-gray text-xs uppercase tracking-wider">Protocols</span>
            </div>
            <div className="space-y-2">
              {[
                { name: "Uniswap V3", desc: "0.05%–0.3% concentrated", color: "#FF007A" },
                { name: "Uniswap V2", desc: "0.3% constant product",   color: "#a78bfa" },
                { name: "Curve",      desc: "0.01% stableswap",         color: "#60a5fa" },
                { name: "Balancer",   desc: "0.2% weighted",            color: "#34d399" },
                { name: "CEX (custodial)", desc: "~5–10bps, deep — opt-in only", color: "#fb923c" },
                { name: "CCTP Fast",  desc: "~1bp, ~8–20s",              color: "#97fcd7" },
                { name: "CCTP Standard", desc: "free, ~13–15min",       color: "#33998c" },
              ].map(p => (
                <div key={p.name} className="flex items-start gap-2">
                  <div className="w-1.5 h-1.5 mt-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: p.color }} />
                  <div>
                    <div className="text-xs text-pure-light/80">{p.name}</div>
                    <div className="text-xs text-mist-gray/50">{p.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* How it works */}
          <Card id="how-it-works" className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <div className="w-1.5 h-1.5 rounded-full bg-mist-gray/50" />
              <span className="text-mist-gray text-xs uppercase tracking-wider">Algorithm</span>
            </div>
            <ol className="space-y-2">
              {[
                "DFS enumerates all ≤3-hop paths across live pools + CCTP bridges",
                "Paths filtered by deadline and risk tier, ranked by time-discounted output",
                "Greedy allocation splits across paths by time-discounted marginal value",
                "Exact-output mode bisects amountIn until output converges on target",
                "Certificate: equal time-discounted marginal rates ⟹ optimum",
              ].map((s, i) => (
                <li key={i} className="flex gap-2 text-xs text-mist-gray">
                  <span className="text-mint-glow flex-shrink-0">{i + 1}.</span>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}
