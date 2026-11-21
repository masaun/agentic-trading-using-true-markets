import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import * as tm from "@/app/api/truemarkets/client";
import { getUserByName, publicUser, saveUser } from "@/app/api/truemarkets/store";
import { COOKIE, currentUser } from "../../session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const u = await currentUser();
  return NextResponse.json({ user: u ? publicUser(u) : null, mock: tm.isMock() });
}

/** Create a new Gateway account, or reconnect an existing one created on this server. */
export async function POST(req: Request) {
  const { username, mode } = await req.json().catch(() => ({}));
  if (typeof username !== "string" || !/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
    return NextResponse.json({ error: "Username must be 3–32 chars (letters, digits, _ . -)" }, { status: 400 });
  }
  try {
    let user = await getUserByName(username);
    if (mode === "connect") {
      if (!user) return NextResponse.json({ error: "No account with that username on this server" }, { status: 404 });
    } else if (user) {
      return NextResponse.json({ error: "Username already exists — use Connect instead" }, { status: 409 });
    } else {
      user = { ...(await tm.createUser(username)), orders: [] };
      await saveUser(user);
    }
    (await cookies()).set(COOKIE, user.userId, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30 });
    return NextResponse.json({ user: publicUser(user), mock: tm.isMock() });
  } catch (e: any) {
    return NextResponse.json({ error: e.message, requestId: e.requestId }, { status: 502 });
  }
}

export async function DELETE() {
  (await cookies()).delete(COOKIE);
  return NextResponse.json({ ok: true });
}
