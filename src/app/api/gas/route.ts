import { NextResponse } from "next/server";
import { fetchGasSnapshot, GasSnapshot } from "@/lib/gas";

let cache: { data: GasSnapshot; ts: number } | null = null;

export async function GET() {
  const now = Date.now();
  if (cache && now - cache.ts < 30_000) {
    return NextResponse.json({ ...cache.data, cached: true });
  }

  try {
    const snapshot = await fetchGasSnapshot();
    cache = { data: snapshot, ts: now };
    return NextResponse.json({ ...snapshot, cached: false });
  } catch (err) {
    console.error("Gas snapshot error:", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
