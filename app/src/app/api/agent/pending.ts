import { randomUUID } from "node:crypto";
import type { OrderTerms } from "../policy/policy";

/** A quote waiting for the wallet owner's decision (step 4: Sign). Held server-side; the browser only gets the id. */
export interface PendingQuote extends OrderTerms {
  id: string;
  userId: string;
  orderId: string;
  payloads: any[];
  amount: string;
  assetClass: string;
  venue: string;
  prompt: string;
  expiresAt: number;
}

const TTL_MS = 120_000;
// globalThis so every route bundle shares one map in dev.
const g = globalThis as unknown as { __pendingQuotes?: Map<string, PendingQuote> };
const store = (g.__pendingQuotes ??= new Map());

export function savePending(q: Omit<PendingQuote, "id" | "expiresAt">): PendingQuote {
  const now = Date.now();
  for (const [k, v] of store) if (v.expiresAt < now) store.delete(k);
  const full = { ...q, id: randomUUID(), expiresAt: now + TTL_MS };
  store.set(full.id, full);
  return full;
}

/** Single use: a quote can be signed or cancelled exactly once, and only by the user it was issued to. */
export function takePending(id: string, userId: string): PendingQuote | "expired" | undefined {
  const q = store.get(id);
  if (!q || q.userId !== userId) return undefined;
  store.delete(id);
  return q.expiresAt < Date.now() ? "expired" : q;
}

/** An order the Agent cannot quote until the user chooses a chain. */
export interface ChainDraft {
  side: "buy" | "sell";
  symbol: string;
  amount: number;
  unit: "usd" | "shares";
  /** The request that started the order (stored with it once signed). */
  prompt: string;
  /** Chains the ticker is listed on, as offered to the user. */
  chains: string[];
  expiresAt: number;
}

const DRAFT_TTL_MS = 300_000;
const gd = globalThis as unknown as { __chainDrafts?: Map<string, ChainDraft> };
const drafts = (gd.__chainDrafts ??= new Map());

/** One per user: a newer order replaces the older question. */
export function saveDraft(userId: string, d: Omit<ChainDraft, "expiresAt">) {
  drafts.set(userId, { ...d, expiresAt: Date.now() + DRAFT_TTL_MS });
}

/** Single use: the user's next message either answers the question or abandons the order. */
export function takeDraft(userId: string): ChainDraft | undefined {
  const d = drafts.get(userId);
  drafts.delete(userId);
  return d && d.expiresAt >= Date.now() ? d : undefined;
}
