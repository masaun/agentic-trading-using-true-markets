import { NextResponse } from "next/server";
import { currentUser } from "../../session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const u = await currentUser();
  if (!u) return NextResponse.json({ error: "Not connected" }, { status: 401 });
  return NextResponse.json({ orders: u.orders ?? [] });
}
