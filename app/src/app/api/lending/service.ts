/**
 * Lending and borrowing against bStocks (Coinbase tokenized stocks) on Aave V4, Base mainnet only.
 *
 * Putting a bStock to work takes three separate orders, each with its own quote:
 *   1. `lend transfer` — True Markets wallet -> connected wallet (a Gateway transfer the server signs)
 *   2. `lend deposit`  — connected wallet -> Aave V4, as collateral
 *   3. `lend borrow`   — borrow USDC against that collateral
 *
 * The AI Trading Agent reads, checks and quotes here (`lend` command). The user signs: the quote's Sign button calls
 * `settleLend`. When the Agent is unsure, or a borrow is dangerous, it asks in the chat and waits for the user's
 * "yes" (see `askApproval`). The model never reaches `settleLend` and cannot give that approval.
 */
import { randomUUID } from "node:crypto";
import { encodeFunctionData, erc20Abi, formatUnits, isAddressEqual, numberToHex, parseUnits, type Address } from "viem";
import type { Ctx, CmdResult } from "../agent/agent-skills/scripts/cli/commands";
import type { Parsed } from "../agent/agent-skills/scripts/cli/parse";
import { saveApproval } from "../agent/pending";
import type { AgentEvent, LendQuote, LendTx } from "../agent/types";
import { assetViolation, chainAllowed, serverMaxOrderUsd, valueViolation, type AssetClass } from "../policy/policy";
import { loadPolicy, readableError } from "../policy/source";
import { baseClient, linkViolation } from "../registry/registry";
import { chainLabel, chainsInText, evmChain } from "../truemarkets/chains";
import * as tm from "../truemarkets/client";
import { chainMatches } from "../truemarkets/explorer";
import { confirmWithdrawal, prepareWithdrawal } from "../truemarkets/funds";
import { marketData } from "../truemarkets/market";
import { putPendingItem, saveLoan, takePendingItem, type StoredUser } from "../truemarkets/store";
import {
  AaveError, BASE_CHAIN_ID, InsufficientBalance, UnsafeAction, buildTxs, findStock, loadMarkets, loadPosition, previewHealth, stocksOf, usdcOf,
  type Action, type Market, type Position, type Tx,
} from "./aave";

const TTL_MS = 120_000;
/** `send` is the reverse of `transfer`: connected wallet -> True Markets wallet (ETH and USDC only). */
const ACTIONS = ["transfer", "send", "deposit", "withdraw", "borrow", "repay"] as const;
type LendAction = (typeof ACTIONS)[number];

/** A transfer fee above this share of the amount is unusual enough to ask the user first. */
const FEE_ASK_SHARE = 0.05;
/** Below this health factor a borrow is refused even if the user approves: a small price move would liquidate it. */
const HARD_MIN_HEALTH_FACTOR = 1.05;
/** How far the health factor may move between the user's approval and the action. */
const HEALTH_DRIFT = 0.02;

/** The safety floor. A borrow below it needs the user's approval; a withdrawal below it is refused. 1 is liquidation. */
export const minHealthFactor = () => {
  const n = Number(process.env.LENDING_MIN_HEALTH_FACTOR ?? 1.5);
  return Number.isFinite(n) && n > 1 ? n : 1.5;
};

/** The pool's native coin, used as a token address that means "no token". */
const NATIVE = "0x0000000000000000000000000000000000000000" as Address;
/** ETH, Base's native coin, shaped like a market so the transfer code treats it like a token. It is never lent. */
export const ETH_MARKET = {
  symbol: "ETH", name: "Ether", reserveId: "", token: NATIVE, decimals: 18, collateral: false, borrowable: false,
  collateralFactor: 0, supplyApy: 0, borrowApy: 0, paused: false, frozen: false, spoke: NATIVE, gateway: NATIVE,
} as Market;
export const isNative = (m: Market) => m.token === NATIVE;
/** "All" ETH sent to the True Markets wallet keeps this much in the connected wallet for the network fee. */
const ETH_RESERVE = 0.0003;
const isEth = (s: string | undefined) => /^eth$/i.test(s ?? "");
const tmAddress = (user: StoredUser) => user.wallets.find((w) => w.chain_family === "evm")?.address as Address | undefined;

const fail = (text: string): CmdResult => ({ ok: false, text });
/** The Agent says this to the user as it is and stops: only the user can answer. */
const ask = (text: string, data: object = {}): CmdResult => ({ ok: true, text, data: { awaitingUser: true, ...data } });

/**
 * Asks the user a yes/no question and keeps the command that "yes" runs. Only the chat can answer: the next message is
 * matched in `runAgent` without the model. Callers outside the chat just get the question.
 */
async function askApproval(ctx: Ctx, question: string, command: string[], accepts: Ctx["approved"] = {}): Promise<CmdResult> {
  if (!ctx.viaAgent) return ask(question);
  await saveApproval(ctx.user.userId, { command, prompt: ctx.prompt ?? "", accepts });
  ctx.emit({ type: "approval" });
  return ask(`${question} Reply “yes” to approve, or “no” to stop. Nothing has been executed.`, { needsApproval: true });
}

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
/** A token amount without the rounding that would hide a small shortfall. */
const qtyText = (n: number) => fmt(n, 8);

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

async function walletBalanceText(token: Address, owner: Address, decimals: number): Promise<string> {
  if (token === NATIVE) return formatUnits(await baseClient().getBalance({ address: owner }), decimals);
  const raw = await baseClient().readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
  return formatUnits(raw, decimals);
}

async function walletBalance(token: Address, owner: Address, decimals: number): Promise<number> {
  return Number(await walletBalanceText(token, owner, decimals));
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
    const sameToken = isNative(market) || (!!listed?.address && isAddressEqual(listed.address as Address, market.token));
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
    const reason = assetViolation(policy, { symbol: market.symbol.toUpperCase(), underlying: underlying(market), catalogClass: (isNative(market) ? "crypto" : "stock") as AssetClass });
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
  return `You hold ${list} on Base. To use one, say for example “${firstStep(held[0])}”.`;
}

/** The prompt that starts the three steps for a bStock the user holds: move it first, unless it is already in the connected wallet. */
function firstStep(h: Holding): string {
  const symbol = h.market.symbol.toUpperCase();
  return h.wallet > 0
    ? `Lend ${plain(h.wallet, h.market.decimals)} ${symbol}`
    : `Move ${plain(h.tm, h.market.decimals)} ${symbol} from my True Markets wallet to my connected wallet`;
}

/**
 * Lending exists for bStocks on Base only. A prompt that names another chain, or a stock that is not a bStock Aave lists,
 * is refused with a pointer to the bStocks the user holds on Base.
 */
async function chainGate(user: StoredUser, ctx: Ctx, markets: Market[], symbol: string | undefined, action?: LendAction): Promise<CmdResult | undefined> {
  const others = chainsInText(ctx.viaAgent ? ctx.prompt ?? "" : "").filter((c) => !chainMatches(c, "base"));
  const moves = action === "transfer" || action === "send";
  // ETH can be moved between the two wallets, but never lent: the market takes bStocks as collateral only.
  const unlisted = !!symbol && !findStock(markets, symbol) && !/^usdc?$/i.test(symbol) && !(moves && isEth(symbol));
  if (!others.length && unlisted && moves) {
    const can = action === "send" ? "ETH and USDC" : `ETH, USDC and the bStocks (${stocksOf(markets).map((m) => m.symbol.toUpperCase()).join(", ")})`;
    return ask(`I only move ${can} ${action === "send" ? "into" : "out of"} your True Markets wallet here, and ${symbol!.toUpperCase()} is none of them. For other assets, open the wallet menu and use ${action === "send" ? "Deposit" : "Withdraw"}. Nothing was done.`, { rejected: true });
  }
  if (!others.length && !unlisted) return undefined;
  const why = others.length
    ? `Lending and borrowing work only with bStocks on Base mainnet, not on ${others.map(chainLabel).join(", ")}.`
    : isEth(symbol)
      ? `ETH cannot be lent or borrowed against here: Aave V4's Coinbase Stocks market takes bStocks (${stocksOf(markets).map((m) => m.symbol.toUpperCase()).join(", ")}) as collateral, and USDC is the only asset borrowed. To move ETH between your wallets, say “Withdraw ETH from my True Markets wallet” or “Deposit ETH to my True Markets wallet”.`
      : `${symbol!.toUpperCase()} is not a bStock that Aave V4 lists on Base (${stocksOf(markets).map((m) => m.symbol.toUpperCase()).join(", ")}).`;
  return ask(`${why} Nothing was done. ${isEth(symbol) && !others.length ? "" : await switchHint(user, markets)}`.trim(), { rejected: true });
}

// ---------------------------------------------------------------- moving tokens out of the True Markets wallet

interface Move {
  withdrawalId: string;
  qty: string;
  fee?: string;
  /** What arrives after the fee. */
  received: number;
}

/** Creates the unsigned Gateway transfer of `qty` to the connected wallet. */
async function prepareMove(user: StoredUser, h: Holding, qty: string): Promise<Move> {
  if (!h.tmAssetId) refuse(`Your True Markets wallet holds no ${h.market.symbol} on Base.`);
  if (!h.sameToken) refuse(`Your True Markets ${h.market.symbol} is not the token Aave accepts (${h.market.token}), so it cannot be moved into Aave.`);
  const q = await prepareWithdrawal(user, h.tmAssetId!, qty).catch((e) => refuse(`The transfer out of your True Markets wallet could not be prepared: ${readableError(e)}`));
  // Before a transfer executes, the Gateway can report `received` as "0": nothing has arrived yet. Then use qty - fee.
  const received = Number(q.received) > 0 ? Number(q.received) : Number(qty) - (Number(q.fee) || 0);
  return { withdrawalId: q.withdrawalId, qty, fee: q.fee, received };
}

/**
 * For a repayment: makes sure `amount` of USDC is in the connected wallet. A shortfall is taken from the True Markets
 * wallet with a reviewed transfer, which the server signs after the user clicks Sign.
 */
async function planMove(user: StoredUser, h: Holding, amount: number): Promise<Move | undefined> {
  const short = amount - h.wallet;
  if (short <= 1e-9) return undefined;
  if (h.tm + h.wallet < amount - 1e-9) {
    refuse(`You hold ${fmt(h.wallet)} ${h.market.symbol} in your connected wallet and ${fmt(h.tm)} in your True Markets wallet on Base, but ${fmt(amount)} is needed.`);
  }
  const move = await prepareMove(user, h, plain(short, h.market.decimals, true));
  if (move.received + 1e-9 < short) {
    refuse(`The transfer fee leaves you ${qtyText(short - move.received)} ${h.market.symbol} short. Move more ${h.market.symbol} to your connected wallet first.`);
  }
  return move;
}

// ---------------------------------------------------------------- quote

interface PendingLend {
  userId: string;
  action: LendAction;
  symbol: string;
  amount: string;
  /** Repay or withdraw everything: Aave works out the exact figure when the transaction runs. */
  max?: boolean;
  move?: Move;
  /** The health factor under the floor that the user approved in the chat. */
  acceptedHealth?: number;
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

/** `lend <markets|positions|transfer|deposit|withdraw|borrow|repay> …` */
export async function lend(p: Parsed, ctx: Ctx): Promise<CmdResult> {
  const sub = p.positionals[0];
  if (!sub || (sub !== "markets" && sub !== "positions" && !ACTIONS.includes(sub as LendAction))) {
    return fail("Usage: lend <markets | positions | transfer SYMBOL AMOUNT|all | send SYMBOL AMOUNT|all | deposit SYMBOL AMOUNT|all | withdraw SYMBOL AMOUNT|all | borrow USDC AMOUNT | repay USDC AMOUNT|all>");
  }
  const { user, emit } = ctx;
  const { step, failAll } = stepper(emit);
  try {
    const markets = await loadMarkets();
    if (sub === "markets") return marketsText(user, markets);
    if (sub === "positions") return positionsText(user, markets);

    const action = sub as LendAction;
    const raw = p.positionals[1];
    if (!raw) return ask(`Which asset? ${action === "borrow" || action === "repay" ? "USDC" : stocksOf(markets).map((m) => m.symbol.toUpperCase()).join(", ")}.`);
    const rejected = await chainGate(user, ctx, markets, raw, action);
    if (rejected) return rejected;
    // Borrowing and repaying are in USDC. Collateral is always a bStock.
    const usdc = usdcOf(markets)!;
    // A transfer moves either.
    const isCash = action === "borrow" || action === "repay" || ((action === "transfer" || action === "send") && /^usdc?$/i.test(raw));
    const eth = (action === "transfer" || action === "send") && isEth(raw);
    if (action === "send" && !isCash && !eth) refuse(`Only ETH and USDC can be deposited into your True Markets wallet from the chat (you asked for ${raw.toUpperCase()}). It accepts stablecoins and native coins.`);
    if (isCash && !/^usdc?$/i.test(raw)) refuse(`Only USDC can be borrowed against bStocks on Aave V4 (you asked for ${raw.toUpperCase()}).`);
    if (!isCash && /^usdc?$/i.test(raw)) refuse(`USDC is borrowed, not deposited as collateral. Name a bStock: ${stocksOf(markets).map((m) => m.symbol.toUpperCase()).join(", ")}.`);
    const market = eth ? ETH_MARKET : isCash ? usdc : findStock(markets, raw)!;

    step("guard", "Checking your wallet link, policy and chain (Base only)", "running");
    const policy = await gate(user, ctx, market);
    step("guard", "Checking your wallet link, policy and chain (Base only)", "done", `${action} ${market.symbol} on Base · Aave V4`);

    if (action === "transfer") return await quoteTransfer(ctx, market, p.positionals[2], step);
    if (action === "send") return await quoteSend(ctx, market, p.positionals[2], step);

    step("aave", "Reading your Aave V4 position on Base", "running");
    const position = await loadPosition(evmWallet(user));
    step("aave", "Reading your Aave V4 position on Base", "done", `Collateral ${usd(position.collateralUsd)} · debt ${usd(position.debtUsd)} · health ${hf(position.healthFactor)}`);

    const rawAmount = p.positionals[2];
    const all = /^all$/i.test(rawAmount ?? "");
    let amount: string;
    if (all && action === "repay") amount = plain(position.borrows.find((b) => b.symbol === market.symbol)?.amount ?? 0, market.decimals, true);
    else if (all && action === "withdraw") amount = plain(position.supplies.find((s) => s.symbol === market.symbol)?.withdrawable ?? 0, market.decimals);
    else if (all && action === "deposit") {
      // Aave's supply takes an exact figure only, so "all" is the connected wallet's balance, to the last unit.
      amount = await walletBalanceText(market.token, evmWallet(user), market.decimals).catch(() => refuse("Your connected wallet's balance could not be read. Try again in a moment."));
      if (!(Number(amount) > 0)) return await nothingToDeposit(ctx, market);
    }
    else if (!rawAmount) return ask(`How much ${market.symbol.toUpperCase()} should I ${action === "deposit" ? "lend" : action}? Reply with the full order, for example “${action === "deposit" ? "Lend 1" : action === "borrow" ? "Borrow 50" : action === "repay" ? "Repay 50" : "Withdraw 1"} ${market.symbol.toUpperCase()}${action === "withdraw" ? " from Aave" : ""}”.`);
    else amount = amountArg(rawAmount, market.decimals);
    const n = Number(amount);

    // "Withdraw" can mean either wallet. With nothing on Aave but tokens in True Markets, ask instead of guessing.
    if (action === "withdraw" && !position.supplies.some((s) => s.symbol === market.symbol && s.withdrawable > 0)) {
      const [h] = await holdings(user, [market]);
      if (h.tm > 0) {
        const move = n > 0 ? plain(Math.min(n, h.tm), market.decimals) : "all";
        return await askApproval(ctx, `You have no ${market.symbol.toUpperCase()} on Aave, but your True Markets wallet holds ${qtyText(h.tm)}. Did you mean to move ${move} ${market.symbol.toUpperCase()} to your connected wallet?`, ["lend", "transfer", market.symbol.toUpperCase(), move]);
      }
    }
    if (!(n > 0)) refuse(`You have no ${market.symbol} ${action === "repay" ? "debt" : "collateral"} to ${action}.`);

    const rows: [string, string][] = [["Action", action === "deposit" ? "LEND (collateral)" : action.toUpperCase()], ["Asset", `${market.symbol} · Aave V4 Coinbase Stocks · Base`], ["Amount", `${amount} ${market.symbol}`]];
    let move: Move | undefined;
    let after: number | null | undefined;
    let acceptedHealth: number | undefined;

    if (action === "deposit") {
      // Step 2 spends the connected wallet only: moving tokens there is step 1, a separate order.
      const [h] = await holdings(user, [market]);
      const have = await walletBalance(market.token, evmWallet(user), market.decimals).catch(() => refuse("Your connected wallet's balance could not be read. Try again in a moment."));
      if (have + 1e-9 < n) return await shortForDeposit(ctx, h, have, amount);
      rows.push(["From", all ? "your connected wallet (its whole balance)" : "your connected wallet"]);
      if (all && h.tm > 0) rows.push(["Not included", `${qtyText(h.tm)} ${market.symbol} in your True Markets wallet`]);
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
      // The health factor is the collateral's value at the liquidation threshold divided by the debt.
      const simulated = await previewHealth("borrow", market, evmWallet(user), amount).catch((e: unknown) =>
        e instanceof UnsafeAction ? refuse(`Aave says borrowing ${amount} USDC would put you at risk of liquidation (${e.message}). Borrow less.`) : readableError(e));
      if (typeof simulated !== "number") {
        const why = typeof simulated === "string" ? ` (${simulated})` : "";
        return await askApproval(ctx, `I could not check whether borrowing ${amount} USDC is safe from liquidation${why}, so I have not quoted it. Should I check again?`, ["lend", "borrow", "USDC", amount]);
      }
      after = simulated;
      const floor = minHealthFactor();
      // The largest borrow that stays at the floor: the health factor falls in proportion to the debt.
      const safe = Math.max(0, Math.floor((((position.debtUsd + n) * after) / floor - position.debtUsd) * 100) / 100);
      if (after < HARD_MIN_HEALTH_FACTOR) {
        refuse(`Borrowing ${amount} USDC would leave your health factor at ${after.toFixed(2)}. Liquidation is at 1.00, and I never go below ${HARD_MIN_HEALTH_FACTOR.toFixed(2)}.${safe > 0 ? ` Up to about ${safe} USDC stays at the ${floor.toFixed(2)} safety floor.` : ""}`);
      }
      if (after < floor) {
        const approved = ctx.approved?.health;
        if (approved === undefined || after < approved - HEALTH_DRIFT) {
          return await askApproval(ctx, `⚠ Borrowing ${amount} USDC is risky. Your health factor would be ${after.toFixed(2)}, under the ${floor.toFixed(2)} safety floor: you would be liquidated if your collateral fell about ${pct(1 - 1 / after)}.${safe > 0 ? ` Up to about ${safe} USDC stays safe.` : ""} Do you still want to borrow ${amount} USDC?`, ["lend", "borrow", "USDC", amount], { health: after });
        }
        acceptedHealth = after;
      }
      rows.push(
        ["Health factor", `${hf(position.healthFactor)} → ${hf(after)} (floor ${floor.toFixed(2)})${acceptedHealth ? " ⚠ below the floor, approved by you" : ""}`],
        ["Liquidation if collateral falls", `about ${pct(1 - 1 / after)}`],
        ["Borrow APY", pct(market.borrowApy)],
        ["Received in", "your connected wallet"],
      );
    }

    if (action === "withdraw") {
      const s = position.supplies.find((x) => x.symbol === market.symbol);
      if (!s || s.withdrawable <= 0) refuse(`You have no ${market.symbol} collateral on Aave to withdraw.`);
      if (n > s!.withdrawable + 1e-9) refuse(`Only ${fmt(s!.withdrawable)} ${market.symbol} can be withdrawn now.`);
      if (position.debtUsd > 0) {
        after = await needHealth("withdraw", market, user, amount, minHealthFactor());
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
    rows.push(["Then", `Your connected wallet signs each Aave transaction (approve if needed, then ${action === "deposit" ? "supply" : action})`]);

    // With debt left, "withdraw all" means only what is free to withdraw, so it stays an exact amount.
    const max = all && (action === "repay" || (action === "withdraw" && position.debtUsd <= 0));
    return await emitQuote(ctx, { action, symbol: market.symbol, amount, max, move, acceptedHealth }, rows);
  } catch (e: any) {
    failAll(e.message);
    return fail(e instanceof Refusal || e instanceof AaveError ? `Not done: ${e.message}` : `Not done: ${readableError(e)}`);
  }
}

/** Holds the action until the user signs, and shows its quote card. One per request. */
async function emitQuote(ctx: Ctx, item: Pick<PendingLend, "action" | "symbol" | "amount" | "max" | "move" | "acceptedHealth">, rows: [string, string][]): Promise<CmdResult> {
  if (ctx.tradesLeft.n <= 0) refuse("Only one trade or loan action may be quoted per request.");
  ctx.tradesLeft.n--;
  const { action, symbol, amount } = item;
  const id = randomUUID();
  const pending: PendingLend = { ...item, userId: ctx.user.userId, prompt: ctx.prompt ?? `cli: lend ${action}`, expiresAt: Date.now() + TTL_MS };
  await putPendingItem("lending", id, ctx.user.userId, pending, pending.expiresAt);
  const quote: LendQuote = { quoteId: id, action, symbol, amount, rows, expiresAt: new Date(pending.expiresAt).toISOString() };
  ctx.emit({ type: "lend", quote });
  const what = action === "transfer" ? `move ${amount} ${symbol} from the True Markets wallet to the connected wallet (Base)`
    : action === "send" ? `deposit ${amount} ${symbol} from the connected wallet into the True Markets wallet (Base)`
    : `${action} ${amount} ${symbol} on Aave V4 (Base)`;
  return {
    ok: true,
    data: { awaitingUserSignature: true, ...quote },
    text: `Quote ready: ${what}. NOT executed yet: the user must click Sign in the chat (quote id ${id}, expires in 2 minutes). Tell the user to review it; do not run lend again.`,
  };
}

// ---------------------------------------------------------------- step 1: True Markets wallet -> connected wallet

async function quoteTransfer(ctx: Ctx, market: Market, rawAmount: string | undefined, step: ReturnType<typeof stepper>["step"]): Promise<CmdResult> {
  const symbol = market.symbol.toUpperCase();
  step("balance", "Reading both of your wallets on Base", "running");
  const [h] = await holdings(ctx.user, [market]);
  step("balance", "Reading both of your wallets on Base", "done", `True Markets ${qtyText(h.tm)} ${symbol} · connected ${qtyText(h.wallet)} ${symbol}`);
  if (h.tm <= 0) refuse(`Your True Markets wallet holds no ${symbol} on Base.${h.wallet > 0 ? ` Your connected wallet already holds ${qtyText(h.wallet)}.` : ""}`);
  if (!rawAmount) return ask(`How much ${symbol} should I move to your connected wallet? Your True Markets wallet holds ${qtyText(h.tm)}. Reply for example “Move ${plain(h.tm, market.decimals)} ${symbol} from my True Markets wallet to my connected wallet”.`);
  const amount = /^all$/i.test(rawAmount) ? plain(h.tm, market.decimals) : amountArg(rawAmount, market.decimals);
  const n = Number(amount);
  if (n > h.tm + 1e-9) {
    const most = plain(h.tm, market.decimals);
    return askApproval(ctx, `Your True Markets wallet holds ${qtyText(h.tm)} ${symbol}, less than ${amount}. Move ${most} ${symbol} instead?`, ["lend", "transfer", symbol, most]);
  }

  const move = await prepareMove(ctx.user, h, amount);
  const { received } = move;
  if (!(received > 0)) refuse(`The transfer fee (${move.fee ?? "unknown"}) is as large as the amount, so nothing would arrive. Move a larger amount.`);
  const lost = (n - received) / n;
  if (lost > FEE_ASK_SHARE && !ctx.approved?.fee) {
    return askApproval(ctx, `The transfer fee takes ${pct(lost)}: of ${amount} ${symbol}, only ${qtyText(received)} would arrive. Move it anyway?`, ["lend", "transfer", symbol, amount], { fee: true });
  }
  return emitQuote(ctx, { action: "transfer", symbol: market.symbol, amount, move }, [
    ["Step", market.collateral ? "1 of 3 · Move to your connected wallet" : "Move to your connected wallet"],
    ["Asset", `${market.symbol} · Base`],
    ["Amount", `${amount} ${market.symbol}`],
    ["Fee", move.fee && Number(move.fee) > 0 ? `${move.fee}` : "A small network fee may be taken from the amount"],
    ["You receive", `${move.fee && Number(move.fee) > 0 ? "" : "up to "}${qtyText(received)} ${market.symbol}`],
    ["From → to", "True Markets wallet → connected wallet"],
  ]);
}

// ---------------------------------------------------------------- connected wallet -> True Markets wallet

/** ETH or USDC from the connected wallet into the True Markets wallet. The connected wallet sends it after Sign. */
async function quoteSend(ctx: Ctx, market: Market, rawAmount: string | undefined, step: ReturnType<typeof stepper>["step"]): Promise<CmdResult> {
  const symbol = market.symbol.toUpperCase();
  const to = tmAddress(ctx.user);
  if (!to) refuse("This account has no EVM True Markets wallet to deposit into.");
  step("balance", "Reading your connected wallet on Base", "running");
  const have = Number(await walletBalanceText(market.token, evmWallet(ctx.user), market.decimals).catch(() => refuse("Your connected wallet's balance could not be read. Try again in a moment.")));
  step("balance", "Reading your connected wallet on Base", "done", `${qtyText(have)} ${symbol}`);
  if (!(have > 0)) refuse(`Your connected wallet holds no ${symbol} on Base.`);
  if (!rawAmount) return ask(`How much ${symbol} should I deposit into your True Markets wallet? Your connected wallet holds ${qtyText(have)}. Reply for example “Deposit ${plain(have, market.decimals)} ${symbol} from my connected wallet to my True Markets wallet”.`);
  const native = isNative(market);
  const all = /^all$/i.test(rawAmount);
  // The connected wallet pays the network fee in ETH, so "all" ETH keeps a little back.
  const amount = all ? plain(native ? have - ETH_RESERVE : have, market.decimals) : amountArg(rawAmount, market.decimals);
  const n = Number(amount);
  if (!(n > 0)) refuse(`Your connected wallet holds ${qtyText(have)} ETH, which is about what the network fee needs. Nothing to deposit.`);
  if (n > have + 1e-9) refuse(`Your connected wallet holds ${qtyText(have)} ${symbol}, less than ${amount}.`);
  if (native && !all && have - n < 0.00005) refuse(`That would leave no ETH for the network fee. Say “all” to deposit everything except about ${ETH_RESERVE} ETH.`);
  return emitQuote(ctx, { action: "send", symbol: market.symbol, amount }, [
    ["Action", "DEPOSIT (to your True Markets wallet)"],
    ["Asset", `${symbol} · Base`],
    ["Amount", `${amount} ${symbol}`],
    ["From", "your connected wallet"],
    ["To", `your True Markets wallet ${to}`],
    ["Network fee", native && all ? `Paid by your wallet; about ${ETH_RESERVE} ETH is kept for it` : "Paid by your wallet, shown there before you confirm"],
  ]);
}

// ---------------------------------------------------------------- step 2: not enough in the connected wallet

/** Never moves tokens by itself: offers the nearest thing it could do, and waits for the user's yes. */
async function shortForDeposit(ctx: Ctx, h: Holding, have: number, amount: string): Promise<CmdResult> {
  const symbol = h.market.symbol.toUpperCase();
  const holds = `Your connected wallet holds ${qtyText(have)} ${symbol}, but you asked to lend ${amount}.`;
  // Within 5%, the gap is most likely the transfer fee: lend what arrived.
  if (have > 0 && have >= Number(amount) * (1 - FEE_ASK_SHARE)) {
    const most = plain(have, h.market.decimals);
    return askApproval(ctx, `${holds} A loan can only use what the wallet holds. Lend ${most} ${symbol} instead? Or reply “no” and send the order again with an amount of ${symbol} up to ${most}.`, ["lend", "deposit", symbol, most]);
  }
  if (h.tm > 0) {
    const move = plain(Math.min(h.tm, Number(amount) - have), h.market.decimals, h.tm > Number(amount) - have);
    return askApproval(ctx, `${holds} Your True Markets wallet holds ${qtyText(h.tm)}. First move ${move} ${symbol} to your connected wallet (step 1)? After it arrives, ask me to lend it.`, ["lend", "transfer", symbol, move]);
  }
  if (have > 0) {
    const most = plain(have, h.market.decimals);
    return askApproval(ctx, `${holds} A loan can only use what the wallet holds. Lend ${most} ${symbol} instead? Or reply “no” and send the order again with an amount of ${symbol} up to ${most}.`, ["lend", "deposit", symbol, most]);
  }
  refuse(`You hold no ${symbol} in either wallet on Base.`);
  return fail("");
}

/** "Lend all" with an empty connected wallet: offers to move the tokens there first, if True Markets holds any. */
async function nothingToDeposit(ctx: Ctx, market: Market): Promise<CmdResult> {
  const symbol = market.symbol.toUpperCase();
  const [h] = await holdings(ctx.user, [market]);
  if (h.tm <= 0) refuse(`You hold no ${symbol} in either wallet on Base.`);
  return askApproval(ctx, `Your connected wallet holds no ${symbol}, but your True Markets wallet holds ${qtyText(h.tm)}. First move all of it to your connected wallet (step 1)? After it arrives, ask me to lend it.`, ["lend", "transfer", symbol, "all"]);
}

/** The health factor after the action, refused when it is under the floor or cannot be simulated. */
async function needHealth(action: "borrow" | "withdraw", market: Market, user: StoredUser, amount: string, floor: number): Promise<number | null> {
  const after = await previewHealth(action, market, evmWallet(user), amount).catch((e) => refuse(`Aave says this ${action} is not safe, or could not simulate it, so it was not quoted: ${readableError(e)}`));
  // A borrow always leaves debt, so "no debt" means the simulation told us nothing.
  if (action === "borrow" && after === null) refuse("Aave could not simulate the health factor after this borrow, so it was not quoted.");
  if (after !== null && after < floor) {
    refuse(`This ${action} would leave your health factor at ${after.toFixed(2)}, below ${floor.toFixed(2)} (liquidation is at 1.00). Use a smaller amount.`);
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
  return `${head} Which bStock, and how much, do you want to lend as collateral first? You hold ${lines.join("; ")}. Reply for example “${firstStep(held[0])}”, then ask to borrow again. Nothing was borrowed.`;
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
    const market = [...stocksOf(markets), usdcOf(markets)!, ETH_MARKET].find((m) => m.symbol === item.symbol);
    if (!market) throw new Error(`${item.symbol} is no longer listed on Aave.`);
    await gate(user, { user, emit, tradesLeft: { n: 0 } } as Ctx, market);
    if (item.action === "borrow" || item.action === "withdraw") {
      // Read again: prices or the position may have moved since the quote. A risk the user approved may not get worse.
      const floor = item.acceptedHealth ? Math.max(HARD_MIN_HEALTH_FACTOR, item.acceptedHealth - HEALTH_DRIFT) : minHealthFactor();
      await needHealth(item.action, market, user, item.amount, floor);
    }
    step("policy", "Checking your wallet link and trading policy again", "done");

    if (item.action === "transfer") return await settleTransfer(user, market, item, step, emit);
    if (item.action === "send") return await settleSend(user, market, item, quoteId, step, emit);

    // Only a repayment still moves tokens as part of the action.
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
      txs = await buildTxs(item.action, market, evmWallet(user), item.amount, item.max);
    } catch (e) {
      if (e instanceof InsufficientBalance) throw new Error(`Your connected wallet holds ${fmt(e.available, 8)} ${item.symbol}, but ${fmt(e.required, 8)} is needed.`);
      throw e;
    }
    const checked = checkTxs(txs, markets);
    step("build", "Preparing the Aave V4 transactions", "done", `${checked.length} transaction(s) for your wallet to sign`);
    const next = item.action === "deposit" ? "Next (step 3): ask me to borrow, for example “Borrow 50 USDC”." : undefined;
    emit({ type: "txs", quoteId, action: item.action, symbol: item.symbol, amount: item.amount, chain: evmChain("base")!, txs: checked, next });
    return { ok: true, text: `Waiting for your wallet to sign ${checked.length} transaction(s).` };
  } catch (e: any) {
    failAll(e.message);
    return fail(`Not completed: ${e.message}`);
  }
}

/** After Sign: hands the connected wallet one transfer into the user's own True Markets wallet. The destination comes from the database. */
async function settleSend(user: StoredUser, market: Market, item: PendingLend, quoteId: string, step: ReturnType<typeof stepper>["step"], emit: (e: AgentEvent) => void): Promise<CmdResult> {
  const to = tmAddress(user);
  if (!to) throw new Error("This account has no EVM True Markets wallet to deposit into.");
  const units = parseUnits(item.amount, market.decimals);
  step("build", "Preparing the deposit", "running");
  const have = await walletBalanceText(market.token, evmWallet(user), market.decimals).then(Number).catch(() => undefined);
  if (have !== undefined && have + 1e-9 < Number(item.amount)) throw new Error(`Your connected wallet holds ${fmt(have, 8)} ${item.symbol}, but ${item.amount} is needed.`);
  const label = `Send ${item.amount} ${item.symbol} to your True Markets wallet`;
  const tx: LendTx = isNative(market)
    ? { to, data: "0x", value: numberToHex(units), label }
    : { to: market.token, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, units] }), value: "0x0", label };
  step("build", "Preparing the deposit", "done", "1 transaction for your wallet to sign");
  emit({ type: "txs", quoteId, action: "send", symbol: item.symbol, amount: item.amount, chain: evmChain("base")!, txs: [tx], next: "Your True Markets balance updates shortly, usually within a few minutes." });
  return { ok: true, text: "Waiting for your wallet to sign 1 transaction." };
}

/** Step 1 after Sign: the server signs the Gateway transfer and waits for the tokens to arrive. */
async function settleTransfer(user: StoredUser, market: Market, item: PendingLend, step: ReturnType<typeof stepper>["step"], emit: (e: AgentEvent) => void): Promise<CmdResult> {
  const move = item.move!;
  const balance = () => walletBalance(market.token, evmWallet(user), market.decimals).catch(() => undefined);
  const before = await balance();
  const label = `Moving ${move.qty} ${item.symbol} from your True Markets wallet to your connected wallet`;
  step("move", label, "running");
  const r = await confirmWithdrawal(user, move.withdrawalId);
  step("move", label, "done", r.txHash ? `Tx: ${r.url ?? r.txHash}` : `Status: ${r.status}`);
  // The move out of the True Markets wallet is part of the lending history. A failed save must not hide the transfer.
  if (r.txHash) {
    await saveLoan(user.userId, { loanId: randomUUID(), at: new Date().toISOString(), action: "transfer", symbol: item.symbol, amount: move.qty, txs: [{ chain: "base", hash: r.txHash, url: r.url }] }).catch(() => {});
  }

  step("arrive", "Waiting for the tokens to arrive in your connected wallet", "running");
  // Any increase means it arrived: a network fee can come out of the amount on-chain even when the Gateway quotes none.
  let have: number | undefined;
  let arrived = false;
  for (let i = 0; i < 30 && !arrived; i++) {
    have = await balance();
    arrived = before !== undefined && have !== undefined && have > before + 1e-9;
    if (!arrived) await new Promise((r2) => setTimeout(r2, 2000));
  }
  step("arrive", "Waiting for the tokens to arrive in your connected wallet", arrived ? "done" : "error");
  const symbol = item.symbol.toUpperCase();
  const fee = arrived ? Number(move.qty) - (have! - before!) : 0;
  const feeNote = fee > 1e-9 ? ` A network fee of ${qtyText(fee)} ${symbol} was taken from the transfer.` : "";
  const text = !arrived
    ? `The transfer was sent, but I could not confirm that it arrived. Check your connected wallet in a minute before using it. Do not send the transfer again.`
    : !market.collateral
      ? `Done: your connected wallet now holds ${qtyText(have!)} ${symbol}.${feeNote}`
      : `Step 1 done: your connected wallet now holds ${qtyText(have!)} ${symbol}.${feeNote} Next (step 2): say “Lend ${plain(have!, market.decimals)} ${symbol}”.`;
  emit({ type: "reply", text });
  return { ok: true, text };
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
