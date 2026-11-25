import { NextResponse } from "next/server";
import { listingAbout, listStocks } from "@/app/api/truemarkets/catalog";
import type { Profile } from "@/components/types";
import { ETFS } from "./etfs";
import { companyProfile } from "./wikimedia";

export const dynamic = "force-dynamic";

/** Last resort: the issuer's own text, which describes the token more than the company. */
function fromListing(symbol: string, name: string): Profile | null {
  const about = listingAbout(symbol);
  if (!about) return null;
  return {
    name,
    description: about.description.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").trim().slice(0, 1200),
    facts: [],
    website: about.website?.startsWith("https://") ? about.website : undefined,
    source: { label: "True Markets listing (issuer's description of the token)" },
  };
}

/** Short company or ETF detail: `?symbol=AAPL`. Tokenized listings (AAPLX) use the underlying ticker. */
export async function GET(req: Request) {
  const symbol = (new URL(req.url).searchParams.get("symbol") ?? "").toUpperCase();
  if (!/^[A-Z0-9.-]{1,12}$/.test(symbol)) return NextResponse.json({ profile: null, error: "Invalid symbol" }, { status: 400 });
  const stock = (await listStocks().catch(() => [])).find((s) => s.symbol === symbol);
  const ticker = stock?.underlying ?? symbol;
  const profile = ETFS[ticker] ?? (await companyProfile(ticker)) ?? fromListing(symbol, stock?.name ?? symbol);
  return NextResponse.json({ profile });
}
