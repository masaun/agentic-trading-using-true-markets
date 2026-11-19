import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const MD_BASE = process.env.TM_BASE_URL ?? "https://api.truemarkets.co";

const BASE: Record<string, number> = {
  AAPL: 228, TSLA: 345, NVDA: 182, MSFT: 510, AMZN: 225, GOOGL: 280, META: 640,
  SPY: 680, QQQ: 610, VOO: 625, IWM: 235, GLD: 300,
};

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Real daily closes from the True Markets Market Data API (public, no API key).
 *  GET /v1/defi/market/prices/candles — tokenized stocks/ETFs are listed as TICKER, TICKERc (Coinbase) or TICKERx (Backed/xStocks). */
async function marketData(ticker: string) {
  for (const sym of [ticker, `${ticker}C`, `${ticker}X`]) {
    const url = `${MD_BASE}/v1/defi/market/prices/candles?symbol=${encodeURIComponent(sym)}&window=180d&resolution=1d`;
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) continue;
      const j = await res.json();
      const byTime = new Map<number, number>();
      for (const c of j.candles ?? []) {
        const time = Math.floor(Date.parse(c.t) / 1000);
        const value = Number(c.close);
        if (Number.isFinite(time) && Number.isFinite(value)) byTime.set(time, value);
      }
      const data = [...byTime].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value: Number(value.toFixed(2)) }));
      if (data.length >= 2) return { source: sym, data };
    } catch {
      /* try next symbol */
    }
  }
  return null;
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
