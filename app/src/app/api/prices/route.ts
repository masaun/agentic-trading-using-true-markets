import { NextResponse } from "next/server";
import { latestQuotes, marketData } from "@/app/api/truemarkets/market";
import { periodOf, type Period } from "@/components/periods";

export const dynamic = "force-dynamic";

/** Chart series for `?symbol=AAPL&period=1h|24h|week|month|year`, plus the latest price and daily change. */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const symbol = (params.get("symbol") ?? "AAPL").toUpperCase().replace(/[^A-Z0-9.-]/g, "").slice(0, 12);
  const period = periodOf(params.get("period"));
  const [real, quotes] = await Promise.all([
    marketData(symbol, period.window, period.resolution),
    latestQuotes([symbol]).catch(() => null),
  ]);
  const quote = quotes?.[symbol];
  if (real) {
    // Long windows can lag on today's close: use the same latest price as the asset list.
    if (quote) real.data[real.data.length - 1].value = quote.price;
    return NextResponse.json({ symbol, source: `True Markets Market Data (${real.source})`, quote, data: real.data });
  }
  // `noData`: no series at all, rather than none in this period.
  const noData = !quote && !(await marketData(symbol, "365d"));
  return NextResponse.json({ symbol, quote, data: [], noData });
}
