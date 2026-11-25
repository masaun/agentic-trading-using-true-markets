import { NextResponse } from "next/server";
import { latestQuotes, marketData } from "@/app/api/truemarkets/market";
import { periodOf, type Period } from "@/components/periods";

export const dynamic = "force-dynamic";

const BASE: Record<string, number> = {
  AAPL: 228, TSLA: 345, NVDA: 182, MSFT: 510, AMZN: 225, GOOGL: 280, META: 640,
  SPY: 680, QQQ: 610, VOO: 625, IWM: 235, GLD: 300,
};

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Fallback only: INDICATIVE seeded random walk for tickers the Market Data API has no series for.
 *  Walks back from a fixed latest price, so every period ends at the same value. */
function simulated(symbol: string, { step, points }: Period) {
  const seed = [...symbol].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
  const rand = rng(seed + step);
  let price = BASE[symbol] ?? 40 + (seed % 400);
  const volatility = 0.025 * Math.sqrt(step / 86400);
  const end = Math.floor(Date.now() / 1000 / step) * step;
  const data = [];
  for (let i = 0; i < points; i++) {
    data.push({ time: end - i * step, value: Number(price.toFixed(2)) });
    price = Math.max(1, price / (1 + (rand() - 0.48) * volatility));
  }
  return data.reverse();
}

/** Chart series for `?symbol=AAPL&period=1h|24h|week|month|year`, plus the latest price and daily change. */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const symbol = (params.get("symbol") ?? "AAPL").toUpperCase().replace(/[^A-Z0-9.-]/g, "").slice(0, 12);
  const period = periodOf(params.get("period"));
  const [real, quotes] = await Promise.all([
    marketData(symbol, period.window, period.resolution),
    latestQuotes([symbol]).catch(() => null),
  ]);
  const quote = quotes?.[symbol];
  if (real) {
    // Long windows can lag on today's close: use the same latest price as the asset list.
    if (quote) real.data[real.data.length - 1].value = quote.price;
    return NextResponse.json({ symbol, indicative: false, source: `True Markets Market Data (${real.source})`, quote, data: real.data });
  }
  // A ticker with real data that has none in this period gets an empty chart, never a simulated one.
  if (quote || (await marketData(symbol, "365d"))) {
    return NextResponse.json({ symbol, indicative: false, quote, data: [] });
  }
  const [prev, last] = simulated(symbol, periodOf("year")).slice(-2);
  return NextResponse.json({
    symbol, indicative: true, source: "simulated",
    quote: { price: last.value, change: last.value / prev.value - 1 },
    data: simulated(symbol, period),
  });
}
