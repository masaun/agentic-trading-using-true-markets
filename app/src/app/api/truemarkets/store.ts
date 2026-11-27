import { promises as fs } from "node:fs";
import path from "node:path";
import type { TradingPolicy } from "@/app/api/policy/policy";
import type { TxLink } from "@/components/types";
import type { SignerKeypair } from "./signing";

export interface Wallet {
  address: string;
  chain_family: "solana" | "evm" | string;
}

export interface OrderRecord {
  orderId: string;
  at: string;
  prompt: string;
  symbol: string;
  side: string;
  amount: string;
  /** USD value counted by the 24-hour policy limit; an estimate for an order given in shares. */
  usd?: number;
  status: string;
  chain?: string;
  /** "defi" orders settle on-chain; "cefi" (exchange) orders have no transaction hash. */
  venue?: string;
  txs: TxLink[];
}

export interface StoredUser {
  username: string;
  userId: string;
  externalRefId: string;
  /** True Markets wallets of this user. */
  wallets: Wallet[];
  /** Browser wallet (EIP-6963) that owns this account. */
  externalWallet: string;
  signer: SignerKeypair;
  createdAt: string;
  orders: OrderRecord[];
  /** Set on the Policy page. Absent: no restriction beyond the built-in checks. */
  policy?: TradingPolicy;
}

/**
 * Demo persistence: JSON files under .data/ (git-ignored).
 * Signer private keys live here. In production keep them in a KMS/HSM.
 */
export const DATA_DIR = path.join(process.cwd(), ".data");
const USERS = path.join(DATA_DIR, "users.json");
const PENDING_SIGNERS = path.join(DATA_DIR, "pending-signers.json");

/** A missing file is empty. Any other failure throws, so that a bad read can never be written back over signer keys. */
async function readJson<T>(file: string): Promise<Record<string, T>> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw e;
  }
}

/** Write to a temporary file, then rename, so readers never see a half-written file. */
async function writeJson(file: string, value: unknown) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
}

// globalThis so every route bundle shares one set of locks in dev.
const g = globalThis as unknown as { __locks?: Map<string, Promise<unknown>> };
const locks = (g.__locks ??= new Map());

/** Runs `fn` after every earlier call with the same key has finished (single server process). */
export function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(key) ?? Promise.resolve()).then(fn, fn);
  locks.set(key, run.catch(() => {}));
  return run;
}

const readAll = () => readJson<StoredUser>(USERS);

/**
 * The ":live" suffix keeps accounts stored by earlier versions. Their other records (simulated accounts, keyed
 * "…:sim" or by username) are left in the file and never read.
 */
const walletKey = (address: string) => `wallet:${address.toLowerCase()}:live`;

export async function getUserByWallet(address: string) {
  return (await readAll())[walletKey(address)];
}

/** Read-modify-write of one user under the store lock. */
async function updateUser(userId: string, fn: (u: StoredUser) => void) {
  await withLock("users", async () => {
    const all = await readAll();
    const u = Object.values(all).find((x) => x.userId === userId);
    if (!u) return;
    fn(u);
    await writeJson(USERS, all);
  });
}

export async function saveUser(u: StoredUser) {
  await withLock("users", async () => {
    const all = await readAll();
    all[walletKey(u.externalWallet)] = u;
    await writeJson(USERS, all);
  });
}

/** Orders kept per user. */
export const HISTORY_LIMIT = 100;

export async function saveTradingPolicy(userId: string, policy: TradingPolicy) {
  await updateUser(userId, (u) => {
    u.policy = policy;
  });
}

/** Adds an order to the history, or replaces the stored one with the same id. */
export async function saveOrder(userId: string, rec: OrderRecord) {
  await updateUser(userId, (u) => {
    const orders = u.orders ?? [];
    u.orders = orders.some((o) => o.orderId === rec.orderId)
      ? orders.map((o) => (o.orderId === rec.orderId ? rec : o))
      : [rec, ...orders].slice(0, HISTORY_LIMIT);
  });
}

/**
 * A signer key is saved before the Gateway user is created with it. If creation is interrupted, the retry reuses
 * the same key: the Gateway keeps the first key it was given.
 */
export async function getPendingSigner(externalRefId: string) {
  return (await readJson<SignerKeypair>(PENDING_SIGNERS))[externalRefId];
}

export async function setPendingSigner(externalRefId: string, signer: SignerKeypair | null) {
  await withLock("pending-signers", async () => {
    const all = await readJson<SignerKeypair>(PENDING_SIGNERS);
    if (signer) all[externalRefId] = signer;
    else delete all[externalRefId];
    await writeJson(PENDING_SIGNERS, all);
  });
}

/** Never send signer material to the browser. */
export function publicUser(u: StoredUser) {
  const { signer: _s, ...rest } = u;
  return rest;
}
