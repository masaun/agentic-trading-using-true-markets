"use client";

import { useCallback, useEffect, useState } from "react";
import AssetLabels from "./AssetLabels";
import AssetLogo from "./AssetLogo";
import type { Market } from "@/app/api/truemarkets/markets";
import "./Discover.css";

const FAVORITES_KEY = "tm_favorites";
const PAGE_SIZES = [10, 25, 50];
const FILTERS = [
  { id: "favorites", label: "★ Favorites" },
  { id: "all", label: "All" },
  { id: "stocks", label: "Stocks" },
  { id: "etfs", label: "ETFs" },
] as const;

type Filter = (typeof FILTERS)[number]["id"];
type SortKey = "symbol" | "price" | "change" | "value";
type Sort = { key: SortKey; desc: boolean };

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const compact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });
const percent = (n: number) => `${(Math.abs(n) * 100).toFixed(2)}%`;
const sign = (n: number) => (n >= 0 ? "+" : "−");

/** Rows without a value for the sort column stay last in both directions. */
function compare({ key, desc }: Sort) {
  return (a: Market, b: Market) => {
    const x = a[key], y = b[key];
    if (x === undefined || y === undefined) return Number(x === undefined) - Number(y === undefined) || a.symbol.localeCompare(b.symbol);
    const order = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
    return (desc ? -order : order) || a.symbol.localeCompare(b.symbol);
  };
}

/** Page numbers to offer: the ends, the neighbours of the current page, and gaps (0). */
function pageList(page: number, pages: number) {
  const wanted = [...new Set([1, page - 1, page, page + 1, pages])].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
  return wanted.flatMap((p, i) => (i && p - wanted[i - 1] > 1 ? [0, p] : [p]));
}

function Sparkline({ values }: { values: number[] }) {
  const w = 96, h = 28, pad = 2;
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  const points = values
    .map((v, i) => {
      const x = pad + (i / (values.length - 1)) * (w - 2 * pad);
      const y = range ? h - pad - ((v - min) / range) * (h - 2 * pad) : h / 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const change = values[values.length - 1] / values[0] - 1;
  const label = `7-day change ${sign(change)}${percent(change)}`;
  return (
    <svg className={`spark ${change >= 0 ? "up" : "down"}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      <title>{label}</title>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** "Discover Markets": every Stock and ETF, searchable, filterable and sortable. Picking a row opens it on Trade. */
export default function Discover({ onSelect }: { onSelect: (symbol: string) => void }) {
  const [data, setData] = useState<{ markets: Market[]; complete: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>({ key: "value", desc: true });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(PAGE_SIZES[0]);
  const [favorites, setFavorites] = useState<string[]>([]);

  const load = useCallback(() => {
    setFailed(false);
    fetch("/api/markets")
      .then(async (r) => {
        if (!r.ok) throw new Error();
        setData(await r.json());
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "[]");
      if (Array.isArray(saved)) setFavorites(saved);
    } catch {
      /* storage blocked or corrupt: start with none */
    }
  }, []);

  const toggleFavorite = (symbol: string) => {
    const next = favorites.includes(symbol) ? favorites.filter((s) => s !== symbol) : [...favorites, symbol];
    setFavorites(next);
    try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(next)); } catch { /* kept for this visit only */ }
  };

  const sortBy = (key: SortKey) => {
    setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "symbol" }));
    setPage(1);
  };

  const q = query.trim().toLowerCase();
  const matches = (data?.markets ?? [])
    .filter((m) => filter === "all" || (filter === "favorites" ? favorites.includes(m.symbol) : !!m.etf === (filter === "etfs")))
    .filter((m) => !q || [m.symbol, m.name, m.address].some((f) => f?.toLowerCase().includes(q)))
    .sort(compare(sort));
  const pages = Math.max(1, Math.ceil(matches.length / size));
  const current = Math.min(page, pages);
  const rows = matches.slice((current - 1) * size, current * size);

  const header = (key: SortKey, label: string, title?: string) => (
    <th className={key === "symbol" ? undefined : "num"} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined}>
      <button className="sort" onClick={() => sortBy(key)} title={title}>
        {label}<span aria-hidden>{sort.key === key ? (sort.desc ? " ↓" : " ↑") : ""}</span>
      </button>
    </th>
  );

  let empty = "";
  if (!data) empty = failed ? "Could not load markets." : "Loading markets…";
  else if (!matches.length) {
    if (!data.markets.length) empty = "No markets are available.";
    else if (filter === "favorites" && !q) empty = "No favorites yet. Select ☆ next to a market to add it.";
    else empty = "No markets match.";
  }

  return (
    <div className="discover">
      <h2>Discover Markets</h2>
      <input
        className="input discover-search" type="search" autoComplete="off" aria-label="Search markets"
        placeholder="Search any stock or ETF by name, ticker, or contract address"
        value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }}
      />
      <div className="filters" role="group" aria-label="Filter markets">
        {FILTERS.map((f) => (
          <button key={f.id} className={`filter ${filter === f.id ? "on" : ""}`} aria-pressed={filter === f.id} onClick={() => { setFilter(f.id); setPage(1); }}>
            {f.label}
          </button>
        ))}
      </div>
      {data && !data.complete && <div className="note">Some market data could not be loaded. <button className="link" onClick={load}>Retry</button></div>}
      <div className="table-scroll">
        <table className="markets">
          <thead>
            <tr>
              {header("symbol", "Name")}
              {header("price", "Price", "Latest daily close")}
              {header("change", "Daily Change", "Against the previous daily close")}
              {header("value", "Token Value", "Circulating supply of the priced token × price. Not the company's market cap.")}
              <th className="num">Last 7 Days</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const favorite = favorites.includes(m.symbol);
              return (
                <tr key={m.symbol} onClick={() => onSelect(m.symbol)}>
                  <td>
                    <div className="market-name">
                      <button
                        className={`star ${favorite ? "on" : ""}`} aria-pressed={favorite} aria-label={`Favorite ${m.symbol}`}
                        onClick={(e) => { e.stopPropagation(); toggleFavorite(m.symbol); }}
                      >
                        {favorite ? "★" : "☆"}
                      </button>
                      <button className="market-open" title={`Trade ${m.symbol}`}>
                        <AssetLogo symbol={m.symbol} icon={m.icon} size={32} />
                        <span className="asset-id">
                          <span><b>{m.symbol}</b>{" "}<AssetLabels stock={m} /></span>
                          <span className="asset-sub">{m.name}</span>
                        </span>
                      </button>
                    </div>
                  </td>
                  <td className="num">{m.price === undefined ? <span className="muted">—</span> : money(m.price)}</td>
                  <td className="num">
                    {m.price === undefined || m.change === undefined ? <span className="muted">—</span> : (
                      <span className={m.change >= 0 ? "up" : "down"}>
                        {sign(m.change)}{money(Math.abs(m.price - m.price / (1 + m.change)))} ({percent(m.change)})
                      </span>
                    )}
                  </td>
                  <td className="num">{m.value === undefined ? <span className="muted">—</span> : compact.format(m.value)}</td>
                  <td className="num">{m.trend ? <Sparkline values={m.trend} /> : <span className="muted">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {empty && <div className="empty">{empty} {!data && failed && <button className="link" onClick={load}>Retry</button>}</div>}
      </div>
      {matches.length > 0 && (
        <div className="pager">
          <span className="note">Showing {(current - 1) * size + 1} - {(current - 1) * size + rows.length} out of {matches.length}</span>
          <nav aria-label="Pages">
            <button disabled={current === 1} onClick={() => setPage(current - 1)} aria-label="Previous page">‹</button>
            {pageList(current, pages).map((p, i) => p ? (
              <button key={p} className={p === current ? "on" : ""} aria-current={p === current ? "page" : undefined} onClick={() => setPage(p)}>{p}</button>
            ) : <span key={`gap-${i}`} className="muted">…</span>)}
            <button disabled={current === pages} onClick={() => setPage(current + 1)} aria-label="Next page">›</button>
          </nav>
          <label className="note">
            Show{" "}
            <select value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(1); }}>
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="note">Daily closes and token supply from True Markets. Token Value is the priced token&apos;s circulating supply × price, not the company&apos;s market cap. ETFs are identified by name.</div>
    </div>
  );
}
