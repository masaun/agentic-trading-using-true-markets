import { promises as fs } from "node:fs";
import path from "node:path";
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
  status: string;
  txs: { chain: string; hash: string; url: string }[];
}

/** A simulated deposit or withdrawal (live ones are on-chain and show up in Gateway balances). */
export interface FundsRecord {
  id: string;
  at: string;
  type: "deposit" | "withdraw";
  /** USDC. */
  amount: number;
}

export interface StoredUser {
  username: string;
  userId: string;
  externalRefId: string;
  /** True Markets wallets of this user. */
  wallets: Wallet[];
  /** Browser wallet (EIP-6963) that owns this account. Absent on username-only simulation accounts. */
  externalWallet?: string;
  signer: SignerKeypair;
  createdAt: string;
  mock: boolean;
  orders: OrderRecord[];
  funds?: FundsRecord[];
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

/** Wallet accounts are keyed apart from usernames (which cannot contain ":"), per mode. */
const walletKey = (address: string, mock: boolean) => `wallet:${address.toLowerCase()}:${mock ? "sim" : "live"}`;
const keyOf = (u: StoredUser) => (u.externalWallet ? walletKey(u.externalWallet, u.mock) : u.username.toLowerCase());

export async function getUserByName(username: string) {
  return (await readAll())[username.toLowerCase()];
}

export async function getUserById(userId: string) {
  return Object.values(await readAll()).find((u) => u.userId === userId);
}

export async function getUserByWallet(address: string, mock: boolean) {
  return (await readAll())[walletKey(address, mock)];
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
    all[keyOf(u)] = u;
    await writeJson(USERS, all);
  });
}

export async function addOrder(userId: string, rec: OrderRecord) {
  await updateUser(userId, (u) => { u.orders = [rec, ...(u.orders ?? [])].slice(0, 100); });
}

export async function addFunds(userId: string, rec: FundsRecord) {
  await updateUser(userId, (u) => { u.funds = [rec, ...(u.funds ?? [])]; });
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
  const { signer: _s, funds: _f, ...rest } = u;
  return rest;
}
