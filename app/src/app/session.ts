import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { cookies } from "next/headers";
import { isMock } from "@/app/api/truemarkets/client";
import { DATA_DIR, getUserById, getUserByWallet } from "@/app/api/truemarkets/store";

export const COOKIE = "tm_session";
const MAX_AGE = 60 * 60 * 24 * 7;

/** "wallet": proved ownership of a browser wallet. "user": username login, Simulation mode only. */
export type Session = { kind: "wallet"; address: string } | { kind: "user"; userId: string };

let secretCache: Promise<Buffer> | undefined;

/** SESSION_SECRET, or a random key generated once under .data/. */
function secret() {
  return (secretCache ??= (async () => {
    if (process.env.SESSION_SECRET) return Buffer.from(process.env.SESSION_SECRET);
    const file = path.join(DATA_DIR, "session.key");
    await fs.mkdir(DATA_DIR, { recursive: true });
    // "wx" fails if the file exists, so concurrent starts agree on one key.
    await fs.writeFile(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" }).catch((e) => {
      if (e.code !== "EEXIST") throw e;
    });
    return Buffer.from((await fs.readFile(file, "utf8")).trim());
  })());
}

const mac = async (payload: string) => createHmac("sha256", await secret()).update(payload).digest();

export async function startSession(session: Session) {
  const payload = Buffer.from(JSON.stringify({ ...session, exp: Math.floor(Date.now() / 1000) + MAX_AGE })).toString("base64url");
  const token = `${payload}.${(await mac(payload)).toString("base64url")}`;
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: MAX_AGE, secure: process.env.APP_ORIGIN?.startsWith("https://") ?? false,
  });
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}

export async function currentSession(): Promise<Session | undefined> {
  const [payload, signature] = (await cookies()).get(COOKIE)?.value.split(".") ?? [];
  if (!payload || !signature) return;
  const expected = await mac(payload);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return;
  const s = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (!(s.exp > Date.now() / 1000)) return;
  return s;
}

/** The True Markets account of the session, if it has one yet. */
export async function currentUser() {
  const s = await currentSession();
  if (s?.kind === "wallet") return getUserByWallet(s.address, isMock());
  if (s?.kind === "user" && isMock()) {
    const u = await getUserById(s.userId);
    return u?.mock && !u.externalWallet ? u : undefined;
  }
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
