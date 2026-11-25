import { NextResponse } from "next/server";
import { listStocks } from "@/app/api/truemarkets/catalog";
import { tickerNews } from "./yahoo";

export const dynamic = "force-dynamic";

/** Recent headlines for a Stock or ETF: `?symbol=AAPL`. Tokenized listings (AAPLX) use the underlying ticker. */
export async function GET(req: Request) {
  const symbol = (new URL(req.url).searchParams.get("symbol") ?? "").toUpperCase();
  if (!/^[A-Z0-9.-]{1,12}$/.test(symbol)) return NextResponse.json({ news: [], error: "Invalid symbol" }, { status: 400 });
  const stock = (await listStocks().catch(() => [])).find((s) => s.symbol === symbol);
  try {
    return NextResponse.json({ news: await tickerNews(stock?.underlying ?? symbol, stock?.name) });
  } catch (e) {
    return NextResponse.json({ news: [], error: (e as Error).message }, { status: 502 });
  }
}
