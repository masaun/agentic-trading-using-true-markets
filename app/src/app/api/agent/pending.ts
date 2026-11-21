import { randomUUID } from "node:crypto";

/** A quote waiting for the wallet owner's decision (step 4: Sign). Held server-side; the browser only gets the id. */
export interface PendingQuote {
  id: string;
  userId: string;
  orderId: string;
  payloads: any[];
  symbol: string;
  side: "buy" | "sell";
  amount: string;
  assetClass: string;
  chain: string;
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
