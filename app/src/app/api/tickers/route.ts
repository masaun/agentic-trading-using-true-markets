import { NextResponse } from "next/server";
import { listStocks } from "@/app/api/truemarkets/catalog";

export const dynamic = "force-dynamic";

/** All tradable Stocks and ETFs with name and logo (Gateway `/v1/gateway/assets`, deduped across chains). */
export async function GET() {
  try {
    return NextResponse.json({ stocks: await listStocks() });
  } catch (e) {
    return NextResponse.json({ stocks: [], error: (e as Error).message }, { status: 502 });
  }
}
