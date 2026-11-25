import type { NewsItem } from "@/components/types";

/** Public per-ticker headline feed. Only the ticker is sent. */
const FEED = "https://feeds.finance.yahoo.com/rss/2.0/headline";
const TTL = 5 * 60_000;
const LIMIT = 12;

const cache = new Map<string, { items: NewsItem[]; exp: number }>();

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, e: string) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? match;
    const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

function field(item: string, tag: string) {
  const raw = item.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? "";
  return decode(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).replace(/<[^>]*>/g, "").trim();
}

function parse(xml: string): NewsItem[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const title = field(item, "title");
    const url = field(item, "link");
    const at = Date.parse(field(item, "pubDate"));
    if (!title || !/^https?:\/\//i.test(url) || Number.isNaN(at)) return [];
    const source = new URL(url).hostname.replace(/^www\./, "");
    return [{ title, url, source, summary: field(item, "description").slice(0, 280), at }];
  });
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Newest first, with stories that name the ticker or company ahead of general market stories. */
function rank(items: NewsItem[], ticker: string, name?: string) {
  const byTicker = new RegExp(`\\b${escape(ticker)}\\b`);
  const company = name?.split(/[\s,]+/)[0];
  const byName = company && company.length > 2 ? new RegExp(`\\b${escape(company)}\\b`, "i") : null;
  const score = (n: NewsItem) => {
    const text = `${n.title} ${n.summary}`;
    return byTicker.test(text) || byName?.test(text) ? 1 : 0;
  };
  return [...items].sort((a, b) => score(b) - score(a) || b.at - a.at);
}

export async function tickerNews(ticker: string, name?: string): Promise<NewsItem[]> {
  const hit = cache.get(ticker);
  if (hit && hit.exp > Date.now()) return hit.items;
  const res = await fetch(`${FEED}?s=${encodeURIComponent(ticker)}&region=US&lang=en-US`, {
    headers: { "User-Agent": "agentic-trading-app" },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`News feed: HTTP ${res.status}`);
  const items = rank(parse(await res.text()), ticker, name).slice(0, LIMIT);
  cache.set(ticker, { items, exp: Date.now() + TTL });
  return items;
}
