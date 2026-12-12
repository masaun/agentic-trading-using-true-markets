/** Moving money between a user's browser wallet and True Markets wallet. */
import { randomUUID } from "node:crypto";
import { isAddress, isAddressEqual, parseUnits, type Address } from "viem";
import type { DepositAsset, FundsOverview, WithdrawAsset, WithdrawQuote, WithdrawResult } from "@/components/types";
import { evmChain } from "./chains";
import * as tm from "./client";
import { isTestNetwork, txLink } from "./explorer";
import { putPendingItem, takePendingItem, type StoredUser } from "./store";

/** The Gateway's placeholder address for a chain's native coin. */
const NATIVE = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An error whose message can be shown to the user as the reason a request was refused. */
export class FundsError extends Error {}

let catalog: { all: DepositAsset[]; exp: number } | null = null;

/** Every token on a supported EVM chain, in the Gateway catalog, and the chain's native coin. */
async function evmAssets(): Promise<DepositAsset[]> {
  if (catalog && catalog.exp > Date.now()) return catalog.all;
  const all = (await tm.listAssets()).flatMap((a): DepositAsset[] => {
    const chain = evmChain(a.chain);
    if (a.venue !== "defi" || !chain || !a.address || !isAddress(a.address, { strict: false }) || a.decimals === undefined) return [];
    const native = a.address.toLowerCase() === NATIVE;
    return [{ assetId: a.id, symbol: a.symbol, chain: a.chain, decimals: a.decimals, evm: chain, token: native ? null : (a.address as Address), stable: !!a.stable }];
  });
  catalog = { all, exp: Date.now() + 10 * 60_000 };
  return all;
}

/** Tokens of the connected wallet worth showing: every catalog token, stablecoins first. */
export const walletAssets = () => evmAssets().then((a) => [...a].sort(order));

const order = (a: DepositAsset, b: DepositAsset) => Number(!a.token) - Number(!b.token) || a.chain.localeCompare(b.chain) || a.symbol.localeCompare(b.symbol);

/** Stablecoins on supported EVM chains: the cash that buys spend. Native coins (such as ETH on Base) are not offered. */
export async function depositAssets(): Promise<DepositAsset[]> {
  return (await evmAssets()).filter((a) => a.stable && a.token).sort(order);
}

async function balances(user: StoredUser): Promise<Pick<FundsOverview, "withdrawable" | "elsewhere">> {
  const rows: any[] = (await tm.getBalances(user)).data ?? [];
  const withdrawable: WithdrawAsset[] = [];
  const elsewhere: FundsOverview["elsewhere"] = [];
  for (const b of rows) {
    if (!(Number(b.available) > 0) || isTestNetwork(b.chain ?? "")) continue;
    const chain = b.venue !== "cefi" ? evmChain(b.chain) : undefined;
    if (chain && b.asset_id && Number.isInteger(b.decimals)) {
      withdrawable.push({ assetId: b.asset_id, symbol: b.symbol, chain: b.chain, decimals: b.decimals, available: String(b.available) });
    } else {
      elsewhere.push({ symbol: b.symbol, chain: b.chain ?? b.venue ?? "unknown", available: String(b.available) });
    }
  }
  return { withdrawable, elsewhere };
}

export async function fundsOverview(user: StoredUser): Promise<FundsOverview> {
  const address = user.wallets.find((w) => w.chain_family === "evm")?.address;
  if (!address) throw new FundsError("This account has no EVM wallet");
  const held = await balances(user).then(
    (b) => ({ ...b, balancesError: undefined }),
    (e: Error) => ({ withdrawable: [], elsewhere: [], balancesError: e.message }),
  );
  return { wallet: user.externalWallet, depositAddress: address, depositAssets: await depositAssets(), ...held };
}

/** A positive decimal with no more places than the token has, in the token's smallest unit. */
function units(amount: unknown, decimals: number): bigint {
  if (typeof amount !== "string" || amount.length > 40 || !/^\d+(\.\d+)?$/.test(amount)) throw new FundsError("Enter an amount such as 25 or 0.5");
  if ((amount.split(".")[1]?.length ?? 0) > decimals) throw new FundsError(`This asset has at most ${decimals} decimal places`);
  const n = parseUnits(amount, decimals);
  if (n <= 0n) throw new FundsError("The amount must be greater than zero");
  return n;
}

// ---------------------------------------------------------------- withdraw: review, then confirm

interface Pending {
  quote: WithdrawQuote;
  transferId: string;
  payloads: unknown[];
}

const TTL_MS = 120_000;

/** Checks a withdrawal and creates the unsigned transfer. The destination is always the user's own wallet. */
export async function prepareWithdrawal(user: StoredUser, assetId: unknown, amount: unknown): Promise<WithdrawQuote> {
  const wallet = user.externalWallet;
  const { withdrawable } = await balances(user);
  const asset = withdrawable.find((a) => a.assetId === assetId);
  if (!asset) throw new FundsError("That asset is not available to withdraw");
  const wanted = units(amount, asset.decimals);
  if (wanted > parseUnits(asset.available, asset.decimals)) throw new FundsError(`Only ${asset.available} ${asset.symbol} is available`);

  const transfer = await tm.createTransfer(user, { asset_id: asset.assetId, qty: amount as string, qty_unit: "base", to: wallet });
  // Check what is about to be signed against what was asked for.
  const same = isAddress(transfer.to, { strict: false }) && isAddressEqual(transfer.to as Address, wallet as Address) &&
    transfer.asset_id === asset.assetId && transfer.qty_unit === "base" && parseUnits(transfer.qty, asset.decimals) === wanted;
  if (!same || transfer.status !== "awaiting_signature" || !transfer.payloads?.length) {
    throw new FundsError("The Gateway returned a transfer that does not match this request. Nothing was signed.");
  }

  const now = Date.now();
  const quote: WithdrawQuote = {
    withdrawalId: randomUUID(), symbol: asset.symbol, chain: asset.chain, amount: amount as string, to: wallet,
    fee: transfer.fee, received: transfer.received, expiresAt: new Date(now + TTL_MS).toISOString(),
  };
  const held: Pending = { quote, transferId: transfer.id, payloads: transfer.payloads };
  await putPendingItem("withdrawal", quote.withdrawalId, user.userId, held, now + TTL_MS);
  return quote;
}

/** Signs and executes a reviewed withdrawal. Single use, and only by the user it was prepared for. */
export async function confirmWithdrawal(user: StoredUser, withdrawalId: unknown): Promise<WithdrawResult> {
  const id = typeof withdrawalId === "string" && /^[0-9a-f-]{36}$/.test(withdrawalId) ? withdrawalId : undefined;
  const p = id ? await takePendingItem<Pending>("withdrawal", id, user.userId) : undefined;
  if (!p) throw new FundsError("This withdrawal is no longer pending. Check your balance before trying again.");
  if (Date.parse(p.quote.expiresAt) < Date.now()) throw new FundsError("The review expired. Please start the withdrawal again.");

  const signatures = tm.signPayloads(user, p.payloads);
  let t: tm.Transfer;
  try {
    t = await tm.executeTransfer(user, p.transferId, signatures);
  } catch (e) {
    // The request can fail after the transfer was submitted, so ask what happened before reporting.
    const now = await tm.getTransfer(user, p.transferId).catch(() => undefined);
    if (!now) throw new FundsError(`${(e as Error).message}. The outcome is unknown: check your balance before trying again (transfer ${p.transferId}).`);
    if (now.status === "awaiting_signature") throw new FundsError(`${(e as Error).message}. Nothing was sent.`);
    t = now;
  }
  for (let i = 0; i < 20 && t.status === "pending"; i++) {
    await sleep(2000);
    t = await tm.getTransfer(user, t.id).catch(() => t);
  }
  if (t.status === "failed") throw new FundsError(`Withdrawal failed${t.failure_reason ? `: ${t.failure_reason}` : ""}`);
  const tx = txLink(t, p.quote.chain);
  return { status: t.status === "completed" ? "completed" : "pending", txHash: tx?.hash, url: tx?.url };
}
