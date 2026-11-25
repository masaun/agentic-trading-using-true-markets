import { isMock, listAssets } from "./client";
import type { Stock } from "@/components/types";

const BASE = process.env.TM_BASE_URL ?? "https://api.truemarkets.co";
const TTL = 10 * 60_000;
/** Suffix each issuer appends to the underlying ticker (AAPLC, AAPLX, AAPLON). */
const SUFFIX: Record<string, RegExp> = { coinbase: /C$/, xstocks: /X$/, ondo: /ON$/ };

/** The catalog has no ETF flag, so funds are recognised by name. */
const FUND_NAME = /\b(ETF|ETN|Fund)\b|^(iShares|SPDR|Vanguard|Invesco|ProShares|Direxion|Global X|VanEck|WisdomTree|Roundhill|KraneShares|Volatility Shares|abrdn Physical)\s/i;

/** Everyday names where a listing carries the legal one. News ranking matches on this name too. */
const NAMES: Record<string, string> = { SPCX: "SpaceX" };

interface Listing {
  symbol: string;
  name?: string;
  icon?: string;
  address?: string | null;
  asset_class?: string;
  issuer?: string;
  tradeable?: boolean;
  description?: string;
  website?: string;
}

/** Issuer's text about a listing. Kept server-side: too large to send with the whole list. */
export interface About {
  description: string;
  website?: string;
}

let cache: { stocks: Stock[]; exp: number } | null = null;
const about = new Map<string, About>();

function remember(symbol: string, listings: Listing[]) {
  const found = listings.find((a) => a.description?.trim());
  if (found) about.set(symbol, { description: found.description!, website: found.website });
}

/** Stocks and ETFs of the public asset catalog, keyed by upper-case symbol (one entry across chains). */
function bySymbol(listings: Listing[]) {
  const map = new Map<string, Listing>();
  for (const a of listings) {
    if (a.asset_class === "crypto" || a.tradeable === false) continue;
    const key = a.symbol.toUpperCase();
    if (!map.get(key)?.address) map.set(key, a);
  }
  return map;
}

const isImage = (url?: string) => !!url?.startsWith("https://");

function underlying(symbol: string, issuer?: string) {
  const suffix = issuer ? SUFFIX[issuer] : undefined;
  return (suffix && symbol.replace(suffix, "")) || symbol;
}

/** The simulator only knows plain tickers, so borrow name and logo from the public catalog (no key needed). */
async function simulatedStocks(): Promise<{ stocks: Stock[]; complete: boolean }> {
  const symbols = [...new Set((await listAssets()).map((a) => a.symbol.toUpperCase()))];
  let catalog = new Map<string, Listing>();
  try {
    const res = await fetch(`${BASE}/v1/gateway/assets`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (res.ok) catalog = bySymbol((await res.json()).data ?? []);
  } catch {
    /* offline: tickers are listed without name and logo */
  }
  const stocks = symbols.map((symbol) => {
    const matches = ["", "C", "X", "ON"].flatMap((s) => catalog.get(symbol + s) ?? []);
    remember(symbol, matches);
    return {
      symbol,
      underlying: symbol,
      etf: matches.length ? matches.some((m) => FUND_NAME.test(m.name ?? "")) : undefined,
      name: NAMES[symbol] ?? matches.find((m) => m.name)?.name,
      icon: matches.find((m) => isImage(m.icon))?.icon,
    };
  });
  return { stocks, complete: catalog.size > 0 };
}

async function liveStocks(): Promise<Stock[]> {
  const map = bySymbol(await listAssets());
  // Issuers name the same fund differently (SPY "SPDR S&P 500 ETF Trust", SPYX "SP500"): one fund name is enough.
  const funds = new Set([...map].filter(([, a]) => FUND_NAME.test(a.name ?? "")).map(([symbol, a]) => underlying(symbol, a.issuer)));
  return [...map].map(([symbol, a]) => {
    remember(symbol, [a]);
    return {
      symbol,
      underlying: underlying(symbol, a.issuer),
      etf: funds.has(underlying(symbol, a.issuer)),
      name: NAMES[symbol] ?? a.name,
      icon: isImage(a.icon) ? a.icon : undefined,
      address: a.address ?? undefined,
    };
  });
}

export async function listStocks(): Promise<Stock[]> {
  if (cache && cache.exp > Date.now()) return cache.stocks;
  const { stocks, complete } = isMock() ? await simulatedStocks() : { stocks: await liveStocks(), complete: true };
  stocks.sort((a, b) => a.symbol.localeCompare(b.symbol));
  if (complete) cache = { stocks, exp: Date.now() + TTL };
  return stocks;
}

/** The listing's own description, if the catalog has one. Call `listStocks` first. */
export const listingAbout = (symbol: string) => about.get(symbol);
