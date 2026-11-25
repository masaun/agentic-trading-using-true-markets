/** Simulation mode keeps no balances, so they are derived from the account's order history. */
import { marketData } from "./market";
import type { OrderRecord } from "./store";

export const START_CASH = 10_000;
export const DAY = 86_400;
/** Floating-point slack when selling a whole holding or spending all the cash. */
const SLACK = 1e-6;

export interface Close { time: number; value: number }

export interface Position {
  symbol: string;
  chain: string;
  /** Purchases still held, oldest first (FIFO). */
  lots: { qty: number; price: number }[];
}

/** One counted order: signed changes to a holding and to cash. */
export interface Fill { time: number; symbol: string; qty: number; cash: number }

export const quantity = (p: Position) => p.lots.reduce((sum, l) => sum + l.qty, 0);

/** Close in effect at `time` (seconds): the latest one at or before it, else the first. */
export function closeAt(series: Close[], time: number) {
  let value = series[0].value;
  for (const c of series) {
    if (c.time > time) break;
    value = c.value;
  }
  return value;
}

/** Daily closes per symbol. Symbols without a series are absent from the map. */
export async function priceSeries(symbols: string[]) {
  const unique = [...new Set(symbols)];
  const all = await Promise.all(unique.map((s) => marketData(s, "365d")));
  return new Map(unique.flatMap((s, i): [string, Close[]][] => (all[i] ? [[s, all[i]!.data]] : [])));
}

/** Replays completed orders, filling each at that day's close. An order that spends more cash than is left, sells
 *  more than is held, or has no price is skipped and counted. */
export function replay(orders: OrderRecord[], series: Map<string, Close[]>) {
  let cash = START_CASH;
  let realized = 0;
  let skipped = 0;
  const positions = new Map<string, Position>();
  const fills: Fill[] = [];
  for (const o of [...orders].sort((a, b) => a.at.localeCompare(b.at))) {
    if (o.status !== "complete") continue;
    const closes = series.get(o.symbol);
    const usd = o.amount.match(/^\$([\d.]+)$/)?.[1];
    const shares = o.amount.match(/^([\d.e-]+) shares$/)?.[1];
    const time = Math.floor(Date.parse(o.at) / 1000);
    const price = closes ? closeAt(closes, time) : 0;
    const qty = usd ? Number(usd) / price : Number(shares);
    if (!(price > 0) || !(qty > 0)) { skipped++; continue; }
    const chain = o.txs[0]?.chain || "solana";
    const key = `${o.symbol}@${chain}`;
    const position = positions.get(key) ?? { symbol: o.symbol, chain, lots: [] };
    const cost = qty * price;
    if (o.side === "buy") {
      if (cost > cash + SLACK) { skipped++; continue; }
      cash -= cost;
      position.lots.push({ qty, price });
      positions.set(key, position);
      fills.push({ time, symbol: o.symbol, qty, cash: -cost });
    } else {
      if (qty > quantity(position) + SLACK) { skipped++; continue; }
      let left = qty;
      while (left > SLACK && position.lots.length) {
        const lot = position.lots[0];
        const sold = Math.min(lot.qty, left);
        realized += sold * (price - lot.price);
        lot.qty -= sold;
        left -= sold;
        if (lot.qty <= SLACK) position.lots.shift();
      }
      cash += cost;
      if (!position.lots.length) positions.delete(key);
      fills.push({ time, symbol: o.symbol, qty: -qty, cash: cost });
    }
  }
  return { cash: Math.max(0, cash), positions: [...positions.values()], realized, fills, skipped };
}

/** Same shape as the Gateway's balances response. */
export async function simulatedBalances(orders: OrderRecord[]) {
  const { cash, positions } = replay(orders, await priceSeries(orders.map((o) => o.symbol)));
  return {
    data: [
      { symbol: "USDC", chain: "solana", available: cash.toFixed(2) },
      ...positions.map((p) => ({ symbol: p.symbol, chain: p.chain, available: quantity(p).toFixed(6) })),
    ],
  };
}
