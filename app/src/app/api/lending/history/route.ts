import { NextResponse } from "next/server";
import { explorerUrl } from "@/app/api/truemarkets/explorer";
import { getLoans, saveLoan, type LoanRecord } from "@/app/api/truemarkets/store";
import { currentUser, sameOrigin } from "../../../session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIONS = ["deposit", "borrow", "repay", "withdraw", "transfer", "send"];

/** Lending / borrowing history of the signed-in user. */
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not connected" }, { status: 401 });
  try {
    return NextResponse.json({ loans: await getLoans(user.userId) });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 502 });
  }
}

/** The chat records a loan action after the connected wallet has sent its transactions. The hashes are the wallet's own report and are shown as links to the block explorer. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403 });
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not connected" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const txs = Array.isArray(b.txs) ? b.txs.slice(0, 10) : [];
  if (!ACTIONS.includes(b.action) || typeof b.symbol !== "string" || !/^[A-Za-z0-9.]{1,20}$/.test(b.symbol)
    || typeof b.amount !== "string" || !/^\d+(\.\d+)?$|^max$/i.test(b.amount) || b.amount.length > 40
    || !txs.length || !txs.every((t: any) => typeof t?.hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(t.hash))) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const rec: LoanRecord = {
    loanId: crypto.randomUUID(), at: new Date().toISOString(), action: b.action, symbol: b.symbol, amount: b.amount, platform: "AAVE v4",
    // The explorer link comes from the server's own list of chains, not from the browser.
    txs: txs.map((t: any) => ({ chain: "base", hash: t.hash, url: explorerUrl("base", t.hash) })),
  };
  try {
    await saveLoan(user.userId, rec);
    return NextResponse.json({ loan: rec });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 502 });
  }
}
