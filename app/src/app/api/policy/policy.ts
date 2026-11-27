/**
 * The user's trading policy: rules that every order of that user must pass. Set on the Policy page, stored with
 * the user, and enforced on the server by `trade` (before a quote) and again at Sign. The agent can only read it.
 */
import { listStocks } from "../truemarkets/catalog";
import { chainLabel, resolveChain } from "../truemarkets/chains";
import { KNOWN_CHAINS } from "../truemarkets/explorer";
import { DAY, latestQuotes } from "../truemarkets/market";
import { HISTORY_LIMIT, type OrderRecord, type StoredUser } from "../truemarkets/store";

export const SIDES = ["buy", "sell"] as const;
/** "other" is any listing that is neither a stock nor an ETF (crypto, stablecoins). */
export const ASSET_KINDS = ["stock", "etf", "other"] as const;
export type Side = (typeof SIDES)[number];
export type AssetKind = (typeof ASSET_KINDS)[number];

/** Stands for exchange (CeFi) listings, which have no chain. */
const EXCHANGE = "exchange";
const CHAIN_OPTIONS = [...KNOWN_CHAINS, EXCHANGE];

export interface TradingPolicy {
  /** False stops the agent from quoting or signing any order. */
  enabled: boolean;
  sides: Side[];
  assetKinds: AssetKind[];
  /** Allowed chain ids (and "exchange"). Null: any. */
  chains: string[] | null;
  /** Empty: any ticker. */
  allowedSymbols: string[];
  /** Wins over the allowed list. */
  blockedSymbols: string[];
  /** Limits are null when off. */
  maxOrderUsd: number | null;
  dailyUsd: number | null;
  dailyOrders: number | null;
}

/** Adds no restriction to the app's built-in checks. */
const DEFAULT_POLICY: TradingPolicy = {
  enabled: true,
  sides: [...SIDES],
  assetKinds: [...ASSET_KINDS],
  chains: null,
  allowedSymbols: [],
  blockedSymbols: [],
  maxOrderUsd: null,
  dailyUsd: null,
  dailyOrders: null,
};

export const policyOf = (user: StoredUser): TradingPolicy => ({ ...DEFAULT_POLICY, ...user.policy });

/** The server's own ceiling on dollar orders. A user policy can only be stricter. */
export const serverMaxOrderUsd = () => Number(process.env.MAX_ORDER_USD ?? 1000);

const usd = (n: number) => `$${n.toFixed(2)}`;
const cents = (n: number) => Math.round(n * 100);

// ---------------------------------------------------------------- usage

const WINDOW_MS = DAY * 1000;

/** The USD value stored with an order. Orders saved before policies existed only have it if given in dollars. */
function orderUsd(o: OrderRecord): number | undefined {
  const dollars = o.amount.match(/^\$(\d+(?:\.\d+)?)$/)?.[1];
  return o.usd ?? (dollars ? Number(dollars) : undefined);
}

export interface Usage {
  /** Signed orders of the last 24 hours that did not fail and were not cancelled. */
  orders: number;
  usd: number;
  /** How many of them have no USD value. */
  unvalued: number;
  /** The history is full of recent orders, so older ones of the same window may be missing. */
  truncated: boolean;
}

/** What the user has traded in this app over the last 24 hours. `history` is newest first. */
function recentUsage(history: OrderRecord[]): Usage {
  const recent = (o: OrderRecord) => Date.now() - Date.parse(o.at) < WINDOW_MS;
  const counted = history.filter((o) => recent(o) && o.status !== "failed" && o.status !== "canceled");
  const values = counted.map(orderUsd);
  const oldest = history[history.length - 1];
  return {
    orders: counted.length,
    usd: values.reduce<number>((total, v) => total + (v ?? 0), 0),
    unvalued: values.filter((v) => v === undefined).length,
    truncated: history.length >= HISTORY_LIMIT && recent(oldest),
  };
}

// ---------------------------------------------------------------- checks
// Each returns why the order is refused, or null. A limit that cannot be checked refuses the order.

export interface OrderTerms {
  symbol: string;
  /** Ticker of the share or fund behind the listing (AAPLX -> AAPL). */
  underlying: string;
  kind: AssetKind;
  side: Side;
  /** Empty for an exchange listing. */
  chain: string;
  /** For an order given in shares, an estimate at the latest market price; undefined if there is none. */
  usd?: number;
}

/** The checks that need no asset lookup: pause switch, side, per-order and 24-hour limits. */
export function orderViolation(p: TradingPolicy, order: Pick<OrderTerms, "symbol" | "side" | "usd">, history: OrderRecord[]): string | null {
  if (!p.enabled) return "Agent trading is paused.";
  if (!p.sides.includes(order.side)) return `${order.side === "buy" ? "Buying" : "Selling"} is not allowed.`;
  const noPrice = `there is no market price for ${order.symbol}. Give the amount in dollars.`;
  if (p.maxOrderUsd !== null) {
    if (order.usd === undefined) return `The ${usd(p.maxOrderUsd)} per-order limit cannot be checked: ${noPrice}`;
    if (cents(order.usd) > cents(p.maxOrderUsd)) return `This order is worth ${usd(order.usd)}, over your ${usd(p.maxOrderUsd)} per-order limit.`;
  }
  if (p.dailyOrders === null && p.dailyUsd === null) return null;
  const used = recentUsage(history);
  if (used.truncated) return `The 24-hour limit cannot be checked: more than ${HISTORY_LIMIT} orders in that time.`;
  if (p.dailyOrders !== null && used.orders >= p.dailyOrders) {
    return `You have reached your limit of ${p.dailyOrders} order(s) per 24 hours.`;
  }
  if (p.dailyUsd !== null) {
    if (order.usd === undefined) return `The ${usd(p.dailyUsd)} 24-hour limit cannot be checked: ${noPrice}`;
    if (used.unvalued) return `The ${usd(p.dailyUsd)} 24-hour limit cannot be checked: an order of the last 24 hours has no dollar value.`;
    if (cents(used.usd + order.usd) > cents(p.dailyUsd)) {
      return `This order (${usd(order.usd)}) would exceed your ${usd(p.dailyUsd)} limit per 24 hours (${usd(used.usd)} already used).`;
    }
  }
  return null;
}

/** Ticker lists and asset types. A listed ticker also covers its issuer listings (AAPL covers AAPLC and AAPLX). */
export function assetViolation(p: TradingPolicy, asset: Pick<OrderTerms, "symbol" | "underlying" | "kind">): string | null {
  const listed = (list: string[]) => list.includes(asset.symbol) || list.includes(asset.underlying);
  if (listed(p.blockedSymbols)) return `${asset.symbol} is on your blocked list.`;
  if (p.allowedSymbols.length && !listed(p.allowedSymbols)) return `${asset.symbol} is not on your allowed list (${p.allowedSymbols.join(", ")}).`;
  if (!p.assetKinds.includes(asset.kind)) return `${asset.symbol} is ${KIND_NAMES[asset.kind]}, which is not allowed.`;
  return null;
}

const KIND_NAMES: Record<AssetKind, string> = { stock: "a stock", etf: "an ETF", other: "neither a stock nor an ETF" };

/** `chain` as the catalog writes it; empty for an exchange listing. */
export const chainAllowed = (p: TradingPolicy, chain: string) => p.chains === null || p.chains.includes(chain ? resolveChain(chain) : EXCHANGE);

const chainName = (id: string) => (id === EXCHANGE ? "Exchange (CeFi)" : chainLabel(id));

/** Every check at once: used at Sign, because the policy or the day's usage may have changed since the quote. */
export function policyViolation(p: TradingPolicy, order: OrderTerms, history: OrderRecord[]): string | null {
  return orderViolation(p, order, history)
    ?? assetViolation(p, order)
    ?? (chainAllowed(p, order.chain) ? null : `${order.chain ? chainLabel(order.chain) : chainName(EXCHANGE)} is not allowed.`);
}

// ---------------------------------------------------------------- order facts

const ETF_HINT = new Set(["SPY", "QQQ", "VOO", "IWM", "GLD", "VTI", "DIA", "ARKK"]);

/** Stock, ETF or other, from the same catalog the Discover page uses. */
export async function assetKind(symbol: string, underlying: string): Promise<AssetKind> {
  const stock = (await listStocks()).find((s) => s.symbol === symbol);
  if (!stock) return "other";
  return stock.etf || ETF_HINT.has(underlying) ? "etf" : "stock";
}

/** USD value of an order given in shares, at the latest market price. */
export async function estimateUsd(symbol: string, shares: number): Promise<number | undefined> {
  const price = (await latestQuotes([symbol]).catch(() => undefined))?.[symbol]?.price;
  return price && price > 0 ? Math.round(price * shares * 100) / 100 : undefined;
}

// ---------------------------------------------------------------- reading and writing

/** What `GET /api/policy` returns to the Policy page. */
export interface PolicyView {
  policy: TradingPolicy;
  defaults: TradingPolicy;
  /** Null if MAX_ORDER_USD is not a number. */
  serverMaxOrderUsd: number | null;
  chains: { id: string; label: string }[];
  usage: Usage;
}

export function policyView(user: StoredUser, policy = policyOf(user)): PolicyView {
  const max = serverMaxOrderUsd();
  return {
    policy,
    defaults: DEFAULT_POLICY,
    serverMaxOrderUsd: Number.isFinite(max) ? max : null,
    chains: CHAIN_OPTIONS.map((id) => ({ id, label: chainName(id) })),
    usage: recentUsage(user.orders ?? []),
  };
}

/** The policy in words, for the `policy` command. */
export function describePolicy(user: StoredUser): string {
  const p = policyOf(user);
  const used = recentUsage(user.orders ?? []);
  const limit = (n: number | null) => (n === null ? "no limit" : usd(n));
  return [
    `Agent trading: ${p.enabled ? "on" : "paused"}`,
    `Sides: ${p.sides.join(", ")}`,
    `Asset types: ${p.assetKinds.join(", ")}`,
    `Chains: ${p.chains ? p.chains.map(chainName).join(", ") : "any"}`,
    `Allowed tickers: ${p.allowedSymbols.join(", ") || "any"}`,
    `Blocked tickers: ${p.blockedSymbols.join(", ") || "none"}`,
    `Per order: ${limit(p.maxOrderUsd)} (server limit on dollar orders: ${usd(serverMaxOrderUsd())})`,
    `Per 24 hours: ${limit(p.dailyUsd)}, ${p.dailyOrders === null ? "any number of orders" : `${p.dailyOrders} order(s)`}`,
    `Used in the last 24 hours: ${usd(used.usd)} in ${used.orders} order(s)`,
    "Only the wallet owner can change this, on the Policy page.",
  ].join("\n");
}

export class PolicyInputError extends Error {}

const MAX_SYMBOLS = 100;
const MAX_USD = 1e9;

function subset<T extends string>(value: unknown, options: readonly T[], name: string): T[] {
  if (!Array.isArray(value) || !value.every((v) => options.includes(v))) throw new PolicyInputError(`Unknown value in ${name}`);
  if (!value.length) throw new PolicyInputError(`Select at least one of the ${name}. To stop all orders, pause agent trading.`);
  return options.filter((o) => value.includes(o));
}

function symbols(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_SYMBOLS) throw new PolicyInputError(`${name}: give up to ${MAX_SYMBOLS} tickers`);
  return [...new Set(value.map((v) => {
    if (typeof v !== "string" || !/^[A-Za-z0-9.\-]{1,12}$/.test(v)) throw new PolicyInputError(`${name}: "${String(v).slice(0, 20)}" is not a ticker`);
    return v.toUpperCase();
  }))];
}

function dollars(value: unknown, name: string): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !(value >= 0.01 && value <= MAX_USD) || Math.abs(value * 100 - cents(value)) > 1e-6) {
    throw new PolicyInputError(`${name} must be a dollar amount of at least $0.01 with up to 2 decimal places, or empty`);
  }
  return value;
}

/** Validates a policy sent by the browser. Every field is required, so a partial body cannot drop a restriction. */
export function parsePolicy(body: any): TradingPolicy {
  if (typeof body?.enabled !== "boolean") throw new PolicyInputError("Invalid policy");
  const maxOrderUsd = dollars(body.maxOrderUsd, "Max per order");
  const max = serverMaxOrderUsd();
  if (maxOrderUsd !== null && maxOrderUsd > max) throw new PolicyInputError(`Max per order cannot exceed the server limit of ${usd(max)}`);
  const count = body.dailyOrders;
  if (count !== null && !(Number.isInteger(count) && count >= 1 && count <= HISTORY_LIMIT)) {
    throw new PolicyInputError(`Max orders per 24 hours must be a whole number from 1 to ${HISTORY_LIMIT}, or empty`);
  }
  return {
    enabled: body.enabled,
    sides: subset(body.sides, SIDES, "sides"),
    assetKinds: subset(body.assetKinds, ASSET_KINDS, "asset types"),
    chains: body.chains === null ? null : subset(body.chains, CHAIN_OPTIONS, "chains"),
    allowedSymbols: symbols(body.allowedSymbols, "Allowed tickers"),
    blockedSymbols: symbols(body.blockedSymbols, "Blocked tickers"),
    maxOrderUsd,
    dailyUsd: dollars(body.dailyUsd, "Max per 24 hours"),
    dailyOrders: count,
  };
}
