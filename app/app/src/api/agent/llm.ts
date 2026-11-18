import type { TradeIntent } from "./types";

const SYSTEM = `You are the intent parser of a trading agent. Convert the user's message into JSON ONLY (no prose, no markdown):
{"action":"trade"|"chat","side":"buy"|"sell","symbol":"TICKER","amount":number,"unit":"usd"|"shares","reply":"short text for chat"}
Rules: action is "trade" only if the user clearly asks to buy or sell a stock/ETF/asset. "$100 of AAPL" => unit usd. "3 shares of TSLA" => unit shares. Symbols are uppercase tickers. For anything else use action "chat" and put a brief helpful answer in reply. Never invent amounts.`;

/** Confidential inference through NEAR AI Cloud (TEE-backed, OpenAI-compatible). */
export async function parseWithNearAI(prompt: string): Promise<TradeIntent> {
  const base = process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1";
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.NEAR_AI_API_KEY}`,
    },
    body: JSON.stringify({
      model: process.env.NEAR_AI_MODEL ?? "zai-org/GLM-5.1-FP8",
      temperature: 0,
      max_tokens: 400,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: prompt },
      ],
    }),
  });
  if (!res.ok) throw new Error(`NEAR AI ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const content: string = data.choices?.[0]?.message?.content ?? "";
  const match = content.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("NEAR AI returned no JSON");
  return sanitize(JSON.parse(match[0]));
}

/** Validate untrusted model output: never pass it on unchecked. */
export function sanitize(raw: any): TradeIntent {
  if (raw?.action !== "trade") {
    return { action: "chat", reply: typeof raw?.reply === "string" ? raw.reply.slice(0, 600) : "I can buy or sell stocks and ETFs. Try “Buy $50 of AAPL”." };
  }
  const side = raw.side === "sell" ? "sell" : raw.side === "buy" ? "buy" : undefined;
  const symbol = typeof raw.symbol === "string" && /^[A-Za-z0-9.\-]{1,12}$/.test(raw.symbol) ? raw.symbol.toUpperCase() : undefined;
  const amount = Number(raw.amount);
  const unit = raw.unit === "shares" ? "shares" : "usd";
  if (!side || !symbol || !Number.isFinite(amount) || amount <= 0) {
    return { action: "chat", reply: "I need a side (buy/sell), a ticker and a positive amount, e.g. “Buy $50 of AAPL”." };
  }
  return { action: "trade", side, symbol, amount, unit };
}

/** Offline fallback when NEAR_AI_API_KEY is not configured. */
export function parseHeuristic(prompt: string): TradeIntent {
  const m = prompt.match(/\b(buy|sell)\b[^A-Za-z0-9$]*(?:\$?\s*([\d.,]+)\s*(?:usd|dollars?|usdc)?\s*(?:worth\s+)?(?:of\s+)?|([\d.,]+)\s*shares?\s+(?:of\s+)?)\$?([A-Za-z.]{1,6})\b/i);
  if (!m) return { action: "chat", reply: "I can buy or sell stocks and ETFs. Try “Buy $50 of AAPL”." };
  const shares = /shares?/i.test(m[0]);
  return sanitize({
    action: "trade",
    side: m[1].toLowerCase(),
    amount: Number((m[2] ?? m[3]).replace(/,/g, "")),
    unit: shares ? "shares" : "usd",
    symbol: m[4],
  });
}
