import { NextResponse } from "next/server";
import { fetchLivePoolData } from "@/lib/onchain";

// Cache pool data for 30 seconds
let cache: { data: Awaited<ReturnType<typeof fetchLivePoolData>>; ts: number } | null = null;

export async function GET() {
  const now = Date.now();
  if (cache && now - cache.ts < 30_000) {
    return NextResponse.json({ pools: cache.data, cached: true, ts: cache.ts });
  }

  try {
    const pools = await fetchLivePoolData();
    cache = { data: pools, ts: now };
    return NextResponse.json({ pools, cached: false, ts: now });
  } catch (err) {
    console.error("Pool fetch error:", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
