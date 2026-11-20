const MD_BASE = process.env.TM_BASE_URL ?? "https://api.truemarkets.co";

/** Real daily closes from the True Markets Market Data API (public, no API key).
 *  GET /v1/defi/market/prices/candles — tokenized stocks/ETFs are listed as TICKER, TICKERc (Coinbase) or TICKERx (Backed/xStocks). */
export async function marketData(ticker: string, window = "180d") {
  for (const sym of [ticker, `${ticker}C`, `${ticker}X`]) {
    const url = `${MD_BASE}/v1/defi/market/prices/candles?symbol=${encodeURIComponent(sym)}&window=${window}&resolution=1d`;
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
