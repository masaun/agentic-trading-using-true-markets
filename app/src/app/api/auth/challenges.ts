import { cookies } from "next/headers";
import { createSiweMessage, generateSiweNonce } from "viem/siwe";
import type { Address } from "viem";
import { cookieOptions, seal, unseal } from "../../session";

/**
 * A Sign-In with Ethereum (EIP-4361) challenge waiting for a signature. It travels in a signed cookie, not in server
 * memory, because the nonce and verify requests can reach different server instances (as on Vercel).
 */
interface Challenge {
  nonce: string;
  address: Address;
  message: string;
  expiresAt: number;
}

const COOKIE = "tm_siwe";
const PURPOSE = "siwe:";
const TTL_MS = 5 * 60_000;
// Answered nonces and their expiry, so one instance accepts each challenge once.
// globalThis so every route bundle shares one map in dev.
const g = globalThis as unknown as { __siweUsed?: Map<string, number> };
const used = (g.__siweUsed ??= new Map());

/**
 * The origin the message is bound to. It must not come from an arbitrary Host header: a phishing site could then
 * ask for a message naming itself and replay the signature here. Without APP_ORIGIN only localhost and the
 * addresses Vercel reports for this deployment are trusted.
 */
export function appOrigin(req: Request): URL {
  if (process.env.APP_ORIGIN) return new URL(process.env.APP_ORIGIN);
  const url = new URL(`http://${req.headers.get("host")}`);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return url;
  // Vercel system environment variables: host names without a scheme, set by the platform.
  const { VERCEL_PROJECT_PRODUCTION_URL, VERCEL_BRANCH_URL, VERCEL_URL } = process.env;
  if ([VERCEL_PROJECT_PRODUCTION_URL, VERCEL_BRANCH_URL, VERCEL_URL].includes(url.host)) return new URL(`https://${url.host}`);
  throw new Error(`Set APP_ORIGIN to the address of this app (for example https://app.example.com) to sign in on ${url.host}`);
}

export async function createChallenge(origin: URL, address: Address, chainId: number) {
  const now = Date.now();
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
  const challenge: Challenge = { nonce, address, message, expiresAt: now + TTL_MS };
  (await cookies()).set(COOKIE, await seal(challenge, PURPOSE), cookieOptions(TTL_MS / 1000));
  return { nonce, message };
}

/** The challenge this browser was given under `nonce`, if it is unexpired and unanswered. */
export async function takeChallenge(nonce: string): Promise<Challenge | undefined> {
  const jar = await cookies();
  const c: Challenge | undefined = await unseal(jar.get(COOKIE)?.value, PURPOSE);
  if (!c || c.nonce !== nonce) return;
  jar.delete(COOKIE);
  const now = Date.now();
  for (const [k, expiresAt] of used) if (expiresAt < now) used.delete(k);
  if (c.expiresAt < now || used.has(nonce)) return;
  used.set(nonce, c.expiresAt);
  return c;
}
