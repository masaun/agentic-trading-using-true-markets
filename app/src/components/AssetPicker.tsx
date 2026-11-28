"use client";

import { useEffect, useState } from "react";
import AssetLabels from "./AssetLabels";
import AssetLogo from "./AssetLogo";
import type { Quote, Stock } from "./types";
import { useHoldings, type Position } from "./useHoldings";
import { useQuotes } from "./useQuotes";

const PAGE = 40;

const KINDS = ["Stock", "ETF"] as const;
type Kind = (typeof KINDS)[number];

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const quantity = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 6 });

const HoldingsIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <ellipse cx="12" cy="5" rx="8" ry="3" />
    <path d="M4 5v7c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12v7c0 1.7 3.6 3 8 3s8-1.3 8-3v-7" />
  </svg>
);

const TrendingIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" aria-hidden>
    <path d="M5 20v-5M12 20V10M19 20V4" />
  </svg>
);

function AssetRow({ stock: s, quote, position, selected, onPick }: {
  stock: Stock; quote: Quote | null | undefined; position?: Position; selected: boolean; onPick: (s: string) => void;
}) {
  const held = position && `Holding ${quantity(position.qty)}${position.value === undefined ? "" : ` (${money(position.value)})`}`;
  const sub = [held, s.address && short(s.address)].filter(Boolean).join(" · ");
  return (
    <li>
      <button className={selected ? "asset-row on" : "asset-row"} aria-current={selected} onClick={() => onPick(s.symbol)}>
        <AssetLogo symbol={s.symbol} icon={s.icon} />
        <span className="asset-id">
          <span>
            <b>{s.symbol}</b>{" "}
            <AssetLabels stock={s} />
            <span className="muted">{s.name}</span>
          </span>
          {sub && <span className="asset-sub">{sub}</span>}
        </span>
        <span className="asset-quote">
          {quote ? (
            <>
              <span>${quote.price.toFixed(2)}</span>
              <span className={quote.change >= 0 ? "up" : "down"}>{(quote.change * 100).toFixed(2)}%</span>
            </>
          ) : (
            <span className="muted" title={quote === null ? "No price available" : "Loading price"}>{quote === null ? "—" : "…"}</span>
          )}
        </span>
      </button>
    </li>
  );
}

/** A row of labels that narrows the list to one value; "All" (null) removes the filter. */
function FilterRow<T extends string>({ label, options, value, onChange }: {
  label: string; options: readonly T[]; value: T | null; onChange: (v: T | null) => void;
}) {
  return (
    <div className="chips" role="group" aria-label={label}>
      <span className="filter-name" aria-hidden>{label}</span>
      {[null, ...options].map((o) => (
        <button key={o ?? ""} type="button" className={o === value ? "chip on" : "chip"} aria-pressed={o === value} onClick={() => onChange(o)}>
          {o ?? "All"}
        </button>
      ))}
    </div>
  );
}

/** "Select Asset" dialog: the account's holdings, then every Stock and ETF in trending order, filtered by type and network. */
export default function AssetPicker({ stocks, loading, ranking, selected, onPick, onClose }: {
  stocks: Stock[]; loading: boolean; ranking: string[] | null; selected: string; onPick: (s: string) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [kind, setKind] = useState<Kind | null>(null);
  const [network, setNetwork] = useState<string | null>(null);
  const { connected, positions, failed } = useHoldings();
  const q = query.trim().toUpperCase();
  // Networks come from the catalog, the one with the most listings first.
  const listings = new Map<string, number>();
  for (const s of stocks) for (const c of s.chains) listings.set(c, (listings.get(c) ?? 0) + 1);
  const networks = [...listings.keys()].sort((a, b) => listings.get(b)! - listings.get(a)!);
  const matches = stocks.filter((s) =>
    (!q || s.symbol.includes(q) || s.name?.toUpperCase().includes(q)) &&
    (!kind || s.etf === (kind === "ETF")) &&
    (!network || s.chains.includes(network)));
  const exact = matches.find((s) => s.symbol === q);
  // A ticker typed in full is what Enter picks, even when the filters hide it.
  const typed = stocks.find((s) => s.symbol === q);
  const filtered = !!(kind || network);

  const held = matches
    .filter((s) => positions?.has(s.symbol))
    .sort((a, b) => (positions!.get(b.symbol)!.value ?? -1) - (positions!.get(a.symbol)!.value ?? -1));
  const holdsAny = stocks.some((s) => positions?.has(s.symbol));

  const rank = new Map(ranking?.map((symbol, i) => [symbol, i]));
  const place = (s: Stock) => rank.get(s.symbol) ?? rank.size;
  // An exact ticker match goes first; unranked listings keep their alphabetical order at the end.
  // Without a search, wait for the ranking so that rows do not move under the pointer.
  const ordered = !q && !ranking ? [] : [...matches].sort((a, b) => Number(b === exact) - Number(a === exact) || place(a) - place(b));
  const shown = ordered.slice(0, limit);
  // Prices are loaded only for the rows on screen: the live catalog has thousands of listings.
  const quotes = useQuotes([...held, ...shown].map((s) => s.symbol));
  const unranked = ranking?.length === 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const row = (s: Stock, position?: Position) => (
    <AssetRow key={s.symbol} stock={s} quote={quotes[s.symbol]} position={position} selected={s.symbol === selected} onPick={onPick} />
  );

  let holdingsMessage = "";
  if (!connected) holdingsMessage = "Connect your wallet to see your holdings.";
  else if (failed) holdingsMessage = "Could not load your holdings.";
  else if (!positions || loading) holdingsMessage = "Loading…";
  else if (!held.length) holdingsMessage = holdsAny ? "No matching holdings." : "No stocks or ETFs held yet.";

  let marketsMessage = "";
  if (!shown.length) {
    if (loading || (!q && !ranking)) marketsMessage = "Loading…";
    else if (!stocks.length) marketsMessage = "Could not load the asset list.";
    else if (filtered && (!q || typed)) marketsMessage = "No match for these filters.";
    else marketsMessage = "No match. Press Enter to try it anyway.";
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal asset-modal" role="dialog" aria-modal="true" aria-label="Select Asset">
        <div className="asset-title">
          <h2>Select Asset</h2>
          <button className="close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); const t = (typed ?? held[0] ?? shown[0])?.symbol ?? q; if (t) onPick(t); }}>
          <input
            className="input" autoFocus autoComplete="off" aria-label="Search stocks and ETFs" placeholder="Search by ticker or name"
            value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }}
          />
        </form>
        <div className="asset-filters">
          <FilterRow label="Type" options={KINDS} value={kind} onChange={(v) => { setKind(v); setLimit(PAGE); }} />
          {networks.length > 0 && <FilterRow label="Network" options={networks} value={network} onChange={(v) => { setNetwork(v); setLimit(PAGE); }} />}
        </div>
        <div
          className="asset-list" key={`${q}|${kind}|${network}`}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 200 && limit < ordered.length) setLimit(shown.length + PAGE);
          }}
        >
          <section aria-labelledby="asset-holdings">
            <h3 className="asset-section" id="asset-holdings"><HoldingsIcon />Your Holdings</h3>
            {holdingsMessage ? <div className="asset-message">{holdingsMessage}</div> : <ul>{held.map((s) => row(s, positions!.get(s.symbol)))}</ul>}
          </section>
          <section aria-labelledby="asset-markets">
            <h3 className="asset-section" id="asset-markets">
              <TrendingIcon />{unranked ? "Equities Markets" : "Trending Equities Markets"}
              <span title={unranked ? undefined : "Circulating supply of the priced token × price. Not the company's market cap."}>
                {unranked ? "Trending order unavailable · A–Z" : "Sorted by token value"}
              </span>
            </h3>
            {marketsMessage ? <div className="asset-message">{marketsMessage}</div> : <ul>{shown.map((s) => row(s))}</ul>}
          </section>
        </div>
      </div>
    </div>
  );
}
