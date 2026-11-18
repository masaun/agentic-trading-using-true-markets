import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BASE: Record<string, number> = {
  AAPL: 228, TSLA: 345, NVDA: 182, MSFT: 510, AMZN: 225, GOOGL: 280, META: 640,
  SPY: 680, QQQ: 610, VOO: 625, IWM: 235, GLD: 300,
};

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/**
 * INDICATIVE price series (seeded random walk) for the chart.
 * The Gateway docs expose no market-data endpoint; the actual fill price comes from the order quote.
 * Swap this route for a real market-data provider when available.
 */
export async function GET(req: Request) {
  const symbol = (new URL(req.url).searchParams.get("symbol") ?? "AAPL").toUpperCase().slice(0, 12);
  const seed = [...symbol].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
  const rand = rng(seed);
  let price = BASE[symbol] ?? 40 + (seed % 400);
  const day = 86400;
  const end = Math.floor(Date.now() / day) * day;
  const data = [];
  for (let i = 180; i >= 0; i--) {
    price = Math.max(1, price * (1 + (rand() - 0.48) * 0.025));
    data.push({ time: end - i * day, value: Number(price.toFixed(2)) });
  }
  return NextResponse.json({ symbol, indicative: true, data });
}
