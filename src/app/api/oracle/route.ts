import { NextResponse } from "next/server";
import { fetchOraclePrices, OraclePrices } from "@/lib/oracle";

let cache: { data: OraclePrices; ts: number } | null = null;

export async function GET() {
  const now = Date.now();
  if (cache && now - cache.ts < 30_000) {
    return NextResponse.json({ prices: cache.data, ts: cache.ts, cached: true });
  }

  try {
    const prices = await fetchOraclePrices();
    cache = { data: prices, ts: now };
    return NextResponse.json({ prices, ts: now, cached: false });
  } catch (err) {
    console.error("Oracle fetch error:", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
