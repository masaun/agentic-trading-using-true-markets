import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getUserByWallet } from "@/app/api/truemarkets/store";

export const COOKIE = "tm_session";
const MAX_AGE = 60 * 60 * 24 * 7;

/** Proof of ownership of a browser wallet. */
export type Session = { kind: "wallet"; address: string };

/** SESSION_SECRET: the same on every server instance, so each can check the others' cookies. */
function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value) throw new Error("Set SESSION_SECRET on the server (for example the output of `openssl rand -hex 32`)");
  return value;
}

const mac = async (payload: string) => createHmac("sha256", secret()).update(payload).digest();

/** A signed `payload.signature` token. `purpose` keeps one kind of token from being accepted as another. */
export async function seal(data: object, purpose = "") {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${payload}.${(await mac(purpose + payload)).toString("base64url")}`;
}

/** The data of a token made by seal() with the same purpose, or nothing if it was altered. Expiry is not checked. */
export async function unseal(token: string | undefined, purpose = ""): Promise<any> {
  const [payload, signature] = token?.split(".") ?? [];
  if (!payload || !signature) return;
  const expected = await mac(purpose + payload);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return;
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
}

/** Vercel deployments are always HTTPS. Elsewhere APP_ORIGIN says whether the app is. */
export const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge,
  secure: !!process.env.APP_ORIGIN?.startsWith("https://") || ["production", "preview"].includes(process.env.VERCEL_ENV ?? ""),
});

export async function startSession(session: Session) {
  const token = await seal({ ...session, exp: Math.floor(Date.now() / 1000) + MAX_AGE });
  (await cookies()).set(COOKIE, token, cookieOptions(MAX_AGE));
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}

export async function currentSession(): Promise<Session | undefined> {
  const s = await unseal((await cookies()).get(COOKIE)?.value);
  if (s?.kind !== "wallet" || !(s.exp > Date.now() / 1000)) return;
  return s;
}

/** The True Markets account of the session, if it has one yet. */
export async function currentUser() {
  const s = await currentSession();
  if (s) return getUserByWallet(s.address);
}

/**
 * Refuses cross-origin browser requests. SameSite cookies still travel between ports of one host, so the Origin
 * header is checked too. Non-browser callers (the CLI) send none.
 */
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}
