import { randomUUID } from "node:crypto";
import type { TradingPolicy } from "@/app/api/policy/policy";
import { registryAddress } from "@/app/api/registry/registry";
import type { TxLink } from "@/components/types";
import { query, StoreError } from "./db";
import { context, decrypt, encrypt } from "./secrets";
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
  /** USD value counted by the 24-hour policy limit while the Gateway does not list the order. */
  usd?: number;
  status: string;
  chain?: string;
  /** "defi" orders settle on-chain; "cefi" (exchange) orders have no transaction hash. */
  venue?: string;
  txs: TxLink[];
}

/** A lending / borrowing action on Aave V4 (Base), sent from the connected wallet. */
export interface LoanRecord {
  loanId: string;
  at: string;
  action: "deposit" | "borrow" | "repay" | "withdraw" | "transfer" | "send";
  symbol: string;
  amount: string;
  /** Lending / borrowing platform, e.g. "AAVE v4". Records saved before this field existed are all Aave V4. */
  platform?: string;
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
  /** Saved on the Policy page while no registry is configured. A record on Base replaces it (see policy/source.ts). */
  policy?: TradingPolicy;
}

/**
 * Persistence in Supabase PostgreSQL (tables: db/schema.sql), shared by every server instance.
 * Signer private keys are stored encrypted (secrets.ts). In production keep them in a KMS/HSM.
 */

/** Orders loaded with an account, newest first. */
const MAX_ORDERS = 100;

interface UserRow {
  user_id: string;
  external_ref_id: string;
  username: string;
  external_wallet: string;
  wallets: Wallet[];
  signer: string;
  policy: TradingPolicy | null;
  created_at: string;
  orders: OrderRecord[];
}

export async function getUserByWallet(address: string): Promise<StoredUser | undefined> {
  const wallet = address.toLowerCase();
  const [row] = await query((sql) => sql<UserRow[]>`
    select u.*, coalesce(
      (select jsonb_agg(o.record order by o.seq desc)
         from (select record, seq from tm_app.orders where user_id = u.user_id order by seq desc limit ${MAX_ORDERS}) o),
      '[]'::jsonb) as orders
    from tm_app.users u
    where u.wallet_address = ${wallet}`);
  if (!row) return;
  // The row must be this wallet's own. Together with the encryption context, an edited row cannot hand one wallet's
  // account to another, or redirect its withdrawals.
  if (row.external_wallet.toLowerCase() !== wallet) throw new StoreError("The stored account does not belong to this wallet.");
  return {
    username: row.username,
    userId: row.user_id,
    externalRefId: row.external_ref_id,
    externalWallet: row.external_wallet,
    wallets: row.wallets,
    signer: decrypt<SignerKeypair>(row.signer, context.signer(row.external_wallet, row.user_id)),
    createdAt: row.created_at,
    orders: row.orders,
    policy: row.policy ?? undefined,
  };
}

/** Saves a new account. An existing one is never overwritten: its signer key could not be recovered. */
export async function saveUser(u: StoredUser) {
  const signer = encrypt(u.signer, context.signer(u.externalWallet, u.userId));
  await query((sql) => sql`
    insert into tm_app.users (wallet_address, user_id, external_ref_id, username, external_wallet, wallets, signer, created_at,
                              true_markets_wallet_registry_contract_address)
    values (${u.externalWallet.toLowerCase()}, ${u.userId}, ${u.externalRefId}, ${u.username}, ${u.externalWallet},
            ${sql.json(u.wallets as any)}, ${signer}, ${u.createdAt}, ${registryAddress()})
    on conflict (wallet_address) do nothing`);
}

/** Records the registry on Base that was read to hold this account's wallet link. Writes only if the value changes. */
export async function saveUserRegistry(userId: string, address: string) {
  await query((sql) => sql`
    update tm_app.users set true_markets_wallet_registry_contract_address = ${address}
    where user_id = ${userId} and true_markets_wallet_registry_contract_address is distinct from ${address}`);
}

export async function saveTradingPolicy(userId: string, policy: TradingPolicy) {
  await query((sql) => sql`update tm_app.users set policy = ${sql.json(policy as any)} where user_id = ${userId}`);
}

/** Adds an order to the history, or replaces the stored record with the same id, keeping its first registry address. */
export async function saveOrder(userId: string, rec: OrderRecord) {
  await query((sql) => sql`
    insert into tm_app.orders (user_id, order_id, record, true_markets_wallet_registry_contract_address)
    values (${userId}, ${rec.orderId}, ${sql.json(rec as any)}, ${registryAddress()})
    on conflict (user_id, order_id) do update set record = excluded.record`);
}

/** Lending / borrowing history, newest first. */
export async function getLoans(userId: string): Promise<LoanRecord[]> {
  const rows = await query((sql) => sql<{ record: LoanRecord }[]>`
    select record from tm_app.loans where user_id = ${userId} order by seq desc limit ${MAX_ORDERS}`);
  return rows.map((r) => r.record);
}

export async function saveLoan(userId: string, rec: LoanRecord) {
  await query((sql) => sql`
    insert into tm_app.loans (user_id, loan_id, record) values (${userId}, ${rec.loanId}, ${sql.json(rec as any)})
    on conflict (user_id, loan_id) do nothing`);
}

// ---------------------------------------------------------------- signer keys of accounts being created

/**
 * A signer key is saved before the Gateway user is created with it. If creation is interrupted, the retry reuses
 * the same key: the Gateway keeps the first key it was given.
 */
export async function getPendingSigner(externalRefId: string): Promise<SignerKeypair | undefined> {
  const [row] = await query((sql) => sql<{ signer: string }[]>`
    select signer from tm_app.pending_signers where external_ref_id = ${externalRefId}`);
  return row && decrypt<SignerKeypair>(row.signer, context.pendingSigner(externalRefId));
}

/** Saves `signer` unless a key is already reserved, and returns the reserved one. Only that key may be used. */
export async function reservePendingSigner(externalRefId: string, signer: SignerKeypair): Promise<SignerKeypair> {
  const sealed = encrypt(signer, context.pendingSigner(externalRefId));
  await query((sql) => sql`
    insert into tm_app.pending_signers (external_ref_id, signer, true_markets_wallet_registry_contract_address)
    values (${externalRefId}, ${sealed}, ${registryAddress()})
    on conflict (external_ref_id) do nothing`);
  const reserved = await getPendingSigner(externalRefId);
  if (!reserved) throw new StoreError("The signer key could not be saved. Try again.");
  return reserved;
}

export async function clearPendingSigner(externalRefId: string) {
  await query((sql) => sql`delete from tm_app.pending_signers where external_ref_id = ${externalRefId}`);
}

// ---------------------------------------------------------------- items waiting for the user

export type PendingKind = "quote" | "chain" | "withdrawal" | "lending" | "approval" | "question";

/** Holds `data` until it is taken. Replaces an item with the same kind and id, and drops expired ones of its kind. */
export async function putPendingItem(kind: PendingKind, id: string, userId: string, data: object, expiresAt: number) {
  const sealed = encrypt(data, context.pendingItem(kind, id, userId));
  await query((sql) => sql`delete from tm_app.pending_items where kind = ${kind} and expires_at < ${new Date()}`);
  await query((sql) => sql`
    insert into tm_app.pending_items (kind, id, user_id, data, expires_at, true_markets_wallet_registry_contract_address)
    values (${kind}, ${id}, ${userId}, ${sealed}, ${new Date(expiresAt)}, ${registryAddress()})
    on conflict (kind, id) do update set user_id = excluded.user_id, data = excluded.data, expires_at = excluded.expires_at,
      true_markets_wallet_registry_contract_address = excluded.true_markets_wallet_registry_contract_address`);
}

/**
 * Removes and returns an item of this user. One statement, so only one of two simultaneous callers gets it.
 * Expiry is for the caller to check.
 */
export async function takePendingItem<T>(kind: PendingKind, id: string, userId: string): Promise<T | undefined> {
  const [row] = await query((sql) => sql<{ data: string }[]>`
    delete from tm_app.pending_items where kind = ${kind} and id = ${id} and user_id = ${userId} returning data`);
  return row && decrypt<T>(row.data, context.pendingItem(kind, id, userId));
}

// ---------------------------------------------------------------- locks

/** A lock expires this long after its last renewal, which frees it if its holder was stopped. */
const LEASE_SECONDS = 30;
const RENEW_MS = 10_000;
const WAIT_MS = 60_000;

export interface Lock {
  /** Renews the lock, or throws if it has expired. Call right before a step that must not run twice at once. */
  assertHeld(): Promise<void>;
}

/** Runs `fn` while no other call with the same key is running, on this server instance or any other. */
export async function withLock<T>(key: string, fn: (lock: Lock) => Promise<T>): Promise<T> {
  const owner = randomUUID();
  const acquire = () => query((sql) => sql`
    insert into tm_app.locks as l (key, owner, expires_at, true_markets_wallet_registry_contract_address)
    values (${key}, ${owner}, now() + make_interval(secs => ${LEASE_SECONDS}), ${registryAddress()})
    on conflict (key) do update set owner = excluded.owner, expires_at = excluded.expires_at,
      true_markets_wallet_registry_contract_address = excluded.true_markets_wallet_registry_contract_address
      where l.expires_at < now()
    returning key`);
  const renew = () => query((sql) => sql`
    update tm_app.locks set expires_at = now() + make_interval(secs => ${LEASE_SECONDS})
    where key = ${key} and owner = ${owner} and expires_at > now()
    returning key`);

  const deadline = Date.now() + WAIT_MS;
  for (let delay = 100; !(await acquire()).length; delay = Math.min(delay * 2, 1000)) {
    if (Date.now() > deadline) throw new StoreError("Another request for this account is still running. Try again in a moment.");
    await new Promise((res) => setTimeout(res, delay));
  }
  // A missed renewal is not fatal here: assertHeld() is what decides.
  const timer = setInterval(() => void renew().catch(() => {}), RENEW_MS);
  try {
    return await fn({
      async assertHeld() {
        if (!(await renew()).length) throw new StoreError("This request took too long and lost its lock. Nothing was executed.");
      },
    });
  } finally {
    clearInterval(timer);
    // If this fails the lock simply expires.
    await query((sql) => sql`delete from tm_app.locks where key = ${key} and owner = ${owner}`).catch(() => {});
  }
}

/** Never send signer material to the browser. */
export function publicUser(u: StoredUser) {
  const { signer: _s, ...rest } = u;
  return rest;
}
