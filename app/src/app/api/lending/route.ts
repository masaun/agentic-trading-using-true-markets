import { NextResponse } from "next/server";
import { currentUser } from "../../session";
import { overview } from "./service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The Lending page: the Aave V4 position on Base, the bStocks the user holds in both wallets, and the markets. */
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Connect your wallet and create your True Markets wallet first" }, { status: 401 });
  try {
    return NextResponse.json(await overview(user));
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 502 });
  }
}
