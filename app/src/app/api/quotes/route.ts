import { NextResponse } from "next/server";
import { latestQuotes } from "@/app/api/truemarkets/market";

export const dynamic = "force-dynamic";

const MAX_SYMBOLS = 50;

/** Price and daily change for `?symbols=AAPL,TSLA` (public Market Data API, no key). */
export async function GET(req: Request) {
  const symbols = (new URL(req.url).searchParams.get("symbols") ?? "")
    .toUpperCase()
    .split(",")
    .filter((s) => /^[A-Z0-9.-]{1,12}$/.test(s))
    .slice(0, MAX_SYMBOLS);
  if (!symbols.length) return NextResponse.json({ quotes: {} });
  try {
    return NextResponse.json({ quotes: await latestQuotes(symbols) });
  } catch (e) {
    return NextResponse.json({ quotes: {}, error: (e as Error).message }, { status: 502 });
  }
}
