import { NextResponse } from "next/server";
import { syncOrders } from "@/app/api/truemarkets/orders";
import { currentUser } from "../../session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Order history, with the status and transaction hash of unsettled orders refreshed from the Gateway. */
export async function GET() {
  const u = await currentUser();
  if (!u) return NextResponse.json({ error: "Not connected" }, { status: 401 });
  try {
    return NextResponse.json({ orders: await syncOrders(u) });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 502 });
  }
}
