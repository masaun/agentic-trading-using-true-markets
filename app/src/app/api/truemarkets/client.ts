import { loadP256Key, signOrgToken, generateSigner, stamp } from "./signing";
import type { StoredUser, Wallet } from "./store";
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

/** Create a Gateway user (gets a Solana + EVM wallet). Retries 503 (wallets not ready yet). */
export async function createUser(username: string): Promise<Omit<StoredUser, "orders">> {
  const signer = generateSigner();
  const externalRefId = `agent_${username.toLowerCase()}`;
  let userId: string;
  let wallets: Wallet[];
  if (isMock()) {
    userId = `mock-${crypto.randomUUID()}`;
    wallets = mock.mockWallets();
  } else {
    let r: any;
    for (let i = 0; i < 5; i++) {
      try {
        r = await call(`/v1/account/organizations/${process.env.TM_ORGANIZATION_ID}/users`, {
          method: "POST",
          body: { external_ref_id: externalRefId, signer_public_key: signer.publicKeyHex },
        });
        break;
      } catch (e) {
        if (e instanceof TMError && e.status === 503 && i < 4) {
          await new Promise((res) => setTimeout(res, 1500));
          continue;
        }
        throw e;
      }
    }
    userId = r.user_id;
    wallets = r.wallets ?? [];
  }
  return {
    username,
    userId,
    externalRefId,
    wallets,
    signer,
    createdAt: new Date().toISOString(),
    mock: isMock(),
  };
}

export async function getBalances(user: StoredUser) {
  if (user.mock) return simulatedBalances(user.orders ?? []);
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

export async function getOrgTransactions() {
  return call(`/v1/gateway/organizations/${process.env.TM_ORGANIZATION_ID}/transactions?type=order`);
}
