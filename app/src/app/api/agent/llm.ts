import { promises as fs } from "node:fs";
import path from "node:path";
import { SKILL_DIR, helpText } from "./agent-skills/scripts/cli";
import type { TradeIntent } from "./types";

export interface ChatMsg {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Confidential inference through NEAR AI Cloud (TEE-backed, OpenAI-compatible). Returns the raw text. */
export async function nearChat(messages: ChatMsg[]): Promise<string> {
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
      max_tokens: 600,
      messages,
    }),
  });
  if (!res.ok) throw new Error(`NEAR AI ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? "";
}

export type AgentTurn = { command: string } | { reply: string };

/** Validate untrusted model output: a command line (length-capped) or a reply. Non-JSON text is treated as the reply. */
export function parseTurn(content: string): AgentTurn {
  const m = content.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const j = JSON.parse(m[0]);
      if (typeof j.command === "string" && j.command.trim() && j.command.length <= 200) return { command: j.command.trim() };
      if (typeof j.reply === "string") return { reply: j.reply.slice(0, 1500) };
    } catch {
      /* fall through */
    }
  }
  return { reply: content.trim().slice(0, 1500) || "I couldn't process that request." };
}

/** Load the skill the agent follows: SKILL.md body (frontmatter stripped) + live command help from the CLI registry. */
export async function loadSkillPrompt(): Promise<string> {
  const raw = await fs.readFile(path.join(SKILL_DIR, "SKILL.md"), "utf8").catch(() => "");
  const body = raw.replace(/^---[\s\S]*?---\s*/, "");
  return `You are the trading agent of an app built on True Markets. Follow this skill exactly.\n\n${body}\n\n## Live command list (from scripts/cli)\n${helpText()}`;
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
  const chain = typeof raw.chain === "string" && /^[A-Za-z][A-Za-z0-9 _\-]{1,30}$/.test(raw.chain) ? raw.chain.trim().toLowerCase().replace(/[\s_]+/g, "-") : undefined;
  return { action: "trade", side, symbol, amount, unit, chain };
}

/** Offline fallback when NEAR_AI_API_KEY is not configured. */
export function parseHeuristic(prompt: string): TradeIntent {
  const m = prompt.match(/\b(buy|sell)\b[^A-Za-z0-9$]*(?:([\d.,]+)\s*shares?\s+(?:of\s+)?|\$?\s*([\d.,]+)\s*(?:usd|dollars?|usdc)?\s*(?:worth\s+)?(?:of\s+)?)\$?([A-Za-z.]{1,6})\b/i);
  if (!m) return { action: "chat", reply: "I can buy or sell stocks and ETFs. Try “Buy $50 of AAPL”." };
  const shares = /shares?/i.test(m[0]);
  return sanitize({
    action: "trade",
    side: m[1].toLowerCase(),
    amount: Number((m[2] ?? m[3]).replace(/,/g, "")),
    unit: shares ? "shares" : "usd",
    symbol: m[4],
    chain: parseChain(prompt),
  });
}

/** "... on Base Sepolia" / "on solana devnet" / "on chain polygon" -> canonical chain id (undefined if none named). */
export function parseChain(prompt: string): string | undefined {
  const m = prompt.match(/\b(?:on|via|using|in)\s+(?:the\s+)?(?:chain\s+)?(solana|ethereum|eth|base|arbitrum|optimism|polygon)(?:[\s_-]+(sepolia|devnet|amoy|testnet))?\b/i);
  if (!m) return undefined;
  const name = m[1].toLowerCase() === "eth" ? "ethereum" : m[1].toLowerCase();
  return m[2] ? `${name}-${m[2].toLowerCase()}` : name;
}
