"use client";
import { SplitRoute } from "@/lib/router";
import { TOKENS, CHAINS } from "@/lib/pools";

type Props = { result: SplitRoute; tokenIn: string; tokenOut: string };

const PROTOCOL_COLORS: Record<string, string> = {
  UniswapV3: "#FF007A",
  UniswapV2: "#a78bfa",
  Curve:     "#60a5fa",
  Balancer:  "#34d399",
  CCTP_fast: "#97fcd7",
  CCTP_standard: "#33998c",
};

function colorKeyFor(protocol: string, mode?: string): string {
  return protocol === "CCTP" ? `CCTP_${mode}` : protocol;
}

export default function PoolGraph({ result, tokenIn, tokenOut }: Props) {
  const maxHops = Math.max(...result.routes.map((r) => r.hops.length));
  const colCount = maxHops + 2;
  const rowCount = result.routes.length;
  const colW = 140;
  const rowH = 90;
  const nodeR = 20;
  const padX = 40;
  const padY = 36;
  const svgW = colCount * colW + padX * 2;
  const svgH = Math.max(rowCount * rowH + padY * 2, 160);

  const nodes: Array<Array<{ x: number; y: number; token: string } | null>> =
    result.routes.map((route, ri) => {
      const y = padY + ri * rowH + rowH / 2;
      const cols: Array<{ x: number; y: number; token: string } | null> = [];
      cols.push({ x: padX + nodeR, y, token: tokenIn });
      for (let h = 0; h < maxHops; h++) {
        const hop = route.hops[h];
        if (hop && h < route.hops.length - 1) {
          cols.push({ x: padX + (h + 1) * colW + nodeR, y, token: hop.tokenOut });
        } else {
          cols.push(null);
        }
      }
      cols.push({ x: padX + maxHops * colW + colW + nodeR, y, token: tokenOut });
      return cols;
    });

  return (
    <div className="overflow-x-auto">
      <svg width={svgW} height={svgH} className="min-w-full">
        <defs>
          {Object.entries(PROTOCOL_COLORS).map(([proto, color]) => (
            <marker key={proto} id={`arr-${proto}`} markerWidth="7" markerHeight="7" refX="5" refY="3" orient="auto">
              <path d="M0,0 L0,6 L7,3 z" fill={color} opacity="0.8" />
            </marker>
          ))}
        </defs>

        {result.routes.map((route, ri) => {
          const frac = route.fraction;
          const opacity = 0.35 + frac * 0.65;
          return route.hops.map((hop, hi) => {
            const fromNode = hi === 0 ? nodes[ri][0] : nodes[ri][hi];
            const toNode = hi < route.hops.length - 1 ? nodes[ri][hi + 1] : nodes[ri][maxHops + 1];
            if (!fromNode || !toNode) return null;
            const pool = hop.pool;
            const isBridge = pool.kind === "bridge";
            const mode = pool.kind === "bridge" ? pool.mode : undefined;
            const colorKey = colorKeyFor(pool.protocol, mode);
            const color = PROTOCOL_COLORS[colorKey] || "#888";
            const sw = 1.5 + frac * 5;
            const mx = (fromNode.x + nodeR + toNode.x - nodeR) / 2;
            const isLive = hop.pool.kind === "amm" && hop.pool.live;
            return (
              <g key={`${ri}-${hi}`}>
                <path
                  d={`M ${fromNode.x + nodeR} ${fromNode.y} Q ${mx} ${fromNode.y} ${toNode.x - nodeR} ${toNode.y}`}
                  fill="none" stroke={color} strokeWidth={sw} opacity={opacity}
                  strokeDasharray={isBridge ? "5 4" : undefined}
                  markerEnd={`url(#arr-${colorKey})`} strokeLinecap="round"
                />
                <text x={mx} y={fromNode.y - 10} textAnchor="middle" fill={color} fontSize="8" opacity={opacity} fontFamily="monospace">
                  {isBridge
                    ? `CCTP ${mode === "fast" ? "⚡Fast" : "Std"}`
                    : `${hop.pool.protocol === "UniswapV3" ? "V3" : hop.pool.protocol === "UniswapV2" ? "V2" : hop.pool.protocol.slice(0, 4)} ${(hop.pool.fee * 100).toFixed(2)}%`}
                  {isLive ? " ●" : ""}
                </text>
              </g>
            );
          });
        })}

        {result.routes.map((route, ri) =>
          nodes[ri].map((node, ci) => {
            if (!node) return null;
            const token = TOKENS[node.token];
            if (!token) return null;
            const chain = CHAINS[token.chain];
            return (
              <g key={`n-${ri}-${ci}`}>
                <circle cx={node.x} cy={node.y} r={nodeR} fill={token.color + "18"} stroke={token.color} strokeWidth="1.5" />
                <text x={node.x} y={node.y + (token.chain !== "ethereum" ? -3 : 1)} textAnchor="middle" dominantBaseline="middle" fill={token.color} fontSize="9" fontWeight="bold" fontFamily="monospace">
                  {token.symbol}
                </text>
                {token.chain !== "ethereum" && (
                  <text x={node.x} y={node.y + 9} textAnchor="middle" dominantBaseline="middle" fill={chain.color} fontSize="6" fontFamily="monospace">
                    {chain.name}
                  </text>
                )}
              </g>
            );
          })
        )}

        {result.routes.map((route, ri) => {
          const dest = nodes[ri][maxHops + 1];
          if (!dest) return null;
          return (
            <text key={`al-${ri}`} x={dest.x + nodeR + 6} y={dest.y + 1} dominantBaseline="middle"
              fill="rgba(255,255,255,0.5)" fontSize="10" fontWeight="600" fontFamily="monospace">
              {(route.fraction * 100).toFixed(0)}%
            </text>
          );
        })}
      </svg>
    </div>
  );
}
