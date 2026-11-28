import type { Address } from "viem";
import { loadP256Key, signOrgToken, generateSigner, stamp } from "./signing";
import { clearPendingSigner, getPendingSigner, getUserByWallet, reservePendingSigner, saveUser, withLock, type StoredUser, type Wallet } from "./store";
import { gatewayUrl, missingCredentials } from "./config";
import { isTestNetwork } from "./explorer";

export interface Asset {
  id: string;
  symbol: string;
  /** Empty for exchange (CeFi) listings. */
  chain: string;
  venue: string;
  issuer?: string;
  /** Token contract; EVM native coins use 0xeeee…eeee. */
  address?: string | null;
  decimals?: number;
  stable?: boolean;
  /** "stock" (tokenized equities, ETFs included) or "crypto". */
  asset_class?: string;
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

/** A market order (the fields this app reads). `tx_hash` and `explorer_url` appear once an on-chain order settles. */
export interface GatewayOrder {
  /** initialized, pending, cancel_pending, active, complete, canceled or failed. */
  status: string;
  executed_qty?: string | number | null;
  chain?: string | null;
  tx_hash?: string | null;
  explorer_url?: string | null;
  failure_reason?: string | null;
}

/** `POST /v1/gateway/quotes`: a non-binding price preview. */
export interface MarketQuote {
  /** Expected base asset quantity. */
  qty: string;
  price: string;
  /** Expected quote asset (dollar) amount, before fees. */
  notional: string;
  fee: string;
}

/** A row of `GET /v1/gateway/orders` (the fields this app reads). */
export interface ListedOrder {
  order_id: string;
  status: string;
  qty?: string;
  qty_unit?: "base" | "quote";
  executed_qty?: string;
  executed_vwap?: string;
  quote_asset?: string;
  created_at?: string;
  updated_at: string;
}

export class TMError extends Error {
  constructor(message: string, public status: number, public requestId?: string) {
    super(message);
  }
}

let tokenCache: { token: string; exp: number } | null = null;

async function orgToken(): Promise<string> {
  const missing = missingCredentials();
  if (missing.length) throw new TMError(`True Markets is not configured: set ${missing.join(", ")} on the server`, 503);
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
  const res = await fetch(gatewayUrl() + path, {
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

/** The public catalog (no key needed), without any test network listing. */
export async function listAssets(): Promise<Asset[]> {
  const r = await raw("/v1/gateway/assets");
  return ((r.data ?? []) as Asset[]).map((a) => ({ ...a, chain: a.chain ?? "" })).filter((a) => !isTestNetwork(a.chain));
}

/** The Gateway has no field for an external wallet, so the address is carried in the external reference. */
const walletRefId = (address: Address) => `evm_${address.slice(2).toLowerCase()}`;

const usersPath = () => `/v1/account/organizations/${process.env.TM_ORGANIZATION_ID}/users`;

/** The True Markets account linked to a browser wallet; created on first use. */
export function openWalletUser(address: Address): Promise<StoredUser> {
  return withLock(`open:${address.toLowerCase()}`, async () => {
    const existing = await getUserByWallet(address);
    if (existing) return existing;
    const user = await createGatewayUser(address);
    await saveUser(user);
    await clearPendingSigner(user.externalRefId);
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
    signer = await reservePendingSigner(externalRefId, generateSigner());
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await call(usersPath(), { method: "POST", body: { external_ref_id: externalRefId, signer_public_key: signer.publicKeyHex } });
      const wallets: Wallet[] = r.wallets ?? [];
      if (wallets.some((w) => w.chain_family === "evm")) {
        return { username: address, userId: r.user_id, externalRefId, externalWallet: address, wallets, signer, createdAt: r.created_at ?? new Date().toISOString(), orders: [] };
      }
      if (attempt >= 5) throw new TMError("True Markets is still setting up your wallets. Try again in a moment.", 503);
    } catch (e) {
      if (!(e instanceof TMError && e.status === 503 && attempt < 5)) throw e;
    }
    await new Promise((res) => setTimeout(res, 1500));
  }
}

export async function getBalances(user: StoredUser) {
  return call("/v1/gateway/balances", { onBehalfOf: user.userId });
}

/** Valued balances and PnL of a user. */
export async function getGatewayPortfolio(user: StoredUser) {
  return call("/v1/gateway/portfolio", { onBehalfOf: user.userId });
}

export interface OrderRequest {
  asset_id: string;
  chain: string;
  /** Decimal string. */
  qty: string;
  /** An on-chain market buy is sized in the quote asset (dollars), a sell in the base asset (tokens). */
  qty_unit: "quote" | "base";
  side: "buy" | "sell";
}

/** Prices an order without creating one. The Gateway answers an org token with 401 unless it names the user. */
export async function getQuote(user: StoredUser, body: Pick<OrderRequest, "asset_id" | "qty" | "qty_unit" | "side">): Promise<MarketQuote> {
  return call("/v1/gateway/quotes", { method: "POST", onBehalfOf: user.userId, body });
}

/**
 * An on-chain market order. `venue` is pinned: left to its default ("smart") the Gateway may send the order to its
 * exchange, which can execute it at once, without a signature.
 */
export async function placeOrder(user: StoredUser, body: OrderRequest) {
  return call("/v1/gateway/orders", {
    method: "POST",
    onBehalfOf: user.userId,
    body: { ...body, type: "market", venue: "defi" },
  });
}

/** The user's orders, newest first, 100 a page. Orders that were never executed are not listed. */
export async function listOrders(user: StoredUser, cursor?: string): Promise<{ data?: ListedOrder[]; pagination?: { next_cursor?: string | null } }> {
  return call(`/v1/gateway/orders?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { onBehalfOf: user.userId });
}

/** Sign every returned payload with the user's signer key, then execute. */
export function signPayloads(user: StoredUser, payloads: any[]): string[] {
  return payloads.map((p) => stamp(typeof p === "string" ? p : p.payload, user.signer));
}

/** Submits the signed order. The answer carries only a status: read the order for its transaction hash. */
export async function executeOrder(user: StoredUser, orderId: string, signatures: string[]): Promise<{ status: string }> {
  return call(`/v1/gateway/orders/${encodeURIComponent(orderId)}/execute`, {
    method: "POST",
    onBehalfOf: user.userId,
    body: { signatures, auth_type: "api_key" },
  });
}

export async function getOrder(user: StoredUser, orderId: string): Promise<GatewayOrder> {
  return call(`/v1/gateway/orders/${encodeURIComponent(orderId)}`, { onBehalfOf: user.userId });
}

/** Send tokens from a user's wallet. Returns payloads to sign; nothing moves until `executeTransfer`. */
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

/** The organization's transaction row of one order; its `id` is the order id. */
export async function getOrderTransactions(orderId: string) {
  return call(`/v1/gateway/organizations/${process.env.TM_ORGANIZATION_ID}/transactions?type=order&id=${encodeURIComponent(orderId)}`);
}
