import { gatewayUrl } from "./config";

export const DAY = 86_400;

export interface Close { time: number; value: number }

/** Tokenized stocks/ETFs are listed as TICKER, TICKERc (Coinbase) or TICKERx (Backed/xStocks). */
const candidates = (ticker: string) => [ticker, `${ticker}C`, `${ticker}X`];

/** Real closes (daily unless another resolution is asked for) from the True Markets Market Data API (public, no API key).
 *  GET /v1/defi/market/prices/candles — tokenized stocks/ETFs are listed as TICKER, TICKERc (Coinbase) or TICKERx (Backed/xStocks). */
export async function marketData(ticker: string, window = "180d", resolution = "1d") {
  for (const sym of candidates(ticker)) {
    const url = `${gatewayUrl()}/v1/defi/market/prices/candles?symbol=${encodeURIComponent(sym)}&window=${window}&resolution=${resolution}`;
    try {
      const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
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

/** Close in effect at `time` (seconds): the latest one at or before it, else the first. */
export function closeAt(series: Close[], time: number) {
  let value = series[0].value;
  for (const c of series) {
    if (c.time > time) break;
    value = c.value;
  }
  return value;
}

/** A year of daily closes per symbol. Symbols without a series are absent from the map. */
export async function priceSeries(symbols: string[]) {
  const unique = [...new Set(symbols)];
  const all = await Promise.all(unique.map((s) => marketData(s, "365d")));
  return new Map(unique.flatMap((s, i): [string, Close[]][] => (all[i] ? [[s, all[i]!.data]] : [])));
}

/** Symbols per batch request. */
const BATCH = 300;

/** Last week of daily closes, keyed by upper-case listing symbol. Listings with fewer than two closes are omitted.
 *  GET /v1/defi/market/prices/history/batch — same listings and closes as the chart. */
async function dailyCloses(symbols: string[]) {
  const query = symbols.map(encodeURIComponent).join(",");
  const url = `${gatewayUrl()}/v1/defi/market/prices/history/batch?symbols=${query}&window=7d&resolution=1d`;
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Market Data API: HTTP ${res.status}`);
  const closes = new Map<string, number[]>();
  for (const r of (await res.json()).results ?? []) {
    const values = (r.points ?? []).map((p: { price: string }) => Number(p.price)).filter(Number.isFinite);
    if (values.length >= 2) closes.set(String(r.symbol).toUpperCase(), values);
  }
  return closes;
}

/** Latest daily close and its change from the previous one. */
function quoteFrom(values: number[]) {
  const [prev, price] = values.slice(-2).map((n) => Number(n.toFixed(2)));
  return { price, change: price / prev - 1 };
}

/** Quotes for a few tickers in one request. Tickers without data are omitted. */
export async function latestQuotes(tickers: string[]) {
  const closes = await dailyCloses(tickers.flatMap(candidates));
  const quotes: Record<string, { price: number; change: number }> = {};
  for (const ticker of tickers) {
    const v = candidates(ticker).map((s) => closes.get(s.toUpperCase())).find(Boolean);
    if (v) quotes[ticker] = quoteFrom(v);
  }
  return quotes;
}

/** Quote and weekly closes for a whole catalog of listing symbols, in parallel batches.
 *  A failed batch leaves its symbols out and sets `complete` to false. */
export async function weeklyQuotes(symbols: string[]) {
  const batches = Array.from({ length: Math.ceil(symbols.length / BATCH) }, (_, i) => symbols.slice(i * BATCH, (i + 1) * BATCH));
  const closes = new Map<string, number[]>();
  let failed = 0;
  // A few at a time: the live catalog needs several batches.
  for (let i = 0; i < batches.length; i += 4) {
    for (const r of await Promise.allSettled(batches.slice(i, i + 4).map(dailyCloses))) {
      if (r.status === "fulfilled") r.value.forEach((v, k) => closes.set(k, v));
      else failed++;
    }
  }
  if (batches.length && failed === batches.length) throw new Error("Market Data API is unavailable");
  const quotes: Record<string, { price: number; change: number; trend: number[] }> = {};
  for (const symbol of symbols) {
    const trend = closes.get(symbol.toUpperCase());
    if (trend) quotes[symbol] = { ...quoteFrom(trend), trend };
  }
  return { quotes, complete: failed === 0 };
}
