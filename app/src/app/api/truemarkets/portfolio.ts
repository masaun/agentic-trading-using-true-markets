import { connectedWalletBalances } from "./balances";
import { listStocks } from "./catalog";
import * as tm from "./client";
import { isTestNetwork } from "./explorer";
import { DAY, closeAt, latestQuotes, priceSeries, type Close } from "./market";
import type { StoredUser } from "./store";

export type HoldingKind = "cash" | "stock" | "etf" | "other";

export interface Holding {
  symbol: string;
  name?: string;
  icon?: string;
  chain?: string;
  /** Where it is held: the True Markets gateway wallet, or the connected browser wallet. */
  source: "gateway" | "connected";
  kind: HoldingKind;
  qty: number;
  price?: number;
  value?: number;
  /** Daily price change as a fraction. */
  change?: number;
  avgPrice?: number;
  unrealizedPnl?: number;
}

export interface PortfolioView {
  totalUsd: number | null;
  cashUsd: number | null;
  /** Rolling 24h change reported by the Gateway. */
  change24h?: { usd: number; pct: number };
  unrealizedPnl: number | null;
  realizedPnl: number | null;
  holdings: Holding[];
  /** Today's holdings valued at past daily closes, oldest first. Not the account's own value over time. */
  history: Close[];
  notes: string[];
}

export const STABLES = new Set(["USDC", "USDT", "PYUSD", "USDG", "DAI"]);

/** Adds catalog name, logo and asset kind to a holding. */
async function describer() {
  const stocks = await listStocks().catch(() => []);
  const bySymbol = new Map(stocks.map((s) => [s.symbol, s]));
  return (symbol: string, stable = STABLES.has(symbol)) => {
    const s = bySymbol.get(symbol.toUpperCase());
    const kind: HoldingKind = stable ? "cash" : !s ? "other" : s.etf ? "etf" : "stock";
    return { symbol, name: stable ? "Cash" : s?.name, icon: s?.icon ?? (symbol.toUpperCase() === "USDC" ? "/usdc.svg" : undefined), kind };
  };
}

const sum = (values: (number | undefined)[]) => values.reduce<number>((a, v) => a + (v ?? 0), 0);
const quotesFor = (symbols: string[]) => (symbols.length ? latestQuotes(symbols).catch(() => ({}) as Awaited<ReturnType<typeof latestQuotes>>) : Promise.resolve({} as Awaited<ReturnType<typeof latestQuotes>>));
const today = () => Math.floor(Date.now() / 1000 / DAY) * DAY;

/** Value on each day from `first` to today: `flat` plus every quantity at that day's close, with the latest price for today. */
function valueHistory(first: number, series: Map<string, Close[]>, latest: Record<string, number>, flat: number, qty: Map<string, number>) {
  const points: Close[] = [];
  for (let day = first; day <= today(); day += DAY) {
    let value = flat;
    for (const [symbol, n] of qty) {
      const closes = series.get(symbol)!;
      value += n * (day === today() ? latest[symbol] : closeAt(closes, day));
    }
    points.push({ time: day, value: Number(value.toFixed(2)) });
  }
  return points;
}

const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const opt = (v: unknown) => num(v) ?? undefined;

/** Today's holdings valued at past closes, from the first day every priced holding has data. */
async function holdingsHistory(holdings: Holding[]) {
  const priced = holdings.filter((h) => h.kind !== "cash" && h.value !== undefined);
  const series = await priceSeries(priced.map((h) => h.symbol));
  if (!series.size) return [];
  const qty = new Map<string, number>();
  for (const h of priced) if (series.has(h.symbol)) qty.set(h.symbol, (qty.get(h.symbol) ?? 0) + h.qty);
  // Anything without a series is held flat at today's value.
  const flat = sum(holdings.filter((h) => !qty.has(h.symbol)).map((h) => h.value));
  const first = Math.max(...[...series.values()].map((s) => s[0].time));
  const latest = Object.fromEntries(priced.map((h) => [h.symbol, h.price ?? h.value! / h.qty]));
  return valueHistory(first, series, latest, flat, qty);
}

/** Gateway `/v1/gateway/portfolio`: valued balances and PnL. */
async function fromGateway(user: StoredUser, extra: Holding[]): Promise<PortfolioView> {
  const [p, describe] = await Promise.all([tm.getGatewayPortfolio(user), describer()]);
  const holdings = ((p.balances ?? []) as any[])
    .filter((b) => Number(b.total) > 0 && !isTestNetwork(b.chain ?? ""))
    .map((b): Holding => {
      const known = describe(b.symbol, !!b.stable);
      const pct = num(b.change_24h_pct);
      return {
        ...known,
        source: "gateway",
        name: known.name ?? b.name,
        icon: known.icon ?? (String(b.icon ?? "").startsWith("https://") ? b.icon : undefined),
        chain: b.chain ?? b.venue,
        qty: Number(b.total),
        price: opt(b.price),
        value: opt(b.value),
        change: pct === null ? undefined : pct / 100,
        avgPrice: opt(b.cost_basis?.avg_entry_price),
        unrealizedPnl: opt(b.cost_basis?.unrealized_pnl),
      };
    });
  const all = [...holdings, ...extra];
  const usd = num(p.change_24h_usd);
  const pct = num(p.change_24h_pct);
  const notes: string[] = [];
  const gaps = p.incomplete ?? {};
  if (gaps.defi_unavailable || gaps.cefi_unavailable) notes.push("Part of the portfolio could not be read, so totals are unavailable.");
  if (gaps.unavailable_chains?.length) notes.push(`Balances are missing for: ${gaps.unavailable_chains.map((c: any) => c.chain).join(", ")}.`);
  if (gaps.unpriced?.length) notes.push(`No live price, excluded from totals: ${gaps.unpriced.join(", ")}.`);
  if (p.positions?.length) notes.push("Open perpetual positions are not listed here.");
  if (extra.length) notes.push("Includes your connected wallet. The 24-hour change and profit and loss cover the True Markets gateway wallet only.");
  const plus = (v: number | null, add: number) => (v === null ? null : v + add);
  return {
    totalUsd: plus(num(p.total_usd), sum(extra.map((h) => h.value))),
    cashUsd: plus(num(p.cash_usd), sum(extra.filter((h) => h.kind === "cash").map((h) => h.value))),
    change24h: usd === null || pct === null ? undefined : { usd, pct: pct / 100 },
    unrealizedPnl: num(p.unrealized_pnl_usd),
    realizedPnl: num(p.realized_pnl_usd),
    holdings: all,
    history: await holdingsHistory(all),
    notes,
  };
}

/** Fallback when the portfolio call fails: plain balances, priced with public market data. */
async function fromBalances(user: StoredUser, reason: string, extra: Holding[]): Promise<PortfolioView> {
  const [balances, describe] = await Promise.all([tm.getBalances(user), describer()]);
  const rows = ((balances.data ?? []) as any[]).filter((b) => Number(b.total ?? b.available) > 0 && !isTestNetwork(b.chain ?? ""));
  const quotes = await quotesFor(rows.map((b) => String(b.symbol)).filter((s) => !STABLES.has(s)));
  const holdings = rows.map((b): Holding => {
    const known = describe(b.symbol, !!b.stable || STABLES.has(b.symbol));
    const qty = Number(b.total ?? b.available);
    const price = known.kind === "cash" ? 1 : quotes[b.symbol]?.price;
    return { ...known, source: "gateway", chain: b.chain ?? b.venue, qty, price, value: price === undefined ? undefined : qty * price, change: quotes[b.symbol]?.change };
  });
  holdings.push(...extra);
  const unpriced = holdings.filter((h) => h.value === undefined).map((h) => h.symbol);
  const notes = [`The Gateway portfolio could not be read (${reason}). Showing balances at public market prices, without profit and loss.`];
  if (unpriced.length) notes.push(`No price, excluded from totals: ${unpriced.join(", ")}.`);
  return {
    totalUsd: sum(holdings.map((h) => h.value)),
    cashUsd: sum(holdings.filter((h) => h.kind === "cash").map((h) => h.value)),
    unrealizedPnl: null,
    realizedPnl: null,
    holdings,
    history: await holdingsHistory(holdings),
    notes,
  };
}

/** The connected wallet's tokens as holdings, so that the portfolio covers both wallets. Empty if its chains cannot be read. */
async function connectedHoldings(user: StoredUser): Promise<Holding[]> {
  const [rows, describe] = await Promise.all([connectedWalletBalances(user).catch(() => []), describer()]);
  return rows.map((b): Holding => {
    const qty = Number(b.total);
    return { ...describe(b.symbol, STABLES.has(b.symbol)), source: "connected", chain: b.chain, qty, value: b.value, price: b.value === undefined ? undefined : b.value / qty };
  });
}

/** Both wallets: the True Markets gateway wallet and the connected browser wallet. */
export async function getPortfolio(user: StoredUser): Promise<PortfolioView> {
  const extra = await connectedHoldings(user);
  try {
    return await fromGateway(user, extra);
  } catch (e) {
    return fromBalances(user, (e as Error).message, extra);
  }
}
