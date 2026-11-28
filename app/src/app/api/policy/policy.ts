/**
 * The user's trading policy: what it holds, how a new one is validated and what it refuses. It uses the terms of the
 * True Markets Gateway (asset class, chain, side). No I/O here: see source.ts, onchain.ts and usage.ts.
 */
import { chainLabel, resolveChain } from "../truemarkets/chains";
import type { StoredUser } from "../truemarkets/store";

export const SIDES = ["buy", "sell"] as const;
/** The Gateway's `asset_class`. Tokenized ETFs are `stock`. */
export const ASSET_CLASSES = ["stock", "crypto"] as const;
/**
 * The Gateway's spot chains (its `Chain` enum without `hypercore-perp`: the app places no perpetual orders).
 * The registry contract stores them as bits in this order, so only append.
 */
export const ORDER_CHAINS = ["solana", "base", "robinhood", "hypercore-spot"] as const;
export type Side = (typeof SIDES)[number];
export type AssetClass = (typeof ASSET_CLASSES)[number];

/** Same bounds as the registry contract. */
export const MAX_SYMBOLS = 50;
export const MAX_DAILY_ORDERS = 100;
const MAX_USD = 1e9;

export interface TradingPolicy {
  /** False stops the agent from quoting or signing any order. */
  enabled: boolean;
  sides: Side[];
  assetClasses: AssetClass[];
  /** Allowed chain ids. Null: any. */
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
export const DEFAULT_POLICY: TradingPolicy = {
  enabled: true,
  sides: [...SIDES],
  assetClasses: [...ASSET_CLASSES],
  chains: null,
  allowedSymbols: [],
  blockedSymbols: [],
  maxOrderUsd: null,
  dailyUsd: null,
  dailyOrders: null,
};

/**
 * The policy kept in the server's user store: the one in force while none is recorded on Base. Policies saved before
 * asset types followed the Gateway are read strictly, never more loosely than they were written.
 */
export function storedPolicy(user: StoredUser): TradingPolicy {
  const { assetKinds, ...saved } = (user.policy ?? {}) as Partial<TradingPolicy> & { assetKinds?: string[] };
  const policy = { ...DEFAULT_POLICY, ...saved };
  if (assetKinds && !saved.assetClasses) {
    policy.assetClasses = ASSET_CLASSES.filter((c) => (c === "stock" ? assetKinds.includes("stock") && assetKinds.includes("etf") : assetKinds.includes("other")));
  }
  return policy;
}

/** The server's own ceiling on dollar orders. A user policy can only be stricter. */
export const serverMaxOrderUsd = () => Number(process.env.MAX_ORDER_USD ?? 1000);

export const usd = (n: number) => `$${n.toFixed(2)}`;
export const cents = (n: number) => Math.round(n * 100);

// ---------------------------------------------------------------- checks
// Each returns why the order is refused, or null. A limit that cannot be checked refuses the order.

/** What the user has traded over the last 24 hours (see usage.ts). */
export interface Usage {
  /** Orders that were submitted and did not fail or get cancelled unfilled. */
  orders: number;
  usd: number;
  /** How many of them have no USD value. */
  unvalued: number;
  /** There are more recent orders than were read. */
  truncated: boolean;
}

export interface OrderTerms {
  symbol: string;
  /** Ticker of the share or fund behind the listing (AAPLX -> AAPL). */
  underlying: string;
  /** The Gateway's asset class of the listing. */
  catalogClass: AssetClass;
  side: Side;
  chain: string;
  /** The dollar amount, or the Gateway quote's notional for an order given in shares. */
  usd: number;
}

/** The 24-hour limits need the order history; the other rules do not. */
export const needsUsage = (p: TradingPolicy) => p.dailyUsd !== null || p.dailyOrders !== null;

/** Pause switch, side and order count: known as soon as the order is read. */
export function orderViolation(p: TradingPolicy, side: Side, used?: Usage): string | null {
  if (!p.enabled) return "Agent trading is paused.";
  if (!p.sides.includes(side)) return `${side === "buy" ? "Buying" : "Selling"} is not allowed.`;
  if (!needsUsage(p)) return null;
  if (!used) return "The 24-hour limit cannot be checked: the order history was not read.";
  if (used.truncated) return "The 24-hour limit cannot be checked: there are too many orders in that time.";
  if (p.dailyOrders !== null && used.orders >= p.dailyOrders) return `You have reached your limit of ${p.dailyOrders} order(s) per 24 hours.`;
  return null;
}

/** Per-order and 24-hour dollar limits. */
export function valueViolation(p: TradingPolicy, value: number, used?: Usage): string | null {
  if (p.maxOrderUsd !== null && cents(value) > cents(p.maxOrderUsd)) {
    return `This order is worth ${usd(value)}, over your ${usd(p.maxOrderUsd)} per-order limit.`;
  }
  if (p.dailyUsd === null) return null;
  if (!used) return "The 24-hour limit cannot be checked: the order history was not read.";
  if (used.unvalued) return `The ${usd(p.dailyUsd)} 24-hour limit cannot be checked: an order of the last 24 hours has no dollar value.`;
  if (cents(used.usd + value) > cents(p.dailyUsd)) {
    return `This order (${usd(value)}) would exceed your ${usd(p.dailyUsd)} limit per 24 hours (${usd(used.usd)} already used).`;
  }
  return null;
}

/** Ticker lists and asset classes. A listed ticker also covers its issuer listings (AAPL covers AAPLC and AAPLX). */
export function assetViolation(p: TradingPolicy, asset: Pick<OrderTerms, "symbol" | "underlying" | "catalogClass">): string | null {
  const listed = (list: string[]) => list.includes(asset.symbol) || list.includes(asset.underlying);
  if (listed(p.blockedSymbols)) return `${asset.symbol} is on your blocked list.`;
  if (p.allowedSymbols.length && !listed(p.allowedSymbols)) return `${asset.symbol} is not on your allowed list (${p.allowedSymbols.join(", ")}).`;
  if (!p.assetClasses.includes(asset.catalogClass)) return `${asset.symbol} is a ${asset.catalogClass} asset, which is not allowed.`;
  return null;
}

/** `chain` as the catalog writes it. */
export const chainAllowed = (p: TradingPolicy, chain: string) => p.chains === null || p.chains.includes(resolveChain(chain));

/** Every rule at once: used at Sign, because the policy or the day's usage may have changed since the quote. */
export function policyViolation(p: TradingPolicy, order: OrderTerms, used?: Usage): string | null {
  return orderViolation(p, order.side, used)
    ?? valueViolation(p, order.usd, used)
    ?? assetViolation(p, order)
    ?? (chainAllowed(p, order.chain) ? null : `${chainLabel(order.chain)} is not allowed.`);
}

// ---------------------------------------------------------------- validation

export class PolicyInputError extends Error {}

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
  if (count !== null && !(Number.isInteger(count) && count >= 1 && count <= MAX_DAILY_ORDERS)) {
    throw new PolicyInputError(`Max orders per 24 hours must be a whole number from 1 to ${MAX_DAILY_ORDERS}, or empty`);
  }
  return {
    enabled: body.enabled,
    sides: subset(body.sides, SIDES, "sides"),
    assetClasses: subset(body.assetClasses, ASSET_CLASSES, "asset classes"),
    chains: body.chains === null ? null : subset(body.chains, ORDER_CHAINS, "chains"),
    allowedSymbols: symbols(body.allowedSymbols, "Allowed tickers"),
    blockedSymbols: symbols(body.blockedSymbols, "Blocked tickers"),
    maxOrderUsd,
    dailyUsd: dollars(body.dailyUsd, "Max per 24 hours"),
    dailyOrders: count,
  };
}
