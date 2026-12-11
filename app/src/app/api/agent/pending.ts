import { randomUUID } from "node:crypto";
import type { OrderTerms } from "../policy/policy";
import { putPendingItem, takePendingItem } from "../truemarkets/store";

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

export async function savePending(q: Omit<PendingQuote, "id" | "expiresAt">): Promise<PendingQuote> {
  const full = { ...q, id: randomUUID(), expiresAt: Date.now() + TTL_MS };
  await putPendingItem("quote", full.id, full.userId, full, full.expiresAt);
  return full;
}

/** Single use: a quote can be signed or cancelled exactly once, and only by the user it was issued to. */
export async function takePending(id: string, userId: string): Promise<PendingQuote | "expired" | undefined> {
  const q = await takePendingItem<PendingQuote>("quote", id, userId);
  if (!q) return undefined;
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

/** One per user: a newer order replaces the older question. */
export async function saveDraft(userId: string, d: Omit<ChainDraft, "expiresAt">) {
  const expiresAt = Date.now() + DRAFT_TTL_MS;
  await putPendingItem("chain", userId, userId, { ...d, expiresAt }, expiresAt);
}

/** Single use: the user's next message either answers the question or abandons the order. */
export async function takeDraft(userId: string): Promise<ChainDraft | undefined> {
  const d = await takePendingItem<ChainDraft>("chain", userId, userId);
  return d && d.expiresAt >= Date.now() ? d : undefined;
}

/** A yes/no question from the Agent, and the command that "yes" runs. */
export interface Approval {
  command: string[];
  /** The request that led to the question. */
  prompt: string;
  /** The risk the user is asked to accept: a borrow's health factor, or a high transfer fee. */
  accepts?: { health?: number; fee?: boolean };
  expiresAt: number;
}

/** One per user: a newer question replaces the older one. */
export async function saveApproval(userId: string, a: Omit<Approval, "expiresAt">) {
  const expiresAt = Date.now() + DRAFT_TTL_MS;
  await putPendingItem("approval", userId, userId, { ...a, expiresAt }, expiresAt);
}

/** Single use: the user's next message either answers the question or abandons it. */
export async function takeApproval(userId: string): Promise<Approval | undefined> {
  const a = await takePendingItem<Approval>("approval", userId, userId);
  return a && a.expiresAt >= Date.now() ? a : undefined;
}

/** An open question the model asked, kept so that the user's next message is read as its answer. */
export interface Question {
  prompt: string;
  question: string;
  expiresAt: number;
}

export async function saveQuestion(userId: string, q: Omit<Question, "expiresAt">) {
  const expiresAt = Date.now() + DRAFT_TTL_MS;
  await putPendingItem("question", userId, userId, { ...q, expiresAt }, expiresAt);
}

export async function takeQuestion(userId: string): Promise<Question | undefined> {
  const q = await takePendingItem<Question>("question", userId, userId);
  return q && q.expiresAt >= Date.now() ? q : undefined;
}
