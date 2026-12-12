import { NextResponse } from "next/server";
import { connectedWalletBalances } from "@/app/api/truemarkets/balances";
import { currentUser } from "../../../session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** On-chain balances of the signed-in browser wallet. */
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not connected" }, { status: 401 });
  try {
    return NextResponse.json({ balances: await connectedWalletBalances(user) });
  } catch (e: any) {
    return NextResponse.json({ error: e.message, requestId: e.requestId }, { status: 502 });
  }
}
