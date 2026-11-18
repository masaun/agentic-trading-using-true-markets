import * as tm from "../truemarkets/client";
import { explorerUrl, findTxHashes } from "../truemarkets/explorer";
import { addOrder, type StoredUser } from "../truemarkets/store";
import { parseHeuristic, parseWithNearAI } from "./llm";
import type { AgentEvent, TradeIntent, TradeResult } from "./types";

type Emit = (e: AgentEvent) => void;

const ETF_HINT = new Set(["SPY", "QQQ", "VOO", "IWM", "GLD", "VTI", "DIA", "ARKK"]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The internal trading agent.
 * prompt -> NEAR AI (intent) -> guardrails -> Gateway asset lookup -> order/quote
 *        -> sign payloads -> execute -> poll status -> tx hash + explorer URL.
 * Every stage is streamed to the chat as a step.
 */
export async function runAgent(user: StoredUser, prompt: string, emit: Emit) {
  const step = (id: string, label: string, status: "running" | "done" | "error", detail?: string) =>
    emit({ type: "step", id, label, status, detail });

  // 1. Understand the request (confidential LLM)
  step("llm", "Understanding your request with NEAR AI (confidential inference)", "running");
  let intent: TradeIntent;
  try {
    if (process.env.NEAR_AI_API_KEY) {
      intent = await parseWithNearAI(prompt);
      step("llm", "Understanding your request with NEAR AI (confidential inference)", "done", process.env.NEAR_AI_MODEL ?? "zai-org/GLM-5.1-FP8");
    } else {
      intent = parseHeuristic(prompt);
      step("llm", "Understanding your request (local parser — NEAR_AI_API_KEY not set)", "done");
    }
  } catch (e: any) {
    step("llm", "Understanding your request with NEAR AI", "error", e.message);
    emit({ type: "reply", text: "I couldn't process that request. Please try again." });
    return;
  }

  if (intent.action !== "trade") {
    emit({ type: "reply", text: intent.reply ?? "I can buy or sell stocks and ETFs." });
    return;
  }
  const { side, symbol, amount, unit } = intent as Required<TradeIntent>;
  emit({ type: "symbol", symbol });

  try {
    // 2. Guardrails
    step("guard", "Checking risk limits", "running");
    const max = Number(process.env.MAX_ORDER_USD ?? 1000);
    if (unit === "usd" && amount > max) throw new Error(`Amount $${amount} exceeds the per-order limit of $${max}`);
    step("guard", "Checking risk limits", "done", `${side.toUpperCase()} ${unit === "usd" ? "$" + amount : amount + " shares"} of ${symbol}`);

    // 3. Resolve the asset on the Gateway
    step("asset", `Looking up ${symbol} in the True Markets catalog`, "running");
    const assets = await tm.listAssets();
    const asset = assets.find((a) => a.symbol.toUpperCase() === symbol);
    if (!asset) throw new Error(`${symbol} is not tradable on the Gateway. Examples: ${assets.slice(0, 6).map((a) => a.symbol).join(", ")}`);
    step("asset", `Looking up ${symbol} in the True Markets catalog`, "done", `${asset.symbol} · ${asset.chain} · ${asset.venue}`);

    // 4. Quote / create order
    step("order", "Requesting a quote and creating the order", "running");
    const placed = await tm.placeOrder(user, {
      asset_id: asset.id,
      qty: amount,
      qty_unit: unit === "usd" ? "quote" : "base",
      side,
    });
    if (!placed.order_id) {
      throw new Error(`No order created: ${JSON.stringify(placed.quote?.issues ?? "unknown issue")}`);
    }
    step("order", "Requesting a quote and creating the order", "done", `Order ${placed.order_id}`);

    // 5. Sign
    step("sign", "Signing the wallet transaction with your signer key", "running");
    const signatures = tm.signPayloads(user, placed.payloads ?? []);
    step("sign", "Signing the wallet transaction with your signer key", "done", `${signatures.length} payload(s) signed`);

    // 6. Execute
    step("exec", "Submitting the order for execution", "running");
    let exec = await tm.executeOrder(user, placed.order_id, signatures);
    step("exec", "Submitting the order for execution", "done", `Status: ${exec.status}`);

    // 7. Settlement
    let order: any = exec;
    if (!["complete", "canceled", "failed"].includes(exec.status)) {
      step("settle", "Waiting for on-chain settlement", "running");
      for (let i = 0; i < 20; i++) {
        await sleep(2000);
        order = await tm.getOrder(user, placed.order_id);
        if (["complete", "canceled", "failed"].includes(order.status)) break;
      }
      step("settle", "Waiting for on-chain settlement", order.status === "complete" ? "done" : "error", `Status: ${order.status}`);
    } else if (!user.mock) {
      order = { ...exec, ...(await tm.getOrder(user, placed.order_id).catch(() => ({}))) };
    }
    if (order.status === "failed" || order.status === "canceled") throw new Error(`Order ${order.status}`);

    // 8. Transaction hash
    step("tx", "Fetching transaction hash", "running");
    let hits = findTxHashes([exec, order], asset.chain);
    if (!hits.length && !user.mock) {
      const txs = await tm.getOrgTransactions().catch(() => null);
      const row = (txs?.data ?? []).find((r: any) => r.id === placed.order_id);
      hits = findTxHashes(row, asset.chain);
    }
    const txs = hits.map((h) => ({ chain: h.chain || asset.chain, hash: h.hash, url: explorerUrl(h.chain || asset.chain, h.hash) }));
    step("tx", "Fetching transaction hash", txs.length ? "done" : "error", txs.length ? undefined : "Gateway has not published a hash yet");

    const result: TradeResult = {
      orderId: placed.order_id,
      symbol,
      assetClass: ETF_HINT.has(symbol) ? "ETF" : "Stock",
      side,
      amount: unit === "usd" ? `$${amount.toFixed(2)}` : `${amount} shares`,
      status: order.status ?? "complete",
      executedQty: order.executed_qty != null ? String(order.executed_qty) : undefined,
      chain: asset.chain,
      venue: asset.venue,
      at: new Date().toISOString(),
      simulated: user.mock,
      txs,
    };
    await addOrder(user.userId, {
      orderId: result.orderId, at: result.at, prompt, symbol, side,
      amount: result.amount, status: result.status, txs,
    });
    emit({ type: "result", result });
  } catch (e: any) {
    emit({ type: "step", id: "fail", label: "Order could not be completed", status: "error", detail: e.message });
    emit({ type: "reply", text: `Order not completed: ${e.message}` });
  }
}
