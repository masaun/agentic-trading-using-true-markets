import { NextResponse } from "next/server";
import { tokenBalances } from "@/app/api/truemarkets/balances";
import { currentUser } from "../../session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Token balances of the signed-in user's True Markets wallets. */
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not connected" }, { status: 401 });
  try {
    return NextResponse.json({ balances: await tokenBalances(user) });
  } catch (e: any) {
    return NextResponse.json({ error: e.message, requestId: e.requestId }, { status: 502 });
  }
}
