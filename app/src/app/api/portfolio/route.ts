import { NextResponse } from "next/server";
import * as tm from "@/app/api/truemarkets/client";
import { currentUser } from "../../session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const u = await currentUser();
  if (!u) return NextResponse.json({ error: "Not connected" }, { status: 401 });
  try {
    return NextResponse.json(await tm.getBalances(u));
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 502 });
  }
}
