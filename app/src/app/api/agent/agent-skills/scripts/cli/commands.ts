import { promises as fs } from "node:fs";
import path from "node:path";
import { chainLabel, chainOption, chainsInText, resolveChain } from "@/app/api/truemarkets/chains";
import * as tm from "@/app/api/truemarkets/client";
import { chainMatches, explorerUrl, findTxHashes } from "@/app/api/truemarkets/explorer";
import { marketData } from "@/app/api/truemarkets/market";
import { addOrder, type StoredUser } from "@/app/api/truemarkets/store";
import type { AgentEvent, TradeQuote, TradeResult } from "../../../types";
import { saveDraft, savePending, takePending } from "../../../pending";
import { numFlag, parseArgv, type Parsed } from "./parse";

/** Everything a command may touch. Built per request; commands never see signer keys except through `tm`. */
export interface Ctx {
  user: StoredUser;
  emit: (e: AgentEvent) => void;
  /** The natural-language prompt that triggered this run (stored with the order). */
  prompt?: string;
  /** Remaining real (non dry-run) trades this run may execute. */
  tradesLeft: { n: number };
  /** True when the internal LLM agent is the caller. It may never sign (see Command.humanOnly) or pick a chain. */
  viaAgent?: boolean;
  /** The user's answer when the Agent asked which chain to use. */
  chosenChain?: string;
}

export interface CmdResult {
  ok: boolean;
  /** Machine-readable payload (what `--json` prints and what the LLM reads). */
  data?: unknown;
  /** Human-readable summary. */
  text: string;
}

export interface Command {
  name: string;
  summary: string;
  usage: string;
  examples: string[];
  /** Does this command move money / change state? */
  mutating?: boolean;
  /** Step 4 (Sign) belongs to the wallet owner: refused when called by the LLM agent. */
  humanOnly?: boolean;
  bool?: string[];
  run(p: Parsed, ctx: Ctx): Promise<CmdResult>;
}

export const SKILL_DIR = path.join(process.cwd(), "src/app/api/agent/agent-skills");
const ETF_HINT = new Set(["SPY", "QQQ", "VOO", "IWM", "GLD", "VTI", "DIA", "ARKK"]);
const TERMINAL = ["complete", "canceled", "failed"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SYMBOL = /^[A-Za-z0-9.\-]{1,12}$/;
const CHAIN = /^(?:\d{1,10}|[A-Za-z][A-Za-z0-9 _\-]{1,30})$/;

function symbolArg(s: string | undefined): string {
  if (!s || !SYMBOL.test(s)) throw new Error("A ticker symbol is required (letters/digits, e.g. AAPL)");
  return s.toUpperCase();
}

const fail = (text: string): CmdResult => ({ ok: false, text });

// ---------------------------------------------------------------- trade
async function trade(p: Parsed, ctx: Ctx): Promise<CmdResult> {
  const { user, emit } = ctx;
  const step = (id: string, label: string, status: "running" | "done" | "error", detail?: string) =>
    emit({ type: "step", id, label, status, detail });

  const side = p.positionals[0];
  if (side !== "buy" && side !== "sell") return fail("Usage: trade <buy|sell> SYMBOL (--usd N | --shares N) [--chain NAME|ID] [--dry-run]");
  const symbol = symbolArg(p.positionals[1]);
  const usd = numFlag(p, "usd");
  const shares = numFlag(p, "shares");
  if ((usd === undefined) === (shares === undefined)) return fail("Give exactly one of --usd or --shares");
  const unit = usd !== undefined ? "usd" : "shares";
  const amount = (usd ?? shares)!;
  const chainFlag = p.flags.chain;
  if (chainFlag !== undefined && (typeof chainFlag !== "string" || !CHAIN.test(chainFlag))) return fail("--chain needs a chain name or chain ID, e.g. --chain base or --chain 84532");
  // In the chat the chain must come from the user (prompt or answer), so a --chain the LLM picked is ignored.
  const userChain = (listed: string[]) => {
    const named = chainsInText(ctx.prompt ?? "", listed);
    return ctx.chosenChain ?? (named.length === 1 ? named[0] : undefined);
  };
  let chain = ctx.viaAgent ? userChain([]) : typeof chainFlag === "string" ? resolveChain(chainFlag) : undefined;
  const dry = p.flags["dry-run"] === true;
  emit({ type: "symbol", symbol });

  try {
    // Step 1 - Read: the request has been parsed into a structured order.
    step("read", "Reading your order", "done", `${side.toUpperCase()} ${unit === "usd" ? "$" + amount : amount + " shares"} of ${symbol}${chain ? " on " + chain : ""}`);
    // Step 2 - Check: risk limits + catalog lookup (enforced here, so no caller — LLM, CLI or HTTP — can bypass them)
    step("guard", "Checking order and risk limits", "running");
    const max = Number(process.env.MAX_ORDER_USD ?? 1000);
    if (unit === "usd" && amount > max) throw new Error(`Amount $${amount} exceeds the per-order limit of $${max}`);
    if (!dry && ctx.tradesLeft.n <= 0) throw new Error("Only one trade may be executed per request");
    step("guard", "Checking order and risk limits", "done", `${side.toUpperCase()} ${unit === "usd" ? "$" + amount : amount + " shares"} of ${symbol}`);

    step("asset", `Looking up ${symbol} in the True Markets catalog`, "running");
    const assets = await tm.listAssets();
    const listings = assets.filter((a) => a.symbol.toUpperCase() === symbol);
    if (!listings.length) throw new Error(`${symbol} is not tradable on the Gateway. Examples: ${assets.slice(0, 6).map((a) => a.symbol).join(", ")}`);
    // Some catalog entries carry no chain.
    const listedChains = [...new Set(listings.map((a) => a.chain).filter(Boolean))];
    // Read the prompt again: the catalog may use chain names the app does not know in advance.
    if (ctx.viaAgent) chain = userChain(listedChains);
    // Requested chain -> exact listing on that chain. No chain -> ask in the chat; first listing elsewhere.
    const asset = chain ? listings.find((a) => a.chain && chainMatches(a.chain, chain!)) : listings[0];

    if (ctx.viaAgent && !dry && listedChains.length && (!chain || !asset)) {
      const what = `${side} ${unit === "usd" ? "$" + amount : amount + " shares"} of ${symbol}`;
      step("asset", `Looking up ${symbol} in the True Markets catalog`, "done", `Listed on: ${listedChains.join(", ")}`);
      step("chain", "Asking you which chain to use", "done", chain ? `${symbol} is not listed on ${chainLabel(chain)}` : "No single chain named in your request");
      saveDraft(user.userId, { side, symbol, amount, unit, prompt: ctx.prompt ?? "", chains: listedChains });
      emit({ type: "chains", options: listedChains.map(chainOption) });
      const missing = chain ? `${symbol} is not available on ${chainLabel(chain)}. ` : "";
      return {
        ok: true,
        data: { awaitingChain: true, symbol, side, chains: listedChains },
        text: `${missing}Which chain should I use to ${what}? Pick one below, or reply with a chain name or chain ID. Nothing has been ordered yet.`,
      };
    }
    if (!asset) {
      throw new Error(`${symbol} is not available on "${chain}". Available chains for ${symbol}: ${listings.map((a) => a.chain).join(", ")}`);
    }
    const others = listings.filter((a) => a !== asset).map((a) => a.chain);
    step("asset", `Looking up ${symbol} in the True Markets catalog`, "done", `${asset.symbol} · ${asset.chain} · ${asset.venue}${!chain && others.length ? ` (also on: ${others.join(", ")})` : ""}`);

    if (dry) {
      return { ok: true, text: `Dry run OK: ${side} ${amount} ${unit} of ${symbol} is tradable on ${asset.chain} (${asset.venue}). Nothing was ordered.`, data: { dryRun: true, asset } };
    }
    ctx.tradesLeft.n--;

    // Step 3 - Quote: ask the Gateway for a quote, then stop. The user decides in the chat UI.
    step("order", "Requesting a quote from the Gateway", "running");
    const placed = await tm.placeOrder(user, { asset_id: asset.id, qty: amount, qty_unit: unit === "usd" ? "quote" : "base", side });
    if (!placed.order_id) throw new Error(`No quote created: ${JSON.stringify(placed.quote?.issues ?? "unknown issue")}`);
    step("order", "Requesting a quote from the Gateway", "done", `Quote for order ${placed.order_id}`);

    const pending = savePending({
      userId: user.userId, orderId: placed.order_id, payloads: placed.payloads ?? [], symbol, side,
      amount: unit === "usd" ? `$${amount.toFixed(2)}` : `${amount} shares`,
      assetClass: ETF_HINT.has(symbol) ? "ETF" : "Stock", chain: asset.chain, venue: asset.venue,
      prompt: ctx.prompt ?? `cli: trade ${side} ${symbol}`,
    });
    const quote: TradeQuote = {
      quoteId: pending.id, symbol, assetClass: pending.assetClass, side: pending.side, amount: pending.amount,
      chain: asset.chain, venue: asset.venue, expiresAt: new Date(pending.expiresAt).toISOString(), simulated: user.mock,
    };
    emit({ type: "quote", quote });
    return {
      ok: true,
      data: { awaitingUserSignature: true, ...quote },
      text: `Quote ready: ${side} ${pending.amount} of ${symbol} on ${asset.chain}. NOT executed yet: the user must click Sign in the chat (quote id ${pending.id}, expires in 2 minutes). Tell the user to review the quote; do not run trade again.`,
    };
  } catch (e: any) {
    step("fail", "Order could not be completed", "error", e.message);
    return fail(`Order not completed: ${e.message}`);
  }
}

// ---------------------------------------------------------------- settle (steps 4-5)
/** Step 4 (Sign) decision + Step 5 (Settle). Called by the chat UI's Sign / Cancel buttons and by `confirm`; never by the LLM. */
export async function settleQuote(user: StoredUser, quoteId: string, decision: "sign" | "cancel", emit: (e: AgentEvent) => void): Promise<CmdResult> {
  const step = (id: string, label: string, status: "running" | "done" | "error", detail?: string) =>
    emit({ type: "step", id, label, status, detail });
  const q = takePending(quoteId, user.userId);
  if (!q) return fail("No pending quote with that id (already signed, cancelled, or not yours).");
  if (q === "expired") return fail("The quote expired. Please place the order again.");
  if (decision === "cancel") {
    step("sign", "Order cancelled by you. Nothing was executed", "done");
    return { ok: true, text: `Cancelled ${q.side} ${q.amount} of ${q.symbol}. Nothing was executed.` };
  }
  try {
    step("sign", "Signing the wallet transaction with your signer key", "running");
    const signatures = tm.signPayloads(user, q.payloads);
    step("sign", "Signing the wallet transaction with your signer key", "done", `${signatures.length} payload(s) signed`);

    step("exec", "Submitting the order for execution", "running");
    const exec = await tm.executeOrder(user, q.orderId, signatures);
    step("exec", "Submitting the order for execution", "done", `Status: ${exec.status}`);

    let order: any = exec;
    if (!TERMINAL.includes(exec.status)) {
      step("settle", "Waiting for on-chain settlement", "running");
      for (let i = 0; i < 20; i++) {
        await sleep(2000);
        order = await tm.getOrder(user, q.orderId);
        if (TERMINAL.includes(order.status)) break;
      }
      step("settle", "Waiting for on-chain settlement", order.status === "complete" ? "done" : "error", `Status: ${order.status}`);
    } else if (!user.mock) {
      order = { ...exec, ...(await tm.getOrder(user, q.orderId).catch(() => ({}))) };
    }
    if (order.status === "failed" || order.status === "canceled") throw new Error(`Order ${order.status}`);

    step("tx", "Fetching transaction hash", "running");
    let hits = findTxHashes([exec, order], q.chain);
    if (!hits.length && !user.mock) {
      const rows = await tm.getOrgTransactions().catch(() => null);
      const row = (rows?.data ?? []).find((r: any) => r.id === q.orderId);
      hits = findTxHashes(row, q.chain);
    }
    const txs = hits.map((h) => ({ chain: h.chain || q.chain, hash: h.hash, url: explorerUrl(h.chain || q.chain, h.hash) }));
    step("tx", "Fetching transaction hash", txs.length ? "done" : "error", txs.length ? undefined : "Gateway has not published a hash yet");

    const result: TradeResult = {
      orderId: q.orderId, symbol: q.symbol, assetClass: q.assetClass, side: q.side, amount: q.amount,
      status: order.status ?? "complete",
      executedQty: order.executed_qty != null ? String(order.executed_qty) : undefined,
      chain: q.chain, venue: q.venue, at: new Date().toISOString(), simulated: user.mock, txs,
    };
    await addOrder(user.userId, { orderId: result.orderId, at: result.at, prompt: q.prompt, symbol: q.symbol, side: q.side, amount: result.amount, status: result.status, txs });
    emit({ type: "result", result });
    return {
      ok: true,
      data: result,
      text: `Order ${result.orderId} ${result.status}: ${q.side} ${result.amount} of ${q.symbol}${result.simulated ? " (simulated)" : ""}. ${txs.length ? "Tx: " + txs.map((t) => t.url).join(", ") : "Tx hash not published yet."}`,
    };
  } catch (e: any) {
    step("fail", "Order could not be completed", "error", e.message);
    return fail(`Order not completed: ${e.message}`);
  }
}

const confirm: Command["run"] = async (p, ctx) => {
  const id = p.positionals[0];
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return fail("Usage: confirm <quote-id> [--cancel]");
  return settleQuote(ctx.user, id, p.flags.cancel === true ? "cancel" : "sign", ctx.emit);
};

// ---------------------------------------------------------------- read commands
const account: Command["run"] = async (_p, { user }) => ({
  ok: true,
  data: { username: user.username, userId: user.userId, wallets: user.wallets, simulated: user.mock, createdAt: user.createdAt },
  text: `${user.username}${user.mock ? " (simulation mode)" : ""} — ${user.wallets.map((w) => `${w.chain_family}: ${w.address}`).join(" · ")}`,
});

const balances: Command["run"] = async (_p, { user }) => {
  const b: any = await tm.getBalances(user);
  const rows: any[] = b?.data ?? [];
  return { ok: true, data: b, text: rows.length ? rows.map((r) => `${r.symbol ?? r.asset ?? "?"} ${r.available ?? r.balance ?? ""} (${r.chain ?? "?"})`).join("; ") : "No balances." };
};

const assets: Command["run"] = async (p) => {
  const chainQ = typeof p.flags.chain === "string" ? p.flags.chain : undefined;
  const q = typeof p.flags.search === "string" ? p.flags.search.toUpperCase() : p.positionals[0]?.toUpperCase();
  const limit = numFlag(p, "limit") ?? 25;
  const all = (await tm.listAssets()).filter((a) => !chainQ || chainMatches(a.chain, chainQ));
  const hit = (q ? all.filter((a) => a.symbol.toUpperCase().includes(q)) : all).slice(0, limit);
  return { ok: true, data: hit, text: hit.length ? hit.map((a) => `${a.symbol} (${a.chain}, ${a.venue})`).join("; ") : `No assets match "${q}".` };
};

const price: Command["run"] = async (p) => {
  const symbol = symbolArg(p.positionals[0]);
  const days = Math.min(numFlag(p, "days") ?? 30, 180);
  const md = await marketData(symbol);
  if (!md) return fail(`No market data series for ${symbol}. It may still be tradable — try "assets ${symbol}".`);
  const rows = md.data.slice(-Math.ceil(days) - 1);
  const first = rows[0].value;
  const last = rows[rows.length - 1].value;
  const values = rows.map((r) => r.value);
  const stats = {
    symbol, source: md.source, days: rows.length - 1, last, first,
    changePct: Number((((last - first) / first) * 100).toFixed(2)),
    high: Math.max(...values), low: Math.min(...values),
    asOf: new Date(rows[rows.length - 1].time * 1000).toISOString().slice(0, 10),
  };
  return { ok: true, data: stats, text: `${symbol} last close $${last} (${stats.asOf}), ${stats.changePct >= 0 ? "+" : ""}${stats.changePct}% over ${stats.days}d, range $${stats.low}–$${stats.high} [${md.source}]` };
};

const orders: Command["run"] = async (p, { user }) => {
  const limit = numFlag(p, "limit") ?? 10;
  const rows = (user.orders ?? []).slice(0, limit);
  return { ok: true, data: rows, text: rows.length ? rows.map((o) => `${o.at.slice(0, 16)} ${o.side} ${o.amount} ${o.symbol} → ${o.status} (${o.orderId})`).join("\n") : "No orders yet." };
};

const order: Command["run"] = async (p, { user }) => {
  const id = p.positionals[0];
  if (!id || !/^[A-Za-z0-9-]{6,64}$/.test(id)) return fail("Usage: order <order-id>");
  const o: any = await tm.getOrder(user, id);
  return { ok: true, data: o, text: `Order ${id}: ${o.status ?? "unknown"}${o.executed_qty != null ? `, executed ${o.executed_qty}` : ""}` };
};

/** Progressive disclosure: list / read extra files shipped with the skill (path-confined). */
const skill: Command["run"] = async (p) => {
  const rel = p.positionals[0];
  if (!rel) {
    const files = ["SKILL.md", ...(await fs.readdir(path.join(SKILL_DIR, "references")).catch(() => [] as string[])).map((f) => `references/${f}`)];
    return { ok: true, data: files, text: files.join("\n") };
  }
  const full = path.resolve(SKILL_DIR, rel);
  if (!full.startsWith(SKILL_DIR + path.sep) || !/\.md$/.test(full)) return fail("Only .md files inside agent-skills/ can be read");
  try {
    const text = await fs.readFile(full, "utf8");
    return { ok: true, data: { path: rel, content: text }, text };
  } catch {
    return fail(`No such file: ${rel}`);
  }
};

export const COMMANDS: Command[] = [
  {
    name: "trade", mutating: true, bool: ["dry-run"],
    summary: "Read, check and QUOTE a market order for a stock/ETF. With no chain, the chat asks the user (other callers: first listing). Does not execute: the wallet owner signs the quote (chat Sign button, or `confirm`).",
    usage: "trade <buy|sell> SYMBOL (--usd N | --shares N) [--chain NAME|ID] [--dry-run]",
    examples: ["trade buy AAPL --usd 50", "trade buy AAPL --usd 50 --chain base-sepolia", "trade buy AAPL --usd 50 --chain 84532", "trade sell SPY --shares 2", "trade buy NVDA --usd 25 --dry-run"],
    run: trade,
  },
  {
    name: "confirm", mutating: true, humanOnly: true, bool: ["cancel"],
    summary: "Sign (or --cancel) a pending quote, then settle it. Wallet owner only; the LLM agent cannot run this.",
    usage: "confirm <quote-id> [--cancel]", examples: ["confirm 0b1c…-…", "confirm 0b1c…-… --cancel"],
    run: confirm,
  },
  { name: "account", summary: "Show the connected account and its Solana/EVM wallet addresses.", usage: "account", examples: ["account"], run: account },
  { name: "balances", summary: "Show wallet balances available for trading.", usage: "balances", examples: ["balances"], run: balances },
  { name: "assets", summary: "List tradable assets on the Gateway, optionally filtered by ticker substring.", usage: "assets [QUERY] [--chain NAME] [--limit N]", examples: ["assets", "assets AA --limit 5", "assets AAPL --chain base"], run: assets },
  { name: "price", summary: "Daily-close price statistics from the True Markets Market Data API.", usage: "price SYMBOL [--days N]", examples: ["price AAPL", "price TSLA --days 90"], run: price },
  { name: "orders", summary: "Recent orders placed from this app (newest first).", usage: "orders [--limit N]", examples: ["orders --limit 5"], run: orders },
  { name: "order", summary: "Live status of one order from the Gateway.", usage: "order <order-id>", examples: ["order 7f3c0a52-…"], run: order },
  { name: "skill", summary: "List or read extra skill documents (progressive disclosure).", usage: "skill [references/<file>.md]", examples: ["skill", "skill references/trading-workflows.md"], run: skill },
];

export function helpText(name?: string): string {
  const c = name ? COMMANDS.find((x) => x.name === name) : undefined;
  if (c) return `${c.usage}\n  ${c.summary}${c.mutating ? "\n  ⚠ changes state / moves funds" : ""}\n  e.g. ${c.examples.join("  |  ")}`;
  return COMMANDS.map((x) => `  ${x.usage.padEnd(58)} ${x.summary}${x.mutating ? " [MUTATING]" : ""}`).join("\n");
}
