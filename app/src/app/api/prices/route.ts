import { NextResponse } from "next/server";
import { marketData } from "@/app/api/truemarkets/market";

export const dynamic = "force-dynamic";

const BASE: Record<string, number> = {
  AAPL: 228, TSLA: 345, NVDA: 182, MSFT: 510, AMZN: 225, GOOGL: 280, META: 640,
  SPY: 680, QQQ: 610, VOO: 625, IWM: 235, GLD: 300,
};

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Fallback only: INDICATIVE seeded random walk for tickers the Market Data API has no series for. */
function simulated(symbol: string) {
  const seed = [...symbol].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
  const rand = rng(seed);
  let price = BASE[symbol] ?? 40 + (seed % 400);
  const day = 86400;
  const end = Math.floor(Date.now() / 1000 / day) * day;
  const data = [];
  for (let i = 180; i >= 0; i--) {
    price = Math.max(1, price * (1 + (rand() - 0.48) * 0.025));
    data.push({ time: end - i * day, value: Number(price.toFixed(2)) });
  }
  return data;
}

export async function GET(req: Request) {
  const symbol = (new URL(req.url).searchParams.get("symbol") ?? "AAPL").toUpperCase().replace(/[^A-Z0-9.-]/g, "").slice(0, 12);
  const real = await marketData(symbol);
  if (real) return NextResponse.json({ symbol, indicative: false, source: `True Markets Market Data (${real.source})`, data: real.data });
  return NextResponse.json({ symbol, indicative: true, source: "simulated", data: simulated(symbol) });
}
