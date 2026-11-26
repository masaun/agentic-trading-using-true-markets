import type { Address } from "viem";
import { loadP256Key, signOrgToken, generateSigner, stamp } from "./signing";
import { getPendingSigner, getUserByWallet, saveUser, setPendingSigner, withLock, type StoredUser, type Wallet } from "./store";
import * as mock from "./mock";
import { simulatedBalances } from "./ledger";

const BASE = process.env.TM_BASE_URL ?? "https://api.truemarkets.co";

export function isMock(): boolean {
  return (
    process.env.TM_MOCK === "1" ||
    !process.env.TM_API_KEY_ID ||
    !process.env.TM_API_PRIVATE_KEY ||
    !process.env.TM_ORGANIZATION_ID
  );
}

export interface Asset {
  id: string;
  symbol: string;
  chain: string;
  venue: string;
  /** Token contract; EVM native coins use 0xeeee…eeee. */
  address?: string | null;
  decimals?: number;
  stable?: boolean;
}

/** A send from a user's wallet (the fields this app reads). */
export interface Transfer {
  id: string;
  status: "awaiting_signature" | "pending" | "completed" | "failed";
  asset_id: string;
  asset_symbol?: string;
  chain?: string;
  to: string;
  qty: string;
  qty_unit: "base" | "quote";
  fee?: string;
  received?: string;
  tx_hash?: string;
  explorer_url?: string;
  failure_reason?: string | null;
  payloads?: unknown[];
}

export class TMError extends Error {
  constructor(message: string, public status: number, public requestId?: string) {
    super(message);
  }
}

let tokenCache: { token: string; exp: number } | null = null;

async function orgToken(): Promise<string> {
  if (tokenCache && tokenCache.exp > Date.now() + 60_000) return tokenCache.token;
  const keyId = process.env.TM_API_KEY_ID!;
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signOrgToken(keyId, timestamp, loadP256Key(process.env.TM_API_PRIVATE_KEY!));
  const res = await raw("/v1/auth/api-key/token", {
    method: "POST",
    body: { key_id: keyId, timestamp, signature },
  });
  tokenCache = { token: res.access_token, exp: Date.now() + 55 * 60_000 }; // tokens last 1h
  return res.access_token;
}

async function raw(
  path: string,
  opts: { method?: string; body?: unknown; token?: string; onBehalfOf?: string } = {},
) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.onBehalfOf) headers["TM-On-Behalf-Of"] = opts.onBehalfOf;
  const res = await fetch(BASE + path, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    cache: "no-store",
  });
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { message: text };
  }
  if (!res.ok) {
    throw new TMError(json.message ?? json.error ?? `HTTP ${res.status} ${path}`, res.status, json.request_id);
  }
  return json;
}

async function call(path: string, opts: { method?: string; body?: unknown; onBehalfOf?: string } = {}) {
  return raw(path, { ...opts, token: await orgToken() });
}

// ---------- Public API ----------

export async function listAssets(): Promise<Asset[]> {
  if (isMock()) return mock.MOCK_ASSETS;
  const r = await raw("/v1/gateway/assets"); // no key needed
  return r.data ?? [];
}

/** Simulated account with random, fake wallet addresses. Nothing is sent to the Gateway. */
export function createSimUser(username: string, externalWallet?: Address): StoredUser {
  return {
    username,
    userId: `mock-${crypto.randomUUID()}`,
    externalRefId: externalWallet ? walletRefId(externalWallet) : `agent_${username.toLowerCase()}`,
    externalWallet,
    wallets: mock.mockWallets(),
    signer: generateSigner(),
    createdAt: new Date().toISOString(),
    mock: true,
    orders: [],
  };
}

/** The Gateway has no field for an external wallet, so the address is carried in the external reference. */
const walletRefId = (address: Address) => `evm_${address.slice(2).toLowerCase()}`;

const usersPath = () => `/v1/account/organizations/${process.env.TM_ORGANIZATION_ID}/users`;

/** The True Markets account linked to a browser wallet; created on first use. */
export function openWalletUser(address: Address): Promise<StoredUser> {
  return withLock(`open:${address.toLowerCase()}`, async () => {
    const existing = await getUserByWallet(address, isMock());
    if (existing) return existing;
    const user = isMock() ? createSimUser(address, address) : await createGatewayUser(address);
    await saveUser(user);
    if (!user.mock) await setPendingSigner(user.externalRefId, null);
    return user;
  });
}

/** Create a Gateway user (gets a Solana + EVM wallet). Retries while the wallets are not ready. */
async function createGatewayUser(address: Address): Promise<StoredUser> {
  const externalRefId = walletRefId(address);
  let signer = await getPendingSigner(externalRefId);
  if (!signer) {
    // A user created elsewhere keeps its own signer key, so a new one could never sign for it.
    const found = await call(`${usersPath()}?external_ref_id=${externalRefId}`);
    if (found.data?.length) {
      throw new TMError(`True Markets already has an account for this wallet (user ${found.data[0].user_id}), but its signer key is not on this server`, 409);
    }
    signer = generateSigner();
    await setPendingSigner(externalRefId, signer);
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await call(usersPath(), { method: "POST", body: { external_ref_id: externalRefId, signer_public_key: signer.publicKeyHex } });
      const wallets: Wallet[] = r.wallets ?? [];
      if (wallets.some((w) => w.chain_family === "evm")) {
        return { username: address, userId: r.user_id, externalRefId, externalWallet: address, wallets, signer, createdAt: r.created_at ?? new Date().toISOString(), mock: false, orders: [] };
      }
      if (attempt >= 5) throw new TMError("True Markets is still setting up your wallets. Try again in a moment.", 503);
    } catch (e) {
      if (!(e instanceof TMError && e.status === 503 && attempt < 5)) throw e;
    }
    await new Promise((res) => setTimeout(res, 1500));
  }
}

export async function getBalances(user: StoredUser) {
  if (user.mock) return simulatedBalances(user);
  return call("/v1/gateway/balances", { onBehalfOf: user.userId });
}

/** Valued balances and PnL for a Gateway user (live accounts only). */
export async function getGatewayPortfolio(user: StoredUser) {
  return call("/v1/gateway/portfolio", { onBehalfOf: user.userId });
}

export async function placeOrder(
  user: StoredUser,
  body: { asset_id: string; qty: number; qty_unit: "quote" | "base"; side: "buy" | "sell" },
) {
  if (user.mock) return mock.mockPlaceOrder(body);
  return call("/v1/gateway/orders", {
    method: "POST",
    onBehalfOf: user.userId,
    body: { ...body, type: "market" },
  });
}

/** Sign every returned payload with the user's signer key, then execute. */
export function signPayloads(user: StoredUser, payloads: any[]): string[] {
  return payloads.map((p) => stamp(typeof p === "string" ? p : p.payload, user.signer));
}

export async function executeOrder(user: StoredUser, orderId: string, signatures: string[]) {
  if (user.mock) return mock.mockExecute(orderId);
  return call(`/v1/gateway/orders/${orderId}/execute`, {
    method: "POST",
    onBehalfOf: user.userId,
    body: { signatures, auth_type: "api_key" },
  });
}

export async function getOrder(user: StoredUser, orderId: string) {
  if (user.mock) return mock.mockExecute(orderId);
  return call(`/v1/gateway/orders/${orderId}`, { onBehalfOf: user.userId });
}

/** Send tokens from a live user's wallet. Returns payloads to sign; nothing moves until `executeTransfer`. */
export async function createTransfer(user: StoredUser, body: { asset_id: string; qty: string; qty_unit: "base"; to: string }): Promise<Transfer> {
  return call("/v1/gateway/transfers", { method: "POST", onBehalfOf: user.userId, body });
}

export async function executeTransfer(user: StoredUser, transferId: string, signatures: string[]): Promise<Transfer> {
  return call(`/v1/gateway/transfers/${encodeURIComponent(transferId)}/execute`, {
    method: "POST",
    onBehalfOf: user.userId,
    body: { signatures, auth_type: "api_key" },
  });
}

export async function getTransfer(user: StoredUser, transferId: string): Promise<Transfer> {
  return call(`/v1/gateway/transfers/${encodeURIComponent(transferId)}`, { onBehalfOf: user.userId });
}

export async function getOrgTransactions() {
  return call(`/v1/gateway/organizations/${process.env.TM_ORGANIZATION_ID}/transactions?type=order`);
}
