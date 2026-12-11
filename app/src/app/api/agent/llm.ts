import { promises as fs } from "node:fs";
import path from "node:path";
import { SKILL_DIR, helpText } from "./agent-skills/scripts/cli";
import type { TradeIntent } from "./types";

export interface ChatMsg {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Output budget of one turn. A reasoning model spends it on its reasoning too, before it writes the answer. */
const MAX_TOKENS = 4096;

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
      max_tokens: MAX_TOKENS,
      messages,
    }),
  });
  if (!res.ok) throw new Error(`NEAR AI ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const choice = data.choices?.[0];
  const content: string = choice?.message?.content ?? "";
  if (!content.trim()) {
    throw new Error(choice?.finish_reason === "length" ? `NEAR AI used all ${MAX_TOKENS} output tokens before answering` : "NEAR AI returned an empty answer");
  }
  return content;
}

export type AgentTurn = { command: string } | { reply: string } | { ask: string; options: string[] };

/** Validate untrusted model output: a command line (length-capped), a question (with optional answers) or a reply. Non-JSON text is treated as the reply. */
export function parseTurn(content: string): AgentTurn {
  const m = content.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const j = JSON.parse(m[0]);
      if (typeof j.command === "string" && j.command.trim() && j.command.length <= 200) return { command: j.command.trim() };
      if (typeof j.ask === "string" && j.ask.trim()) return { ask: j.ask.trim().slice(0, 1500), options: parseOptions(j.options) };
      if (typeof j.reply === "string") return { reply: j.reply.slice(0, 1500) };
    } catch {
      /* fall through */
    }
  }
  return { reply: content.trim().slice(0, 1500) || "I couldn't process that request." };
}

/** Up to 6 short, distinct answers to a question. Each is shown in full on its button, so the user sees what a click sends. */
function parseOptions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const options = raw.filter((o): o is string => typeof o === "string").map((o) => o.trim()).filter((o) => o && o.length <= 200);
  return [...new Set(options)].slice(0, 6);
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
    return { action: "chat", reply: typeof raw?.reply === "string" ? raw.reply.slice(0, 600) : "I can buy or sell stocks and ETFs. Try “Buy $50 of SPY”." };
  }
  const side = raw.side === "sell" ? "sell" : raw.side === "buy" ? "buy" : undefined;
  const symbol = typeof raw.symbol === "string" && /^[A-Za-z0-9.\-]{1,12}$/.test(raw.symbol) ? raw.symbol.toUpperCase() : undefined;
  const amount = Number(raw.amount);
  const unit = raw.unit === "shares" ? "shares" : "usd";
  if (!side || !symbol || !Number.isFinite(amount) || amount <= 0) {
    return { action: "chat", reply: "I need a side (buy/sell), a ticker and a positive amount, e.g. “Buy $50 of SPY”." };
  }
  return { action: "trade", side, symbol, amount, unit };
}

/** Offline fallback when NEAR_AI_API_KEY is not configured. */
export function parseHeuristic(prompt: string): TradeIntent {
  const m = prompt.match(/\b(buy|sell)\b[^A-Za-z0-9$]*(?:([\d.,]+)\s*shares?\s+(?:of\s+)?|\$?\s*([\d.,]+)\s*(?:usd|dollars?|usdc)?\s*(?:worth\s+)?(?:of\s+)?)\$?([A-Za-z.]{1,6})\b/i);
  if (!m) return { action: "chat", reply: "I can buy or sell stocks and ETFs. Try “Buy $50 of SPY”." };
  const shares = /shares?/i.test(m[0]);
  return sanitize({
    action: "trade",
    side: m[1].toLowerCase(),
    amount: Number((m[2] ?? m[3]).replace(/,/g, "")),
    unit: shares ? "shares" : "usd",
    symbol: m[4],
  });
}
