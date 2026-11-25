import type { Profile } from "@/components/types";

/** Company profiles from Wikipedia (summary) and Wikidata (facts). Only a ticker or article id is sent. */
const HEADERS = { "User-Agent": "agentic-trading-app/0.1" };
const TTL = 24 * 60 * 60_000;
const RETRY = 5 * 60_000;
/** A summary without its facts (usually a rate limit) is retried sooner. */
const RETRY_FACTS = 60_000;

interface Article {
  id: string;
  title: string;
}

/** Known tickers skip the query service, which rate-limits anonymous clients heavily. */
const KNOWN: Record<string, Article> = {
  AAPL: { id: "Q312", title: "Apple Inc." },
  AMZN: { id: "Q3884", title: "Amazon (company)" },
  ANT: { id: "Q116758847", title: "Anthropic" },
  GOOGL: { id: "Q20800404", title: "Alphabet Inc." },
  META: { id: "Q380", title: "Meta Platforms" },
  MSFT: { id: "Q2283", title: "Microsoft" },
  NVDA: { id: "Q182477", title: "Nvidia" },
  SPCX: { id: "Q193701", title: "SpaceX" },
  TSLA: { id: "Q478214", title: "Tesla, Inc." },
};

const cache = new Map<string, { profile: Profile | null; exp: number }>();

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { ...HEADERS, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Wikimedia: HTTP ${res.status}`);
  return res.json();
}

/** Finds the Wikidata item currently listed under the ticker on a U.S. exchange. */
async function findArticle(ticker: string): Promise<Article | null> {
  const query = `SELECT ?item ?title WHERE {
    VALUES ?exchange { "Nasdaq"@en "New York Stock Exchange"@en "NYSE Arca"@en }
    ?listing pq:P249 "${ticker}"; ps:P414 ?ex. ?item p:P414 ?listing. ?ex rdfs:label ?exchange.
    FILTER NOT EXISTS { ?listing pq:P582 ?delisted }
    ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?title.
  } LIMIT 1`;
  const j = await getJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`);
  const row = j.results?.bindings?.[0];
  return row ? { id: row.item.value.split("/").pop(), title: row.title.value } : null;
}

/** Current values of a property: preferred ones if marked, never deprecated or ended ones. */
function current(claims: any, property: string): any[] {
  const live = (claims?.[property] ?? []).filter((c: any) => c.rank !== "deprecated" && !c.qualifiers?.P582 && c.mainsnak.datavalue);
  const preferred = live.filter((c: any) => c.rank === "preferred");
  return (preferred.length ? preferred : live).map((c: any) => c.mainsnak.datavalue.value);
}

async function facts(id: string) {
  const api = "https://www.wikidata.org/w/api.php?format=json&action=wbgetentities";
  const claims = (await getJson(`${api}&props=claims&ids=${id}`)).entities?.[id]?.claims;
  const rows = [
    { label: "CEO", ids: current(claims, "P169").slice(0, 2) },
    { label: "Headquarters", ids: current(claims, "P159").slice(0, 1) },
    { label: "Industry", ids: current(claims, "P452").slice(0, 3) },
  ].map((r) => ({ label: r.label, ids: r.ids.map((v) => v.id as string) }));
  const ids = rows.flatMap((r) => r.ids);
  const entities = ids.length ? (await getJson(`${api}&props=labels&languages=en%7Cmul&ids=${ids.join("%7C")}`)).entities : {};
  const label = (i: string): string | undefined => (entities?.[i]?.labels?.en ?? entities?.[i]?.labels?.mul)?.value;

  const founded = current(claims, "P571")[0]?.time?.match(/\d{4}/)?.[0];
  // Several official sites are usually regional variants: the shortest address is the main one.
  const website = current(claims, "P856").filter((u: string) => u.startsWith("https://")).sort((a: string, b: string) => a.length - b.length)[0];
  /** "software industry" -> "Software"; names of people and places stay as they are. */
  const tidy = (s: string) => s.replace(/ industry$/, "").replace(/^./, (c) => c.toUpperCase());
  const list = rows.map((r) => ({ label: r.label, value: r.ids.flatMap((i) => label(i) ?? []).map(tidy).join(", ") }));
  if (founded) list.splice(1, 0, { label: "Founded", value: founded });
  return { facts: list.filter((f) => f.value), website: website as string | undefined };
}

async function load(ticker: string): Promise<{ profile: Profile | null; complete: boolean }> {
  const article = KNOWN[ticker] ?? (await findArticle(ticker));
  if (!article) return { profile: null, complete: true };
  const slug = encodeURIComponent(article.title.replace(/ /g, "_"));
  const [summary, details] = await Promise.allSettled([
    getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`),
    facts(article.id),
  ]);
  if (summary.status === "rejected" || !summary.value.extract) throw new Error("Wikipedia summary unavailable");
  const found = details.status === "fulfilled" ? details.value : { facts: [], website: undefined };
  return {
    complete: details.status === "fulfilled",
    profile: {
      name: article.title,
      kind: "Stock",
      description: summary.value.extract,
      ...found,
      source: { label: "Wikipedia (CC BY-SA 4.0) and Wikidata", url: `https://en.wikipedia.org/wiki/${slug}` },
    },
  };
}

export async function companyProfile(ticker: string): Promise<Profile | null> {
  const hit = cache.get(ticker);
  if (hit && hit.exp > Date.now()) return hit.profile;
  try {
    const { profile, complete } = await load(ticker);
    cache.set(ticker, { profile, exp: Date.now() + (complete ? TTL : RETRY_FACTS) });
    return profile;
  } catch {
    // Keep serving an older copy, and wait before asking again.
    const profile = hit?.profile ?? null;
    cache.set(ticker, { profile, exp: Date.now() + RETRY });
    return profile;
  }
}
