import { NextResponse } from "next/server";
import type { Address } from "viem";
import * as tm from "@/app/api/truemarkets/client";
import { getUserByName, publicUser, saveUser, type StoredUser } from "@/app/api/truemarkets/store";
import { currentSession, currentUser, endSession, sameOrigin, startSession } from "../../session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const account = (wallet: string | null, user: StoredUser | undefined) =>
  NextResponse.json({ wallet, user: user ? publicUser(user) : null, mock: tm.isMock() });

export async function GET() {
  const s = await currentSession();
  return account(s?.kind === "wallet" ? s.address : null, await currentUser());
}

/**
 * Wallet session (no body): create the True Markets account of the signed-in wallet, or return the existing one.
 * `{ username, mode }`: Simulation mode only, for the CLI, which has no browser wallet.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403 });
  const { username, mode } = await req.json().catch(() => ({}));
  try {
    if (username !== undefined) return await usernameLogin(username, mode);
    const s = await currentSession();
    if (s?.kind !== "wallet") return NextResponse.json({ error: "Connect your wallet first" }, { status: 401 });
    return account(s.address, await tm.openWalletUser(s.address as Address));
  } catch (e: any) {
    return NextResponse.json({ error: e.message, requestId: e.requestId }, { status: 502 });
  }
}

/** A username proves nothing about who is asking, so it never opens an account that can hold real funds. */
async function usernameLogin(username: unknown, mode: unknown) {
  if (!tm.isMock()) {
    return NextResponse.json({ error: "Username login works in Simulation mode only. Sign in with a wallet in the web app." }, { status: 403 });
  }
  if (typeof username !== "string" || !/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
    return NextResponse.json({ error: "Username must be 3–32 chars (letters, digits, _ . -)" }, { status: 400 });
  }
  let user = await getUserByName(username);
  if (mode === "connect") {
    if (!user?.mock) return NextResponse.json({ error: "No account with that username on this server" }, { status: 404 });
  } else if (user) {
    return NextResponse.json({ error: "Username already exists — use Connect instead" }, { status: 409 });
  } else {
    user = tm.createSimUser(username);
    await saveUser(user);
  }
  await startSession({ kind: "user", userId: user.userId });
  return account(null, user);
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403 });
  await endSession();
  return NextResponse.json({ ok: true });
}
