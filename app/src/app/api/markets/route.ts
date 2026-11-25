import { NextResponse } from "next/server";
import { listMarkets } from "@/app/api/truemarkets/markets";

export const dynamic = "force-dynamic";

/** Every Stock and ETF with price, daily change, weekly trend and tokenized value, for the Discover page. */
export async function GET() {
  try {
    return NextResponse.json(await listMarkets());
  } catch (e) {
    return NextResponse.json({ markets: [], error: (e as Error).message }, { status: 502 });
  }
}
