/**
 * Lending and borrowing against bStocks (Coinbase tokenized stocks) on Aave V4, Base mainnet only.
 *
 * The AI Trading Agent reads, checks and quotes here (`lend` command). The user signs: the quote's Sign button calls
 * `settleLend`, which moves tokens out of the True Markets wallet when needed (a Gateway transfer the server signs),
 * then hands the Aave transactions to the connected wallet. The model never reaches `settleLend`.
 */
import { randomUUID } from "node:crypto";
import { erc20Abi, formatUnits, isAddressEqual, type Address } from "viem";
import type { Ctx, CmdResult } from "../agent/agent-skills/scripts/cli/commands";
import type { Parsed } from "../agent/agent-skills/scripts/cli/parse";
import type { AgentEvent, LendQuote, LendTx } from "../agent/types";
import { assetViolation, chainAllowed, serverMaxOrderUsd, valueViolation, type AssetClass } from "../policy/policy";
import { loadPolicy, readableError } from "../policy/source";
import { baseClient, linkViolation } from "../registry/registry";
import { chainLabel, chainsInText, evmChain } from "../truemarkets/chains";
import * as tm from "../truemarkets/client";
import { chainMatches } from "../truemarkets/explorer";
import { confirmWithdrawal, prepareWithdrawal } from "../truemarkets/funds";
import { marketData } from "../truemarkets/market";
import { putPendingItem, takePendingItem, type StoredUser } from "../truemarkets/store";
import {
  AaveError, BASE_CHAIN_ID, InsufficientBalance, buildTxs, findStock, loadMarkets, loadPosition, previewHealth, stocksOf, usdcOf,
  type Action, type Market, type Position, type Tx,
} from "./aave";

const TTL_MS = 120_000;
const ACTIONS = ["deposit", "withdraw", "borrow", "repay"] as const;

/** A borrow or withdrawal may not leave the health factor below this. 1 is liquidation. */
export const minHealthFactor = () => {
  const n = Number(process.env.LENDING_MIN_HEALTH_FACTOR ?? 1.5);
  return Number.isFinite(n) && n > 1 ? n : 1.5;
};

const fail = (text: string): CmdResult => ({ ok: false, text });
/** The Agent says this to the user as it is and stops: only the user can answer. */
const ask = (text: string, data: object = {}): CmdResult => ({ ok: true, text, data: { awaitingUser: true, ...data } });

class Refusal extends Error {}
const refuse = (m: string): never => {
  throw new Refusal(m);
};

const evmWallet = (user: StoredUser) => user.externalWallet as Address;
const fmt = (n: number, dp = 4) => n.toLocaleString("en-US", { maximumFractionDigits: dp });
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const pct = (n: number) => `${(n * 100).toFixed(2)}%`;
const hf = (n: number | null) => (n === null ? "no debt" : n.toFixed(2));
const underlying = (m: Market) => m.symbol.replace(/c$/, "").toUpperCase();

/** A positive decimal with no more places than the token has. */
function amountArg(raw: string | undefined, decimals: number): string {
  if (!raw || !/^\d+(\.\d+)?$/.test(raw)) throw new Refusal("Give an amount such as 2 or 0.5.");
  if ((raw.split(".")[1]?.length ?? 0) > decimals) throw new Refusal(`This token has at most ${decimals} decimal places.`);
  if (!(Number(raw) > 0)) throw new Refusal("The amount must be greater than zero.");
  return raw;
}

/** A number as a plain decimal string, rounded to the token's places. */
const plain = (n: number, decimals: number, up = false) => {
  const f = 10 ** Math.min(decimals, 8);
  return String((up ? Math.ceil(n * f - 1e-9) : Math.floor(n * f + 1e-9)) / f);
};

// ---------------------------------------------------------------- balances

export interface Holding {
  market: Market;
  /** In the connected wallet, on Base. */
  wallet: number;
  /** In the True Markets wallet, on Base. */
  tm: number;
  /** The True Markets token is the same contract as Aave's. Without that, it cannot be moved into Aave. */
  sameToken: boolean;
  tmAssetId?: string;
}

async function walletBalance(token: Address, owner: Address, decimals: number): Promise<number> {
  const raw = await baseClient().readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
  return Number(formatUnits(raw, decimals));
}

/** What the user holds of each market's token, in both wallets. A balance that cannot be read counts as zero. */
export async function holdings(user: StoredUser, markets: Market[]): Promise<Holding[]> {
  const [rows, catalog] = await Promise.all([
    tm.getBalances(user).then((b: any) => (b?.data ?? []) as any[]).catch(() => [] as any[]),
    tm.listAssets().catch(() => [] as tm.Asset[]),
  ]);
  return Promise.all(markets.map(async (market): Promise<Holding> => {
    const row = rows.find((r) => String(r.symbol ?? "").toUpperCase() === market.symbol.toUpperCase() && chainMatches(r.chain ?? "", "base"));
    const listed = catalog.find((a) => a.symbol.toUpperCase() === market.symbol.toUpperCase() && chainMatches(a.chain, "base"));
    const sameToken = !!listed?.address && isAddressEqual(listed.address as Address, market.token);
    const wallet = await walletBalance(market.token, evmWallet(user), market.decimals).catch(() => 0);
    return { market, wallet, tm: Number(row?.available) > 0 ? Number(row.available) : 0, sameToken, tmAssetId: row?.asset_id };
  }));
}

/** Rough dollar value of one token, from the Market Data API. Undefined when it cannot be read. */
async function price(m: Market): Promise<number | undefined> {
  const md = await marketData(underlying(m)).catch(() => null);
  return md?.data.at(-1)?.value;
}

// ---------------------------------------------------------------- checks

/** Everything the agent refuses before it gets to the amounts: the wallet link, the policy, and the one chain. */
async function gate(user: StoredUser, ctx: Ctx, market?: Market) {
  const link = await linkViolation(user).catch((e) => `Your wallet link on Base could not be read. ${readableError(e)}`);
  if (link) refuse(link);
  const { policy } = await loadPolicy(user).catch((e) => refuse(`Your policy could not be read, so this cannot be checked. ${readableError(e)}`));
  if (!policy.enabled) refuse("Blocked by your trading policy: Agent trading is paused.");
  if (!chainAllowed(policy, "base")) refuse("Blocked by your trading policy: Base is not an allowed chain, and lending runs on Base only.");
  if (market) {
    const reason = assetViolation(policy, { symbol: market.symbol.toUpperCase(), underlying: underlying(market), catalogClass: "stock" as AssetClass });
    if (reason) refuse(`Blocked by your trading policy: ${reason}`);
    if (market.paused || market.frozen) refuse(`${market.symbol} is ${market.paused ? "paused" : "frozen"} on Aave (for example during a corporate action). Try again later.`);
  }
  return policy;
}

/** The text that sends a user towards a bStock they hold on Base. */
async function switchHint(user: StoredUser, markets: Market[]): Promise<string> {
  const held = (await holdings(user, stocksOf(markets))).filter((h) => h.tm > 0 || h.wallet > 0);
  if (!held.length) {
    return "You hold no bStocks on Base yet. Buy one first, for example “Buy $50 of TSLAC on Base”, then ask me to deposit it as collateral.";
  }
  const list = held.map((h) => `${fmt(h.tm + h.wallet)} ${h.market.symbol.toUpperCase()}`).join(", ");
  const first = held[0].market.symbol.toUpperCase();
  return `You hold ${list} on Base. To use one, say for example “Deposit ${fmt(held[0].tm + held[0].wallet, 2)} ${first} as collateral”.`;
}

/**
 * Lending exists for bStocks on Base only. A prompt that names another chain, or a stock that is not a bStock Aave lists,
 * is refused with a pointer to the bStocks the user holds on Base.
 */
async function chainGate(user: StoredUser, ctx: Ctx, markets: Market[], symbol: string | undefined): Promise<CmdResult | undefined> {
  const others = chainsInText(ctx.viaAgent ? ctx.prompt ?? "" : "").filter((c) => !chainMatches(c, "base"));
  const unlisted = !!symbol && !findStock(markets, symbol) && !/^usdc?$/i.test(symbol);
  if (!others.length && !unlisted) return undefined;
  const why = others.length
    ? `Lending and borrowing work only with bStocks on Base mainnet, not on ${others.map(chainLabel).join(", ")}.`
    : `${symbol!.toUpperCase()} is not a bStock that Aave V4 lists on Base (${stocksOf(markets).map((m) => m.symbol.toUpperCase()).join(", ")}).`;
  return ask(`${why} Nothing was done. ${await switchHint(user, markets)}`, { rejected: true });
}

// ---------------------------------------------------------------- moving tokens out of the True Markets wallet

interface Move {
  withdrawalId: string;
  qty: string;
  fee?: string;
}

/**
 * Makes sure `amount` of the token is in the connected wallet, because only that wallet can send an Aave transaction.
 * A shortfall is taken from the True Markets wallet with a reviewed transfer, which the server signs after the user clicks Sign.
 */
async function planMove(user: StoredUser, h: Holding, amount: number): Promise<Move | undefined> {
  const short = amount - h.wallet;
  if (short <= 1e-9) return undefined;
  if (h.tm + h.wallet < amount - 1e-9) {
    refuse(`You hold ${fmt(h.wallet)} ${h.market.symbol} in your connected wallet and ${fmt(h.tm)} in your True Markets wallet on Base, but ${fmt(amount)} is needed.`);
  }
  if (!h.sameToken || !h.tmAssetId) {
    refuse(`Your True Markets ${h.market.symbol} is not the token Aave accepts (${h.market.token}), so it cannot be moved into Aave.`);
  }
  const qty = plain(short, h.market.decimals, true);
  const q = await prepareWithdrawal(user, h.tmAssetId!, qty).catch((e) => refuse(`The transfer out of your True Markets wallet could not be prepared: ${readableError(e)}`));
  if (q.received && Number(q.received) + 1e-9 < short) {
    refuse(`The transfer fee leaves you ${fmt(short - Number(q.received))} ${h.market.symbol} short. Use a smaller amount.`);
  }
  return { withdrawalId: q.withdrawalId, qty, fee: q.fee };
}

// ---------------------------------------------------------------- quote

interface PendingLend {
  userId: string;
  action: Action;
  symbol: string;
  amount: string;
  move?: Move;
  prompt: string;
  expiresAt: number;
}

const stepper = (emit: Ctx["emit"]) => {
  const running = new Map<string, string>();
  const step = (id: string, label: string, status: "running" | "done" | "error", detail?: string) => {
    if (status === "running") running.set(id, label);
    else running.delete(id);
    emit({ type: "step", id, label, status, detail });
  };
  const failAll = (reason: string) => {
    for (const [id, label] of running) step(id, label, "error");
    step("fail", "Loan action could not be completed", "error", reason);
  };
  return { step, failAll };
};

/** `lend <markets|positions|deposit|withdraw|borrow|repay> …` */
export async function lend(p: Parsed, ctx: Ctx): Promise<CmdResult> {
  const sub = p.positionals[0];
  if (!sub || (sub !== "markets" && sub !== "positions" && !ACTIONS.includes(sub as Action))) {
    return fail("Usage: lend <markets | positions | deposit SYMBOL AMOUNT | withdraw SYMBOL AMOUNT|all | borrow USDC AMOUNT | repay USDC AMOUNT|all>");
  }
  const { user, emit } = ctx;
  const { step, failAll } = stepper(emit);
  try {
    const markets = await loadMarkets();
    if (sub === "markets") return marketsText(user, markets);
    if (sub === "positions") return positionsText(user, markets);

    const action = sub as Action;
    const raw = p.positionals[1];
    if (!raw) return ask(`Which asset? ${action === "borrow" || action === "repay" ? "USDC" : stocksOf(markets).map((m) => m.symbol.toUpperCase()).join(", ")}.`);
    const rejected = await chainGate(user, ctx, markets, raw);
    if (rejected) return rejected;
    // Borrowing and repaying are in USDC. Collateral is always a bStock.
    const usdc = usdcOf(markets)!;
    const isCash = action === "borrow" || action === "repay";
    if (isCash && !/^usdc?$/i.test(raw)) refuse(`Only USDC can be borrowed against bStocks on Aave V4 (you asked for ${raw.toUpperCase()}).`);
    if (!isCash && /^usdc?$/i.test(raw)) refuse(`USDC is borrowed, not deposited as collateral. Name a bStock: ${stocksOf(markets).map((m) => m.symbol.toUpperCase()).join(", ")}.`);
    const market = isCash ? usdc : findStock(markets, raw)!;

    step("guard", "Checking your wallet link, policy and chain (Base only)", "running");
    const policy = await gate(user, ctx, market);
    step("guard", "Checking your wallet link, policy and chain (Base only)", "done", `${action} ${market.symbol} on Base · Aave V4`);

    step("aave", "Reading your Aave V4 position on Base", "running");
    const position = await loadPosition(evmWallet(user));
    step("aave", "Reading your Aave V4 position on Base", "done", `Collateral ${usd(position.collateralUsd)} · debt ${usd(position.debtUsd)} · health ${hf(position.healthFactor)}`);

    const rawAmount = p.positionals[2];
    const all = /^all$/i.test(rawAmount ?? "");
    let amount: string;
    if (all && action === "repay") amount = plain(position.borrows.find((b) => b.symbol === market.symbol)?.amount ?? 0, market.decimals, true);
    else if (all && action === "withdraw") amount = plain(position.supplies.find((s) => s.symbol === market.symbol)?.withdrawable ?? 0, market.decimals);
    else if (!rawAmount) return ask(`How much ${market.symbol.toUpperCase()} should I ${action}?`);
    else amount = amountArg(rawAmount, market.decimals);
    const n = Number(amount);
    if (!(n > 0)) refuse(`You have no ${market.symbol} ${action === "repay" ? "debt" : "collateral"} to ${action}.`);

    const rows: [string, string][] = [["Action", action.toUpperCase()], ["Asset", `${market.symbol} · Aave V4 Coinbase Stocks · Base`], ["Amount", `${amount} ${market.symbol}`]];
    let move: Move | undefined;
    let after: number | null | undefined;

    if (action === "deposit") {
      const [h] = await holdings(user, [market]);
      move = await planMove(user, h, n);
      rows.push(["Collateral factor", pct(market.collateralFactor)], ["Supply APY", pct(market.supplyApy)]);
    }

    if (action === "borrow") {
      if (position.collateralUsd <= 0 || n > position.borrowableUsd + 1e-6) {
        return ask(await needCollateral(user, markets, position, n), { needsCollateral: true, borrowableUsd: position.borrowableUsd });
      }
      const cap = serverMaxOrderUsd();
      if (n > cap) refuse(`Amount $${n} exceeds the per-order limit of $${cap}.`);
      const reason = valueViolation({ ...policy, dailyUsd: null }, n);
      if (reason) refuse(`Blocked by your trading policy: ${reason}`);
      after = await needHealth("borrow", market, user, amount);
      rows.push(["Health factor", `${hf(position.healthFactor)} → ${hf(after)} (floor ${minHealthFactor().toFixed(2)})`], ["Borrow APY", pct(market.borrowApy)], ["Received in", "your connected wallet"]);
    }

    if (action === "withdraw") {
      const s = position.supplies.find((x) => x.symbol === market.symbol);
      if (!s || s.withdrawable <= 0) refuse(`You have no ${market.symbol} collateral on Aave to withdraw.`);
      if (n > s!.withdrawable + 1e-9) refuse(`Only ${fmt(s!.withdrawable)} ${market.symbol} can be withdrawn now.`);
      if (position.debtUsd > 0) {
        after = await needHealth("withdraw", market, user, amount);
        rows.push(["Health factor", `${hf(position.healthFactor)} → ${hf(after)} (floor ${minHealthFactor().toFixed(2)})`]);
      }
      rows.push(["Received in", "your connected wallet"]);
    }

    if (action === "repay") {
      const debt = position.borrows.find((x) => x.symbol === market.symbol)?.amount ?? 0;
      if (debt <= 0) refuse("You have no USDC debt on Aave to repay.");
      if (n > debt + 1e-6) refuse(`Your USDC debt is ${fmt(debt, 6)}. Repay that much or less.`);
      const [h] = await holdings(user, [market]);
      move = await planMove(user, h, n);
      rows.push(["Debt now", `${fmt(debt, 6)} USDC`]);
    }

    if (move) rows.push(["First", `Move ${move.qty} ${market.symbol} from your True Markets wallet to your connected wallet${move.fee && Number(move.fee) > 0 ? ` (fee ${move.fee})` : ""}`]);
    rows.push(["Then", "Your connected wallet signs each Aave transaction (approve if needed, then " + action + ")"]);

    if (ctx.tradesLeft.n <= 0) refuse("Only one trade or loan action may be quoted per request.");
    ctx.tradesLeft.n--;
    const id = randomUUID();
    const pending: PendingLend = { userId: user.userId, action, symbol: market.symbol, amount, move, prompt: ctx.prompt ?? `cli: lend ${action}`, expiresAt: Date.now() + TTL_MS };
    await putPendingItem("lending", id, user.userId, pending, pending.expiresAt);
    const quote: LendQuote = { quoteId: id, action, symbol: market.symbol, amount, rows, expiresAt: new Date(pending.expiresAt).toISOString() };
    emit({ type: "lend", quote });
    return {
      ok: true,
      data: { awaitingUserSignature: true, ...quote },
      text: `Quote ready: ${action} ${amount} ${market.symbol} on Aave V4 (Base). NOT executed yet: the user must click Sign in the chat (quote id ${id}, expires in 2 minutes). Tell the user to review it; do not run lend again.`,
    };
  } catch (e: any) {
    failAll(e.message);
    return fail(e instanceof Refusal || e instanceof AaveError ? `Not done: ${e.message}` : `Not done: ${readableError(e)}`);
  }
}

/** The health factor after the action, refused when it is under the floor or cannot be simulated. */
async function needHealth(action: "borrow" | "withdraw", market: Market, user: StoredUser, amount: string): Promise<number | null> {
  const after = await previewHealth(action, market, evmWallet(user), amount).catch((e) => refuse(`Aave says this ${action} is not safe, or could not simulate it, so it was not quoted: ${readableError(e)}`));
  // A borrow always leaves debt, so "no debt" means the simulation told us nothing.
  if (action === "borrow" && after === null) refuse("Aave could not simulate the health factor after this borrow, so it was not quoted.");
  if (after !== null && after < minHealthFactor()) {
    refuse(`This ${action} would leave your health factor at ${after.toFixed(2)}, below the safety floor of ${minHealthFactor().toFixed(2)} (liquidation is at 1.00). Use a smaller amount.`);
  }
  return after;
}

/** Borrowing needs collateral first: say what is missing, and which bStocks the user could deposit. */
async function needCollateral(user: StoredUser, markets: Market[], position: Position, wanted: number): Promise<string> {
  const held = (await holdings(user, stocksOf(markets))).filter((h) => h.tm + h.wallet > 0);
  const head = position.collateralUsd <= 0
    ? "You have no collateral on Aave yet, and USDC can only be borrowed against a deposited bStock."
    : `Your collateral lets you borrow up to ${usd(position.borrowableUsd)} more, not ${usd(wanted)}.`;
  if (!held.length) return `${head} You hold no bStocks on Base. Buy one first, for example “Buy $50 of TSLAC on Base”. Nothing was borrowed.`;
  const lines = await Promise.all(held.map(async (h) => {
    const px = await price(h.market);
    const qty = h.tm + h.wallet;
    const cap = px ? ` (worth about ${usd(qty * px)}, borrow up to about ${usd(qty * px * h.market.collateralFactor)})` : "";
    return `${fmt(qty)} ${h.market.symbol.toUpperCase()}${cap}`;
  }));
  const first = held[0].market.symbol.toUpperCase();
  return `${head} Which bStock, and how much, do you want to deposit as collateral first? You hold ${lines.join("; ")}. Reply for example “Deposit ${fmt(held[0].tm + held[0].wallet, 2)} ${first} as collateral”, then ask to borrow again. Nothing was borrowed.`;
}

async function marketsText(user: StoredUser, markets: Market[]): Promise<CmdResult> {
  const held = await holdings(user, markets).catch(() => []);
  const rows = stocksOf(markets).map((m) => {
    const h = held.find((x) => x.market.symbol === m.symbol);
    return { symbol: m.symbol, collateralFactor: m.collateralFactor, supplyApy: m.supplyApy, paused: m.paused || m.frozen, trueMarkets: h?.tm ?? 0, wallet: h?.wallet ?? 0 };
  });
  const cash = usdcOf(markets);
  return {
    ok: true,
    data: { collateral: rows, borrow: cash && { symbol: cash.symbol, borrowApy: cash.borrowApy } },
    text: `Aave V4 on Base. Collateral: ${rows.map((r) => `${r.symbol.toUpperCase()} (max LTV ${pct(r.collateralFactor)}${r.paused ? ", paused" : ""}; you hold ${fmt(r.trueMarkets)} in True Markets, ${fmt(r.wallet)} in wallet)`).join("; ")}. Borrow: USDC at ${pct(cash?.borrowApy ?? 0)} APY.`,
  };
}

async function positionsText(user: StoredUser, markets: Market[]): Promise<CmdResult> {
  const pos = await loadPosition(evmWallet(user));
  const held = (await holdings(user, stocksOf(markets))).filter((h) => h.tm + h.wallet > 0);
  return {
    ok: true,
    data: { position: pos, held: held.map((h) => ({ symbol: h.market.symbol, trueMarkets: h.tm, wallet: h.wallet })), minHealthFactor: minHealthFactor() },
    text: `Aave V4 on Base: collateral ${usd(pos.collateralUsd)} (${pos.supplies.map((s) => `${fmt(s.amount)} ${s.symbol}`).join(", ") || "none"}), debt ${usd(pos.debtUsd)}, can borrow ${usd(pos.borrowableUsd)} more, health factor ${hf(pos.healthFactor)}. bStocks held on Base: ${held.map((h) => `${fmt(h.tm)} ${h.market.symbol.toUpperCase()} in True Markets, ${fmt(h.wallet)} in wallet`).join("; ") || "none"}.`,
  };
}

// ---------------------------------------------------------------- sign

/** The addresses an Aave plan may call: the spoke, its gateway and the tokens (approvals). Anything else is refused. */
function checkTxs(txs: Tx[], markets: Market[]): LendTx[] {
  const allowed = new Set(markets.flatMap((m) => [m.spoke, m.gateway, m.token].map((a) => a.toLowerCase())));
  return txs.map((t) => {
    if (t.chainId !== BASE_CHAIN_ID) throw new Error(`Aave returned a transaction for chain ${t.chainId}, not Base.`);
    if (!allowed.has(t.to.toLowerCase())) throw new Error(`Aave returned a call to ${t.to}, which is not an Aave V4 or bStock contract. Nothing was sent.`);
    if (BigInt(t.value) !== 0n) throw new Error("Aave returned a transaction that sends ETH. Nothing was sent.");
    return { to: t.to, data: t.data, value: "0x0", label: t.label };
  });
}

/** Sign (or cancel): runs the move out of the True Markets wallet, then returns the Aave transactions for the connected wallet. */
export async function settleLend(user: StoredUser, quoteId: string, decision: "sign" | "cancel", emit: (e: AgentEvent) => void): Promise<CmdResult> {
  const { step, failAll } = stepper(emit);
  const item = await takePendingItem<PendingLend>("lending", quoteId, user.userId).catch(() => undefined);
  if (!item) return fail("No pending loan quote with that id (already signed, cancelled, or not yours).");
  if (item.expiresAt < Date.now()) return fail("The quote expired. Please ask again.");
  if (decision === "cancel") {
    step("sign", "Cancelled by you. Nothing was executed", "done");
    return { ok: true, text: `Cancelled ${item.action} ${item.amount} ${item.symbol}. Nothing was executed.` };
  }
  try {
    step("policy", "Checking your wallet link and trading policy again", "running");
    const markets = await loadMarkets();
    const market = [...stocksOf(markets), usdcOf(markets)!].find((m) => m.symbol === item.symbol);
    if (!market) throw new Error(`${item.symbol} is no longer listed on Aave.`);
    await gate(user, { user, emit, tradesLeft: { n: 0 } } as Ctx, market);
    if (item.action === "borrow" || item.action === "withdraw") {
      // Read again: prices or the position may have moved since the quote. The same floor applies.
      await needHealth(item.action, market, user, item.amount);
    }
    step("policy", "Checking your wallet link and trading policy again", "done");

    if (item.move) {
      step("move", `Moving ${item.move.qty} ${item.symbol} from your True Markets wallet to your connected wallet`, "running");
      const r = await confirmWithdrawal(user, item.move.withdrawalId);
      step("move", `Moving ${item.move.qty} ${item.symbol} from your True Markets wallet to your connected wallet`, "done", r.txHash ? `Tx: ${r.url ?? r.txHash}` : `Status: ${r.status}`);
      step("arrive", "Waiting for the tokens to arrive in your connected wallet", "running");
      let have = 0;
      for (let i = 0; i < 30; i++) {
        have = await walletBalance(market.token, evmWallet(user), market.decimals).catch(() => 0);
        if (have + 1e-9 >= Number(item.amount)) break;
        await new Promise((r2) => setTimeout(r2, 2000));
      }
      if (have + 1e-9 < Number(item.amount)) throw new Error(`The transfer is still settling (your wallet holds ${fmt(have)} ${item.symbol}). Ask again in a minute: nothing was sent to Aave.`);
      step("arrive", "Waiting for the tokens to arrive in your connected wallet", "done");
    }

    step("build", "Preparing the Aave V4 transactions", "running");
    let txs: Tx[];
    try {
      txs = await buildTxs(item.action, market, evmWallet(user), item.amount);
    } catch (e) {
      if (e instanceof InsufficientBalance) throw new Error(`Your connected wallet holds ${fmt(e.available, 8)} ${item.symbol}, but ${fmt(e.required, 8)} is needed.`);
      throw e;
    }
    const checked = checkTxs(txs, markets);
    step("build", "Preparing the Aave V4 transactions", "done", `${checked.length} transaction(s) for your wallet to sign`);
    emit({ type: "txs", quoteId, action: item.action, symbol: item.symbol, amount: item.amount, chain: evmChain("base")!, txs: checked });
    return { ok: true, text: `Waiting for your wallet to sign ${checked.length} transaction(s).` };
  } catch (e: any) {
    failAll(e.message);
    return fail(`Not completed: ${e.message}`);
  }
}

// ---------------------------------------------------------------- the Lending page

export interface LendingOverview {
  wallet: string;
  minHealthFactor: number;
  position: Position;
  collateral: { symbol: string; name: string; collateralFactor: number; supplyApy: number; paused: boolean; trueMarkets: number; wallet: number; supplied: number }[];
  borrow: { symbol: string; borrowApy: number; trueMarkets: number; wallet: number; debt: number } | null;
}

export async function overview(user: StoredUser): Promise<LendingOverview> {
  const markets = await loadMarkets();
  const [held, position] = await Promise.all([holdings(user, markets), loadPosition(evmWallet(user))]);
  const of = (m: Market) => held.find((h) => h.market.symbol === m.symbol);
  const cash = usdcOf(markets);
  return {
    wallet: user.externalWallet,
    minHealthFactor: minHealthFactor(),
    position,
    collateral: stocksOf(markets).map((m) => ({
      symbol: m.symbol, name: m.name, collateralFactor: m.collateralFactor, supplyApy: m.supplyApy, paused: m.paused || m.frozen,
      trueMarkets: of(m)?.tm ?? 0, wallet: of(m)?.wallet ?? 0, supplied: position.supplies.find((s) => s.symbol === m.symbol)?.amount ?? 0,
    })),
    borrow: !cash ? null : { symbol: cash.symbol, borrowApy: cash.borrowApy, trueMarkets: of(cash)?.tm ?? 0, wallet: of(cash)?.wallet ?? 0, debt: position.borrows.find((b) => b.symbol === cash.symbol)?.amount ?? 0 },
  };
}
