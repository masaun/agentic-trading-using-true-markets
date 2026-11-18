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

export interface StoredUser {
  username: string;
  userId: string;
  externalRefId: string;
  wallets: Wallet[];
  signer: SignerKeypair;
  createdAt: string;
  mock: boolean;
  orders: OrderRecord[];
}

/**
 * Demo persistence: a JSON file under .data/ (git-ignored).
 * The signer private key lives here. In production keep it in a KMS/HSM.
 */
const FILE = path.join(process.cwd(), ".data", "users.json");

async function readAll(): Promise<Record<string, StoredUser>> {
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8"));
  } catch {
    return {};
  }
}

async function writeAll(all: Record<string, StoredUser>) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(all, null, 2), { mode: 0o600 });
}

export async function getUserByName(username: string) {
  return (await readAll())[username.toLowerCase()];
}

export async function getUserById(userId: string) {
  return Object.values(await readAll()).find((u) => u.userId === userId);
}

export async function saveUser(u: StoredUser) {
  const all = await readAll();
  all[u.username.toLowerCase()] = u;
  await writeAll(all);
}

export async function addOrder(userId: string, rec: OrderRecord) {
  const all = await readAll();
  const u = Object.values(all).find((x) => x.userId === userId);
  if (!u) return;
  u.orders = [rec, ...(u.orders ?? [])].slice(0, 100);
  await writeAll(all);
}

/** Never send signer material to the browser. */
export function publicUser(u: StoredUser) {
  const { signer: _s, ...rest } = u;
  return rest;
}
