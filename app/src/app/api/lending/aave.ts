/**
 * Aave V4 on Base, through the Aave TypeScript client (`@aave/client`).
 *
 * The server only reads and builds here. Every action returns transaction data for the user's connected wallet to sign:
 * the True Markets Gateway signs trades and token transfers only, never a contract call.
 */
import { AaveClient, bigDecimal, chainId, evmAddress } from "@aave/client";
import { borrow, preview, repay, reserves, supply, userBorrows, userPositions, userSupplies, withdraw } from "@aave/client/actions";
import type { Address } from "viem";

/** Aave V4 lists Coinbase tokenized stocks on Base only. */
export const BASE_CHAIN_ID = 8453;

let client: AaveClient | undefined;
const aave = () => (client ??= AaveClient.create());

/** What the Aave API said when it refused or failed. */
export class AaveError extends Error {}
/** Aave simulated the action and says it is unsafe, as opposed to not being able to answer. */
export class UnsafeAction extends AaveError {}

const text = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : (e as { name?: string })?.name ?? "unknown error");

/** An Aave `Result` unwrapped, or an `AaveError` with the reason. */
function unwrap<T>(r: { isErr(): boolean; value?: T; error?: unknown }, what: string): T {
  if (r.isErr()) throw new AaveError(`Aave: ${what} failed (${text(r.error)})`);
  return r.value as T;
}

/** BigDecimal, number, string or a wrapper with `.value` -> number. */
export function num(x: any): number {
  if (x === null || x === undefined) return 0;
  if (typeof x === "number") return x;
  if (typeof x === "string" || typeof x === "bigint") return Number(x);
  if (typeof x.value !== "undefined") return num(x.value);
  if (typeof x.current !== "undefined") return num(x.current);
  if (typeof x.amount !== "undefined") return num(x.amount);
  const n = Number(String(x));
  return Number.isFinite(n) ? n : 0;
}

export interface Market {
  /** As Aave writes it, for example `TSLAc`. */
  symbol: string;
  name: string;
  reserveId: string;
  /** The token on Base. */
  token: Address;
  decimals: number;
  /** A tokenized stock that can be supplied as collateral. */
  collateral: boolean;
  /** USDC: the only asset that can be borrowed. */
  borrowable: boolean;
  /** Share of the collateral's value that can be borrowed, 0 to 1. */
  collateralFactor: number;
  supplyApy: number;
  borrowApy: number;
  /** Frozen or paused: nothing can be supplied, borrowed, repaid or withdrawn (a corporate action, for example). */
  paused: boolean;
  frozen: boolean;
  spoke: Address;
  gateway: Address;
}

let cached: { at: number; markets: Market[] } | undefined;

/** The reserves of the Coinbase Stocks spoke on Base, cached for a minute. */
export async function loadMarkets(): Promise<Market[]> {
  if (cached && Date.now() - cached.at < 60_000) return cached.markets;
  const rows = unwrap(await reserves(aave(), { query: { chainIds: [chainId(BASE_CHAIN_ID)] } }), "reading the Base markets") as any[];
  const markets = rows.map((r): Market => {
    const info = r.asset.underlying.info;
    return {
      symbol: info.symbol,
      name: info.name,
      reserveId: r.id,
      token: r.asset.underlying.address,
      decimals: info.decimals,
      collateral: !!r.canUseAsCollateral,
      borrowable: !!r.canBorrow,
      collateralFactor: num(r.settings?.collateralFactor),
      supplyApy: num(r.asset.summary?.supplyApy),
      borrowApy: num(r.asset.summary?.borrowApy),
      paused: !!r.status?.paused,
      frozen: !!r.status?.frozen,
      spoke: r.spoke.address,
      gateway: r.spoke.chain.signatureGateway,
    };
  });
  cached = { at: Date.now(), markets };
  return markets;
}

export const stocksOf = (m: Market[]) => m.filter((x) => x.collateral);
export const usdcOf = (m: Market[]) => m.find((x) => x.borrowable);

/** `TSLAC`, `tslac` or `TSLA` -> the Aave market `TSLAc`. */
export function findStock(markets: Market[], symbol: string): Market | undefined {
  const s = symbol.toUpperCase();
  return stocksOf(markets).find((m) => m.symbol.toUpperCase() === s || m.symbol.toUpperCase() === `${s}C`);
}

export interface Position {
  /** USD. */
  collateralUsd: number;
  debtUsd: number;
  /** How much more can be borrowed, USD. */
  borrowableUsd: number;
  /** Null when there is no debt. */
  healthFactor: number | null;
  supplies: { symbol: string; amount: number; usd: number; withdrawable: number; collateral: boolean }[];
  borrows: { symbol: string; amount: number; usd: number }[];
  netApy: number;
}

const EMPTY: Position = { collateralUsd: 0, debtUsd: 0, borrowableUsd: 0, healthFactor: null, supplies: [], borrows: [], netApy: 0 };

/** The user's position on the Coinbase Stocks spoke. Empty when they have none. */
export async function loadPosition(user: Address): Promise<Position> {
  const owner = evmAddress(user);
  const positions = unwrap(await userPositions(aave(), { user: owner, filter: { chainIds: [chainId(BASE_CHAIN_ID)] } }), "reading your position") as any[];
  const p = positions[0];
  if (!p) return EMPTY;
  const q = { query: { userPositionId: p.id } } as any;
  const [supplies, borrows] = (await Promise.all([
    userSupplies(aave(), q).then((r) => unwrap(r, "reading your collateral")),
    userBorrows(aave(), q).then((r) => unwrap(r, "reading your debt")),
  ])) as [any[], any[]];
  const hf = p.healthFactor ? num(p.healthFactor) : 0;
  const debtUsd = num(p.totalDebt);
  return {
    collateralUsd: num(p.totalCollateral),
    debtUsd,
    borrowableUsd: num(p.remainingBorrowingPower),
    healthFactor: debtUsd > 0 && hf > 0 ? hf : null,
    netApy: num(p.netApy),
    supplies: supplies.map((s) => ({
      symbol: s.reserve.asset.underlying.info.symbol,
      amount: num(s.balance?.amount ?? s.balance),
      usd: num(s.balance?.usd ?? s.balance?.exchange),
      withdrawable: num(s.withdrawable?.amount ?? s.withdrawable),
      collateral: !!s.isCollateral,
    })),
    borrows: borrows.map((b) => ({
      symbol: b.reserve.asset.underlying.info.symbol,
      amount: num(b.debt?.amount ?? b.debt),
      usd: num(b.debt?.usd ?? b.debt?.exchange),
    })),
  };
}

export type Action = "deposit" | "withdraw" | "borrow" | "repay";

/** A transaction for the connected wallet to send. */
export interface Tx {
  to: Address;
  data: `0x${string}`;
  value: string;
  chainId: number;
  /** Shown to the user while the wallet asks. */
  label: string;
}

/** A plan that could not be built because the wallet lacks the tokens. */
export class InsufficientBalance extends AaveError {
  constructor(public required: number, public available: number) {
    super(`The wallet holds ${available}, but ${required} is needed`);
  }
}

/** Flattens an Aave execution plan into transactions (approvals first). Permit signatures are never used. */
function flatten(plan: any, label: string): Tx[] {
  switch (plan?.__typename) {
    case "TransactionRequest":
      return [tx(plan, label)];
    case "Erc20ApprovalRequired":
      return [...(plan.approvals ?? []).map((a: any) => tx(a.byTransaction, `Approve the token (${label})`)), tx(plan.originalTransaction, label)];
    case "PreContractActionRequired":
      return [tx(plan.transaction, `Allow Aave to act for you (${label})`), tx(plan.originalTransaction, label)];
    case "InsufficientBalanceError":
      throw new InsufficientBalance(num(plan.required), num(plan.available));
    default:
      throw new AaveError(`Aave returned a plan this app cannot send (${plan?.__typename ?? "unknown"})`);
  }
}

const tx = (t: any, label: string): Tx => ({ to: t.to, data: t.data, value: String(t.value ?? 0), chainId: Number(t.chainId), label });

/**
 * The `amount` input, which Aave shapes differently per action: supply and borrow take a plain number, withdraw and
 * repay take `{ exact }` or `{ max: true }` (everything, including interest accrued up to the transaction).
 */
function amountInput(action: Action, amount: string, max = false): any {
  const exactOrMax = max ? { max: true } : { exact: bigDecimal(amount) };
  if (action === "withdraw") return { erc20: exactOrMax };
  if (action === "repay") return { erc20: { value: exactOrMax } };
  return { erc20: { value: bigDecimal(amount) } };
}

/** Builds the transactions for one action. `sender` is the connected wallet. */
export async function buildTxs(action: Action, market: Market, sender: Address, amount: string, max = false): Promise<Tx[]> {
  const base = { sender: evmAddress(sender), reserve: market.reserveId } as any;
  const amt = amountInput(action, amount, max);
  switch (action) {
    case "deposit":
      return flatten(unwrap(await supply(aave(), { ...base, amount: amt, useAsCollateral: true } as any), "preparing the deposit"), `Deposit ${market.symbol}`);
    case "withdraw":
      return flatten(unwrap(await withdraw(aave(), { ...base, amount: amt }), "preparing the withdrawal"), `Withdraw ${market.symbol}`);
    case "borrow":
      return flatten(unwrap(await borrow(aave(), { ...base, amount: amt }), "preparing the borrow"), `Borrow ${market.symbol}`);
    case "repay":
      return flatten(unwrap(await repay(aave(), { ...base, amount: amt }), "preparing the repayment"), `Repay ${market.symbol}`);
  }
}

/**
 * The health factor after an action, from Aave's own simulation. Null: the position has no debt afterwards.
 * Throws when Aave says the action is unsafe (its health factor would drop below 1) or gives no answer.
 */
export async function previewHealth(action: Action, market: Market, sender: Address, amount: string): Promise<number | null> {
  const base = { sender: evmAddress(sender), reserve: market.reserveId, amount: amountInput(action, amount) } as any;
  const key = action === "deposit" ? "supply" : action;
  const r = unwrap(await preview(aave(), { action: { [key]: base } } as any), "simulating the position") as any;
  const h = r?.healthFactor;
  if (!h) throw new AaveError("Aave gave no health factor for this action");
  if (h.__typename === "HealthFactorError") throw new UnsafeAction(h.reason ?? "this would put the position at risk of liquidation");
  if (h.after === null || h.after === undefined) return null;
  const n = num(h.after);
  // Aave reports a position with a tiny debt as a huge number: that is as good as none.
  return Number.isFinite(n) && n > 0 && n < 1e6 ? n : n >= 1e6 ? null : (() => { throw new AaveError("Aave gave an unusable health factor"); })();
}
