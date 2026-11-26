/** Moving money between a user's browser wallet and True Markets wallet. */
import { randomBytes, randomUUID } from "node:crypto";
import { isAddress, isAddressEqual, parseUnits, type Address } from "viem";
import type { DepositAsset, FundsOverview, WithdrawAsset, WithdrawQuote, WithdrawResult } from "@/components/types";
import { evmChain } from "./chains";
import * as tm from "./client";
import { explorerUrl } from "./explorer";
import { simulatedBalances } from "./ledger";
import { addFunds, getUserById, withLock, type StoredUser } from "./store";

/** The Gateway's placeholder address for a chain's native coin. */
const NATIVE = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const SIM_ASSET = { assetId: "sim-usdc", symbol: "USDC", chain: "simulated", decimals: 2 };
const MAX_SIM_DEPOSIT = 1_000_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An error whose message can be shown to the user as the reason a request was refused. */
export class FundsError extends Error {}

let catalog: { assets: DepositAsset[]; exp: number } | null = null;

/** Stablecoins and native coins on supported EVM chains. */
async function depositAssets(): Promise<DepositAsset[]> {
  if (catalog && catalog.exp > Date.now()) return catalog.assets;
  const assets = (await tm.listAssets()).flatMap((a): DepositAsset[] => {
    const chain = evmChain(a.chain);
    if (a.venue !== "defi" || !chain || !a.address || !isAddress(a.address, { strict: false }) || a.decimals === undefined) return [];
    const native = a.address.toLowerCase() === NATIVE;
    if (!a.stable && !native) return [];
    return [{ assetId: a.id, symbol: a.symbol, chain: a.chain, decimals: a.decimals, evm: chain, token: native ? null : (a.address as Address) }];
  });
  // Stablecoins first: they are the cash that buys spend.
  assets.sort((a, b) => Number(!a.token) - Number(!b.token) || a.chain.localeCompare(b.chain) || a.symbol.localeCompare(b.symbol));
  catalog = { assets, exp: Date.now() + 10 * 60_000 };
  return assets;
}

async function balances(user: StoredUser): Promise<Pick<FundsOverview, "withdrawable" | "elsewhere">> {
  if (user.mock) {
    const cash = (await simulatedBalances(user)).data[0].available;
    return { withdrawable: Number(cash) > 0 ? [{ ...SIM_ASSET, available: cash }] : [], elsewhere: [] };
  }
  const rows: any[] = (await tm.getBalances(user)).data ?? [];
  const withdrawable: WithdrawAsset[] = [];
  const elsewhere: FundsOverview["elsewhere"] = [];
  for (const b of rows) {
    if (!(Number(b.available) > 0)) continue;
    const chain = b.venue !== "cefi" ? evmChain(b.chain) : undefined;
    if (chain && b.asset_id && Number.isInteger(b.decimals)) {
      withdrawable.push({ assetId: b.asset_id, symbol: b.symbol, chain: b.chain, decimals: b.decimals, available: String(b.available) });
    } else {
      elsewhere.push({ symbol: b.symbol, chain: b.chain ?? b.venue ?? "unknown", available: String(b.available) });
    }
  }
  return { withdrawable, elsewhere };
}

/** The browser wallet that owns the account. Username-only accounts have none, so cannot move funds. */
function ownerOf(user: StoredUser) {
  if (!user.externalWallet) throw new FundsError("Sign in with a wallet to deposit or withdraw");
  return user.externalWallet;
}

export async function fundsOverview(user: StoredUser): Promise<FundsOverview> {
  const wallet = ownerOf(user);
  const address = user.wallets.find((w) => w.chain_family === "evm")?.address;
  if (!address) throw new FundsError("This account has no EVM wallet");
  const held = await balances(user).then(
    (b) => ({ ...b, balancesError: undefined }),
    (e: Error) => ({ withdrawable: [], elsewhere: [], balancesError: e.message }),
  );
  return {
    simulated: user.mock,
    wallet,
    // A simulated address is random: it is never offered as somewhere to send tokens.
    depositAddress: user.mock ? null : address,
    depositAssets: user.mock ? [] : await depositAssets(),
    ...held,
  };
}

/** A positive decimal with no more places than the token has, in the token's smallest unit. */
function units(amount: unknown, decimals: number): bigint {
  if (typeof amount !== "string" || amount.length > 40 || !/^\d+(\.\d+)?$/.test(amount)) throw new FundsError("Enter an amount such as 25 or 0.5");
  if ((amount.split(".")[1]?.length ?? 0) > decimals) throw new FundsError(`This asset has at most ${decimals} decimal places`);
  const n = parseUnits(amount, decimals);
  if (n <= 0n) throw new FundsError("The amount must be greater than zero");
  return n;
}

export async function simulateDeposit(user: StoredUser, amount: unknown) {
  ownerOf(user);
  if (!user.mock) throw new FundsError("Live deposits are sent on-chain from your wallet");
  const value = Number(units(amount, SIM_ASSET.decimals)) / 100;
  if (value > MAX_SIM_DEPOSIT) throw new FundsError(`Simulated deposits are limited to $${MAX_SIM_DEPOSIT.toLocaleString("en-US")}`);
  await addFunds(user.userId, { id: randomUUID(), at: new Date().toISOString(), type: "deposit", amount: value });
}

// ---------------------------------------------------------------- withdraw: review, then confirm

interface Pending {
  userId: string;
  quote: WithdrawQuote;
  transferId?: string;
  payloads?: unknown[];
}

const TTL_MS = 120_000;
// globalThis so every route bundle shares one map in dev.
const g = globalThis as unknown as { __pendingWithdrawals?: Map<string, Pending> };
const pending = (g.__pendingWithdrawals ??= new Map());

/** Checks a withdrawal and, on a live account, creates the unsigned transfer. The destination is always the user's own wallet. */
export async function prepareWithdrawal(user: StoredUser, assetId: unknown, amount: unknown): Promise<WithdrawQuote> {
  const wallet = ownerOf(user);
  const { withdrawable } = await balances(user);
  const asset = withdrawable.find((a) => a.assetId === assetId);
  if (!asset) throw new FundsError("That asset is not available to withdraw");
  const wanted = units(amount, asset.decimals);
  if (wanted > parseUnits(asset.available, asset.decimals)) throw new FundsError(`Only ${asset.available} ${asset.symbol} is available`);

  let transfer: tm.Transfer | undefined;
  if (!user.mock) {
    transfer = await tm.createTransfer(user, { asset_id: asset.assetId, qty: amount as string, qty_unit: "base", to: wallet });
    // Check what is about to be signed against what was asked for.
    const same = isAddress(transfer.to, { strict: false }) && isAddressEqual(transfer.to as Address, wallet as Address) &&
      transfer.asset_id === asset.assetId && transfer.qty_unit === "base" && parseUnits(transfer.qty, asset.decimals) === wanted;
    if (!same || transfer.status !== "awaiting_signature" || !transfer.payloads?.length) {
      throw new FundsError("The Gateway returned a transfer that does not match this request. Nothing was signed.");
    }
  }

  const now = Date.now();
  for (const [k, v] of pending) if (Date.parse(v.quote.expiresAt) < now) pending.delete(k);
  const quote: WithdrawQuote = {
    withdrawalId: randomUUID(), symbol: asset.symbol, chain: asset.chain, amount: amount as string, to: wallet,
    fee: transfer?.fee, received: transfer?.received, expiresAt: new Date(now + TTL_MS).toISOString(), simulated: user.mock,
  };
  pending.set(quote.withdrawalId, { userId: user.userId, quote, transferId: transfer?.id, payloads: transfer?.payloads });
  return quote;
}

/** Signs and executes a reviewed withdrawal. Single use, and only by the user it was prepared for. */
export async function confirmWithdrawal(user: StoredUser, withdrawalId: unknown): Promise<WithdrawResult> {
  const p = typeof withdrawalId === "string" ? pending.get(withdrawalId) : undefined;
  if (!p || p.userId !== user.userId) throw new FundsError("This withdrawal is no longer pending. Check your balance before trying again.");
  pending.delete(p.quote.withdrawalId);
  if (Date.parse(p.quote.expiresAt) < Date.now()) throw new FundsError("The review expired. Please start the withdrawal again.");

  if (user.mock) {
    return withLock(`withdraw:${user.userId}`, async () => {
      const cash = Number((await simulatedBalances(await freshUser(user))).data[0].available);
      if (Number(p.quote.amount) > cash) throw new FundsError(`Only ${cash.toFixed(2)} USDC is available`);
      await addFunds(user.userId, { id: randomUUID(), at: new Date().toISOString(), type: "withdraw", amount: Number(p.quote.amount) });
      return { status: "completed", txHash: `0x${randomBytes(32).toString("hex")}`, simulated: true };
    });
  }

  const signatures = tm.signPayloads(user, p.payloads!);
  let t: tm.Transfer;
  try {
    t = await tm.executeTransfer(user, p.transferId!, signatures);
  } catch (e) {
    // The request can fail after the transfer was submitted, so ask what happened before reporting.
    const now = await tm.getTransfer(user, p.transferId!).catch(() => undefined);
    if (!now) throw new FundsError(`${(e as Error).message}. The outcome is unknown: check your balance before trying again (transfer ${p.transferId}).`);
    if (now.status === "awaiting_signature") throw new FundsError(`${(e as Error).message}. Nothing was sent.`);
    t = now;
  }
  for (let i = 0; i < 20 && t.status === "pending"; i++) {
    await sleep(2000);
    t = await tm.getTransfer(user, t.id).catch(() => t);
  }
  if (t.status === "failed") throw new FundsError(`Withdrawal failed${t.failure_reason ? `: ${t.failure_reason}` : ""}`);
  return {
    status: t.status === "completed" ? "completed" : "pending",
    txHash: t.tx_hash || undefined,
    url: t.explorer_url?.startsWith("https://") ? t.explorer_url : t.tx_hash ? explorerUrl(t.chain ?? p.quote.chain, t.tx_hash) : undefined,
    simulated: false,
  };
}

/** The stored user as of now: another withdrawal may have changed it since the request began. */
async function freshUser(user: StoredUser) {
  return (await getUserById(user.userId)) ?? user;
}
