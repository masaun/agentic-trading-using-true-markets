import { createSiweMessage, generateSiweNonce } from "viem/siwe";
import type { Address } from "viem";

/** Sign-In with Ethereum (EIP-4361) challenges waiting for a signature. Single use. */
interface Challenge {
  address: Address;
  message: string;
  expiresAt: number;
}

const TTL_MS = 5 * 60_000;
const MAX_PENDING = 1000;
// globalThis so every route bundle shares one map in dev.
const g = globalThis as unknown as { __siwe?: Map<string, Challenge> };
const store = (g.__siwe ??= new Map());

/**
 * The origin the message is bound to. It must not come from an arbitrary Host header: a phishing site could then
 * ask for a message naming itself and replay the signature here. Only localhost is trusted without APP_ORIGIN.
 */
export function appOrigin(req: Request): URL {
  if (process.env.APP_ORIGIN) return new URL(process.env.APP_ORIGIN);
  const url = new URL(`http://${req.headers.get("host")}`);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return url;
  throw new Error("Set APP_ORIGIN (for example https://app.example.com) to sign in on a host other than localhost");
}

export function createChallenge(origin: URL, address: Address, chainId: number) {
  const now = Date.now();
  for (const [k, v] of store) if (v.expiresAt < now) store.delete(k);
  while (store.size >= MAX_PENDING) store.delete(store.keys().next().value!);
  const nonce = generateSiweNonce();
  const message = createSiweMessage({
    domain: origin.host,
    uri: origin.origin,
    address,
    chainId,
    nonce,
    version: "1",
    statement: "Sign in to Agentic Trading on True Markets. This signature does not send a transaction or move funds.",
    issuedAt: new Date(now),
    expirationTime: new Date(now + TTL_MS),
  });
  store.set(nonce, { address, message, expiresAt: now + TTL_MS });
  return { nonce, message };
}

export function takeChallenge(nonce: string): Challenge | undefined {
  const c = store.get(nonce);
  store.delete(nonce);
  return c && c.expiresAt >= Date.now() ? c : undefined;
}
