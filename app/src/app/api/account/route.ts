import { NextResponse } from "next/server";
import type { Address } from "viem";
import * as tm from "@/app/api/truemarkets/client";
import { missingCredentials } from "@/app/api/truemarkets/config";
import { publicUser, type StoredUser } from "@/app/api/truemarkets/store";
import { currentSession, currentUser, endSession, sameOrigin } from "../../session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const account = (wallet: string | null, user: StoredUser | undefined) =>
  NextResponse.json({ wallet, user: user ? publicUser(user) : null, configured: missingCredentials().length === 0 });

export async function GET() {
  try {
    const s = await currentSession();
    return account(s?.address ?? null, await currentUser());
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 503 });
  }
}

/** Creates the True Markets account of the signed-in wallet, or returns the existing one. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403 });
  try {
    const s = await currentSession();
    if (!s) return NextResponse.json({ error: "Connect your wallet first" }, { status: 401 });
    return account(s.address, await tm.openWalletUser(s.address as Address));
  } catch (e: any) {
    return NextResponse.json({ error: e.message, requestId: e.requestId }, { status: 502 });
  }
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403 });
  await endSession();
  return NextResponse.json({ ok: true });
}
