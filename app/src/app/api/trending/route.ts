import { NextResponse } from "next/server";
import { trendingSymbols } from "@/app/api/truemarkets/markets";

export const dynamic = "force-dynamic";

/** Listing symbols in "trending" order, for the Select Asset dialog. */
export async function GET() {
  try {
    const symbols = await trendingSymbols();
    if (!symbols.length) return NextResponse.json({ symbols, error: "No market data to rank by" }, { status: 502 });
    return NextResponse.json({ symbols });
  } catch (e) {
    return NextResponse.json({ symbols: [], error: (e as Error).message }, { status: 502 });
  }
}
