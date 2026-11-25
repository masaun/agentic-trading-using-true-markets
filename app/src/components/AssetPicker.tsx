"use client";

import { useEffect, useState } from "react";
import AssetLogo from "./AssetLogo";
import type { Stock } from "./types";
import { useQuotes } from "./useQuotes";

const PAGE = 40;

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** "Select Asset" dialog: Stocks and ETFs with logo, price and daily change. */
export default function AssetPicker({ stocks, loading, selected, onPick, onClose }: {
  stocks: Stock[]; loading: boolean; selected: string; onPick: (s: string) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const q = query.trim().toUpperCase();
  const matches = q ? stocks.filter((s) => s.symbol.includes(q) || s.name?.toUpperCase().includes(q)) : stocks;
  // An exact ticker match goes first so that Enter picks it.
  const ordered = q ? [...matches].sort((a, b) => Number(b.symbol === q) - Number(a.symbol === q)) : matches;
  const shown = ordered.slice(0, limit);
  // Prices are loaded only for the rows on screen: the live catalog has thousands of listings.
  const quotes = useQuotes(shown.map((s) => s.symbol));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal asset-modal" role="dialog" aria-modal="true" aria-label="Select Asset">
        <div className="asset-title">
          <h2>Select Asset</h2>
          <button className="close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); const t = ordered[0]?.symbol ?? q; if (t) onPick(t); }}>
          <input
            className="input" autoFocus autoComplete="off" aria-label="Search stocks and ETFs" placeholder="Search by ticker or name"
            value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }}
          />
        </form>
        <ul
          className="asset-list" key={q}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 200 && limit < ordered.length) setLimit(shown.length + PAGE);
          }}
        >
          {shown.length === 0 && <li className="empty">{loading ? "Loading…" : stocks.length ? "No match. Press Enter to try it anyway." : "Could not load the asset list."}</li>}
          {shown.map((s) => {
            const quote = quotes[s.symbol];
            return (
              <li key={s.symbol}>
                <button className={s.symbol === selected ? "asset-row on" : "asset-row"} aria-current={s.symbol === selected} onClick={() => onPick(s.symbol)}>
                  <AssetLogo symbol={s.symbol} icon={s.icon} />
                  <span className="asset-id">
                    <span><b>{s.symbol}</b> <span className="muted">{s.name}</span></span>
                    {s.address && <span className="asset-sub">{short(s.address)}</span>}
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
          })}
        </ul>
      </div>
    </div>
  );
}
