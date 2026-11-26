import { listStocks } from "./catalog";
import * as tm from "./client";
import { DAY, START_CASH, closeAt, priceSeries, quantity, replay, type Close, type Fill } from "./ledger";
import { latestQuotes } from "./market";
import type { StoredUser } from "./store";

export type HoldingKind = "cash" | "stock" | "etf" | "other";

export interface Holding {
  symbol: string;
  name?: string;
  icon?: string;
  chain?: string;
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
  source: "gateway" | "simulated";
  totalUsd: number | null;
  cashUsd: number | null;
  /** Rolling 24h change reported by the Gateway. */
  change24h?: { usd: number; pct: number };
  unrealizedPnl: number | null;
  realizedPnl: number | null;
  holdings: Holding[];
  /** Daily USD values, oldest first. `flow` is the net amount deposited up to that day. */
  history: (Close & { flow?: number })[];
  /** "account": value of the account over time. "holdings": today's holdings valued at past closes. */
  historyKind: "account" | "holdings";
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
    return { symbol, name: stable ? "Cash" : s?.name, icon: s?.icon, kind };
  };
}

const sum = (values: (number | undefined)[]) => values.reduce<number>((a, v) => a + (v ?? 0), 0);
const quotesFor = (symbols: string[]) => (symbols.length ? latestQuotes(symbols).catch(() => ({}) as Awaited<ReturnType<typeof latestQuotes>>) : Promise.resolve({} as Awaited<ReturnType<typeof latestQuotes>>));
const today = () => Math.floor(Date.now() / 1000 / DAY) * DAY;

/** Value on each day from `first` to today: cash plus every holding at that day's close, with the latest price for today. */
function valueHistory(first: number, series: Map<string, Close[]>, latest: Record<string, { price: number }>, at: (day: number) => { cash: number; qty: Map<string, number>; flow?: number }) {
  const points: PortfolioView["history"] = [];
  for (let day = first; day <= today(); day += DAY) {
    const { cash, qty, flow } = at(day);
    let value = cash;
    for (const [symbol, n] of qty) {
      const closes = series.get(symbol);
      if (closes) value += n * (day === today() ? (latest[symbol]?.price ?? closeAt(closes, day)) : closeAt(closes, day));
    }
    points.push({ time: day, value: Number(value.toFixed(2)), flow });
  }
  return points;
}

function holdingsAfter(fills: Fill[]) {
  let cash = START_CASH;
  let flow = 0;
  const qty = new Map<string, number>();
  for (const f of fills) {
    cash += f.cash;
    flow += f.flow ?? 0;
    if (f.symbol) qty.set(f.symbol, (qty.get(f.symbol) ?? 0) + f.qty);
  }
  return { cash, qty, flow };
}

async function simulated(user: StoredUser): Promise<PortfolioView> {
  const orders = user.orders ?? [];
  const symbols = [...new Set(orders.map((o) => o.symbol))];
  const [series, quotes, describe] = await Promise.all([priceSeries(symbols), quotesFor(symbols), describer()]);
  const book = replay(orders, series, user.funds);
  const holdings: Holding[] = [
    { ...describe("USDC"), chain: "solana", qty: book.cash, price: 1, value: book.cash },
    ...book.positions.map((p): Holding => {
      const qty = quantity(p);
      const price = quotes[p.symbol]?.price ?? series.get(p.symbol)!.at(-1)!.value;
      const cost = sum(p.lots.map((l) => l.qty * l.price));
      return { ...describe(p.symbol), chain: p.chain, qty, price, value: qty * price, change: quotes[p.symbol]?.change, avgPrice: cost / qty, unrealizedPnl: qty * price - cost };
    }),
  ];
  // Start the day before the account (or its first order) existed, so there is always a starting point.
  const started = Math.min(Date.parse(user.createdAt) / 1000, ...book.fills.map((f) => f.time), Date.now() / 1000);
  const history = valueHistory(Math.floor(started / DAY - 1) * DAY, series, quotes, (day) => holdingsAfter(book.fills.filter((f) => f.time < day + DAY)));
  const notes = [`Simulated account: starts with $${START_CASH.toLocaleString("en-US")} of cash, plus any simulated deposits and withdrawals, and each order is filled at that day's close.`];
  if (book.skipped) {
    notes.push(`${book.skipped} order${book.skipped > 1 ? "s are" : " is"} not counted: more was sold than held, more cash was spent than available, or no price was found.`);
  }
  return {
    source: "simulated",
    totalUsd: sum(holdings.map((h) => h.value)),
    cashUsd: book.cash,
    unrealizedPnl: sum(holdings.map((h) => h.unrealizedPnl)),
    realizedPnl: book.realized,
    holdings,
    history,
    historyKind: "account",
    notes,
  };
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
  const latest = Object.fromEntries(priced.map((h) => [h.symbol, { price: h.price! }]));
  return valueHistory(first, series, latest, () => ({ cash: flat, qty }));
}

/** Gateway `/v1/gateway/portfolio`: valued balances and PnL. */
async function fromGateway(user: StoredUser): Promise<PortfolioView> {
  const [p, describe] = await Promise.all([tm.getGatewayPortfolio(user), describer()]);
  const holdings = ((p.balances ?? []) as any[])
    .filter((b) => Number(b.total) > 0)
    .map((b): Holding => {
      const known = describe(b.symbol, !!b.stable);
      const pct = num(b.change_24h_pct);
      return {
        ...known,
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
  const usd = num(p.change_24h_usd);
  const pct = num(p.change_24h_pct);
  const notes: string[] = [];
  const gaps = p.incomplete ?? {};
  if (gaps.defi_unavailable || gaps.cefi_unavailable) notes.push("Part of the portfolio could not be read, so totals are unavailable.");
  if (gaps.unavailable_chains?.length) notes.push(`Balances are missing for: ${gaps.unavailable_chains.map((c: any) => c.chain).join(", ")}.`);
  if (gaps.unpriced?.length) notes.push(`No live price, excluded from totals: ${gaps.unpriced.join(", ")}.`);
  if (p.positions?.length) notes.push("Open perpetual positions are not listed here.");
  return {
    source: "gateway",
    totalUsd: num(p.total_usd),
    cashUsd: num(p.cash_usd),
    change24h: usd === null || pct === null ? undefined : { usd, pct: pct / 100 },
    unrealizedPnl: num(p.unrealized_pnl_usd),
    realizedPnl: num(p.realized_pnl_usd),
    holdings,
    history: await holdingsHistory(holdings),
    historyKind: "holdings",
    notes,
  };
}

/** Fallback when the portfolio call fails: plain balances, priced with public market data. */
async function fromBalances(user: StoredUser, reason: string): Promise<PortfolioView> {
  const [balances, describe] = await Promise.all([tm.getBalances(user), describer()]);
  const rows = ((balances.data ?? []) as any[]).filter((b) => Number(b.total ?? b.available) > 0);
  const quotes = await quotesFor(rows.map((b) => String(b.symbol)).filter((s) => !STABLES.has(s)));
  const holdings = rows.map((b): Holding => {
    const known = describe(b.symbol, !!b.stable || STABLES.has(b.symbol));
    const qty = Number(b.total ?? b.available);
    const price = known.kind === "cash" ? 1 : quotes[b.symbol]?.price;
    return { ...known, chain: b.chain ?? b.venue, qty, price, value: price === undefined ? undefined : qty * price, change: quotes[b.symbol]?.change };
  });
  const unpriced = holdings.filter((h) => h.value === undefined).map((h) => h.symbol);
  const notes = [`The Gateway portfolio could not be read (${reason}). Showing balances at public market prices, without profit and loss.`];
  if (unpriced.length) notes.push(`No price, excluded from totals: ${unpriced.join(", ")}.`);
  return {
    source: "gateway",
    totalUsd: sum(holdings.map((h) => h.value)),
    cashUsd: sum(holdings.filter((h) => h.kind === "cash").map((h) => h.value)),
    unrealizedPnl: null,
    realizedPnl: null,
    holdings,
    history: await holdingsHistory(holdings),
    historyKind: "holdings",
    notes,
  };
}

export async function getPortfolio(user: StoredUser): Promise<PortfolioView> {
  if (user.mock) return simulated(user);
  try {
    return await fromGateway(user);
  } catch (e) {
    return fromBalances(user, (e as Error).message);
  }
}
