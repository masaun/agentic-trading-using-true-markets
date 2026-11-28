import { listStocks } from "./catalog";
import { gatewayUrl } from "./config";
import { weeklyQuotes } from "./market";
import type { Stock } from "@/components/types";

const TTL = 60_000;

/** A catalog entry with market data; price fields are absent when the Market Data API has no series. */
export interface Market extends Stock {
  price?: number;
  /** Fraction, against the previous daily close. */
  change?: number;
  /** Daily closes of the last week, oldest first. */
  trend?: number[];
  /** Circulating token supply × price in USD. Not the company's market capitalisation. */
  value?: number;
}

interface Overview {
  markets: Market[];
  /** False when some market data could not be loaded. */
  complete: boolean;
}

interface Listing {
  symbol: string;
  asset_class?: string;
  market_data?: { circulating_supply?: number };
}

/** Circulating token supply per listing. */
async function listingDetails() {
  const supply = new Map<string, number>();
  let complete = false;
  try {
    const res = await fetch(`${gatewayUrl()}/v1/gateway/assets`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      for (const a of ((await res.json()).data ?? []) as Listing[]) {
        if (a.asset_class === "crypto") continue;
        const symbol = a.symbol.toUpperCase();
        // The same symbol is listed once per chain and not every entry carries a supply.
        const n = a.market_data?.circulating_supply ?? 0;
        if (n > (supply.get(symbol) ?? 0)) supply.set(symbol, n);
      }
      complete = true;
    }
  } catch {
    /* offline: no token values */
  }
  return { supply, complete };
}

let cache: { data: Overview; exp: number } | null = null;
let pending: Promise<Overview> | null = null;

async function build(): Promise<Overview> {
  const [stocks, details] = await Promise.all([listStocks(), listingDetails()]);
  const prices = await weeklyQuotes(stocks.map((s) => s.symbol));
  const markets = stocks.map((stock): Market => {
    const quote = prices.quotes[stock.symbol];
    if (!quote) return stock;
    const circulating = details.supply.get(stock.symbol);
    return { ...stock, ...quote, value: circulating ? circulating * quote.price : undefined };
  });
  const data = { markets, complete: details.complete && prices.complete };
  if (data.complete) cache = { data, exp: Date.now() + TTL };
  return data;
}

/** The whole catalog with market data. Cached briefly; concurrent callers share one load. */
export async function listMarkets(): Promise<Overview> {
  if (cache && cache.exp > Date.now()) return cache.data;
  pending ??= build().finally(() => { pending = null; });
  return pending;
}

/** Symbols ranked by tokenized value, largest first: the public data has no trading volume or popularity figure.
 *  Listings without a value are left out. */
export async function trendingSymbols() {
  const { markets } = await listMarkets();
  return markets
    .filter((m) => m.value !== undefined)
    .sort((a, b) => b.value! - a.value!)
    .map((m) => m.symbol);
}
