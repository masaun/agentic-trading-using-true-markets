"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import type { HoldingKind, PortfolioView } from "@/app/api/truemarkets/portfolio";
import AssetLogo from "./AssetLogo";
import { ConnectPrompt, FundsButtons } from "./ConnectButton";
import { History } from "./Panels";
import type { Account } from "./types";
import { REFRESH } from "./useQuotes";
import { useWallet } from "./wallet/WalletContext";
import "./Portfolio.css";

/** Chart ranges, in daily points (a range includes its starting point). */
const RANGES = [
  { id: "1W", points: 8 },
  { id: "1M", points: 31 },
  { id: "All", points: Infinity },
] as const;
type Range = (typeof RANGES)[number]["id"];

const KINDS: { id: HoldingKind; label: string }[] = [
  { id: "cash", label: "Cash" },
  { id: "stock", label: "Stocks" },
  { id: "etf", label: "ETFs" },
  { id: "other", label: "Other" },
];
/** Holdings worth less than this are "dust". */
const DUST = 1;

const money = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD" }));
const percent = (n: number) => `${(Math.abs(n) * 100).toFixed(2)}%`;
const signed = (n: number) => `${n >= 0.005 ? "+" : n <= -0.005 ? "−" : ""}${money(Math.abs(n))}`;
const tone = (n: number) => (n >= 0.005 ? "up" : n <= -0.005 ? "down" : "muted");
const quantity = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 6 });

function ValueChart({ points }: { points: { time: number; value: number }[] }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Area"> | null>(null);

  useEffect(() => {
    if (!box.current) return;
    const dark = !window.matchMedia("(prefers-color-scheme: light)").matches;
    const c = createChart(box.current, {
      autoSize: true,
      layout: { background: { color: "transparent" }, textColor: dark ? "#8b95ab" : "#61708a" },
      grid: { vertLines: { visible: false }, horzLines: { color: dark ? "#1b2233" : "#e8ecf4" } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
      handleScroll: false,
      handleScale: false,
    });
    series.current = c.addAreaSeries({ lineColor: "#4f8cff", topColor: "#4f8cff55", bottomColor: "#4f8cff00", lineWidth: 2, priceLineVisible: false });
    chart.current = c;
    // Scrolling is off, so keep the whole range in view when the width changes.
    c.timeScale().subscribeSizeChange(() => c.timeScale().fitContent());
    return () => c.remove();
  }, []);

  useEffect(() => {
    series.current?.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    chart.current?.timeScale().fitContent();
  }, [points]);

  return <div className="pf-chart" ref={box} />;
}

/** Value over time, allocation, holdings and order history of the connected account. */
export default function Portfolio({ account, onSelect }: {
  account: Account | null; onSelect: (symbol: string) => void;
}) {
  const { fundsVersion } = useWallet();
  const [state, setState] = useState<{ userId: string; view: PortfolioView } | null>(null);
  const [error, setError] = useState("");
  const [range, setRange] = useState<Range>("1M");
  const [tab, setTab] = useState<"balances" | "orders">("balances");
  const [hideDust, setHideDust] = useState(true);
  const userId = account?.userId;
  const wanted = useRef(userId);
  wanted.current = userId;

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const r = await fetch("/api/portfolio");
      const j = await r.json();
      if (wanted.current !== userId) return;
      if (!r.ok) return setError(j.error ?? "Request failed");
      setError("");
      setState({ userId, view: j });
    } catch (e) {
      if (wanted.current === userId) setError((e as Error).message);
    }
  }, [userId]);
  useEffect(() => {
    setError("");
    load();
    const id = setInterval(load, REFRESH);
    return () => clearInterval(id);
  }, [load, fundsVersion]);

  // Never show another account's figures while this one loads.
  const view = userId && state?.userId === userId ? state.view : null;
  const total = view ? view.totalUsd : 0;
  const points = view?.history.slice(-(RANGES.find((r) => r.id === range)!.points)) ?? [];

  let change: { usd: number; pct: number; label: string } | null = null;
  if (view?.source === "simulated" && points.length > 1) {
    const first = points[0];
    const last = points[points.length - 1];
    // Deposits and withdrawals move the value without being profit or loss.
    const netFlow = (last.flow ?? 0) - (first.flow ?? 0);
    const usd = last.value - first.value - netFlow;
    const base = first.value + Math.max(0, netFlow);
    change = { usd, pct: base ? usd / base : 0, label: range === "All" ? "all time" : `past ${range === "1W" ? "week" : "month"}` };
  } else if (view?.change24h) {
    change = { ...view.change24h, label: "past 24 hours" };
  }

  const invested = view && total && view.cashUsd !== null ? Math.max(0, total - view.cashUsd) / total : 0;
  const assets = view?.holdings.filter((h) => h.kind !== "cash") ?? [];
  const byKind = KINDS.map((k) => ({ ...k, value: view?.holdings.filter((h) => h.kind === k.id).reduce((a, h) => a + (h.value ?? 0), 0) ?? 0 }))
    .filter((k) => k.id !== "other" || k.value > 0);
  const allocated = byKind.reduce((a, k) => a + k.value, 0);

  const sorted = [...(view?.holdings ?? [])].sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const rows = sorted.filter((h) => !hideDust || h.kind === "cash" || h.value === undefined || h.value >= DUST);

  const placeholder = (title: string, text: string) => (
    <div className="pf-placeholder">
      {!account ? (
        <>
          <b>{title}</b>
          <span className="note">{text}</span>
          <ConnectPrompt />
        </>
      ) : error ? (
        <>
          <span className="err">Could not load your portfolio: {error}</span>
          <button className="btn ghost" onClick={load}>Retry</button>
        </>
      ) : (
        <span className="muted">Loading…</span>
      )}
    </div>
  );

  return (
    <div className="portfolio">
      <div className="pf-head">
        <h2>Portfolio</h2>
        <FundsButtons />
      </div>
      <div className="pf-top">
        <section aria-label="Account value">
          <div className="pf-value">{view || !account ? money(total) : "—"}</div>
          <div className="pf-line">
            <span className={change ? `pf-change ${tone(change.usd)}` : "pf-change muted"}>
              {change ? <>{signed(change.usd)} ({percent(change.pct)}) <span className="muted">{change.label}</span></> : " "}
            </span>
            <div className="pf-ranges" role="group" aria-label="Chart range">
              {RANGES.map((r) => (
                <button key={r.id} className={range === r.id ? "on" : ""} aria-pressed={range === r.id} disabled={!view} onClick={() => setRange(r.id)}>{r.id}</button>
              ))}
            </div>
          </div>
          {view && points.length > 1 ? (
            <ValueChart points={points} />
          ) : (
            <div className="pf-chart">
              {view ? <div className="pf-placeholder"><span className="muted">Not enough price history to draw a chart.</span></div> : placeholder("Connect a Wallet", "Connect your wallet to view your portfolio")}
            </div>
          )}
          {view && view.historyKind === "holdings" && <div className="note">Chart: today&apos;s holdings valued at past daily closes. It is not your account history.</div>}
        </section>

        <aside className="pf-overview" aria-label="Overview">
          <h3>Overview</h3>
          <p>
            You hold <b>{assets.length ? `${assets.length} position${assets.length > 1 ? "s" : ""}` : "no positions"}</b>, with{" "}
            <b>{Math.round(invested * 100)}%</b> of your equity invested.
          </p>
          <div className="pf-bar" aria-hidden>
            {byKind.filter((k) => k.value > 0).map((k) => <span key={k.id} className={`kind-${k.id}`} style={{ flexGrow: k.value / allocated }} />)}
          </div>
          <ul className="pf-card">
            {byKind.map((k) => (
              <li key={k.id}>
                <span className={`pf-dot kind-${k.id}`} />
                <span className="pf-label">{k.label}</span>
                <span className="muted">{allocated ? percent(k.value / allocated) : ""}</span>
                <b>{view || !account ? money(k.value) : "—"}</b>
              </li>
            ))}
          </ul>
          <dl className="pf-card pf-pnl">
            {([["Unrealized P&L", view?.unrealizedPnl], ["Realized P&L", view?.realizedPnl]] as const).map(([label, v]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className={typeof v === "number" ? tone(v) : "muted"}>{typeof v === "number" ? signed(v) : "—"}</dd>
              </div>
            ))}
          </dl>
        </aside>
      </div>

      <section className="pf-activity">
        <div className="pf-tabs">
          {([["balances", "Balances"], ["orders", "Order History"]] as const).map(([id, label]) => (
            <button key={id} className={tab === id ? "on" : ""} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
          ))}
          <div className="spacer" />
          {tab === "balances" && (
            <label title={`Hide holdings worth less than ${money(DUST)}`}>
              <input type="checkbox" checked={hideDust} onChange={(e) => setHideDust(e.target.checked)} /> Hide Dust
            </label>
          )}
        </div>
        {!account ? (
          placeholder("Connect Wallet Required", tab === "balances" ? "Connect your wallet to view your token balances" : "Connect your wallet to view your orders")
        ) : tab === "orders" ? (
          <div className="pf-scroll"><History account={account} embedded /></div>
        ) : !view ? (
          placeholder("", "")
        ) : (
          <div className="pf-scroll">
            <table className="pf-table">
              <thead>
                <tr><th>Asset</th><th>Quantity</th><th>Price</th><th>Daily Change</th><th>Value</th><th>Allocation</th><th>Unrealized P&amp;L</th></tr>
              </thead>
              <tbody>
                {rows.map((h) => {
                  const tradeable = h.kind === "stock" || h.kind === "etf";
                  const asset = (
                    <>
                      <AssetLogo symbol={h.symbol} icon={h.icon} size={32} />
                      <span className="asset-id">
                        <b>{h.symbol}</b>
                        <span className="asset-sub">{[h.name, h.chain].filter(Boolean).join(" · ")}</span>
                      </span>
                    </>
                  );
                  return (
                    <tr key={`${h.symbol}@${h.chain}`} className={tradeable ? "link-row" : undefined} onClick={tradeable ? () => onSelect(h.symbol) : undefined}>
                      <td>{tradeable ? <button className="pf-asset" title={`Trade ${h.symbol}`}>{asset}</button> : <span className="pf-asset">{asset}</span>}</td>
                      <td>{quantity(h.qty)}</td>
                      <td>{money(h.price)}</td>
                      <td>{h.change === undefined ? <span className="muted">—</span> : <span className={h.change >= 0 ? "up" : "down"}>{h.change >= 0 ? "+" : "−"}{percent(h.change)}</span>}</td>
                      <td>{money(h.value)}</td>
                      <td>{h.value !== undefined && allocated ? percent(h.value / allocated) : <span className="muted">—</span>}</td>
                      <td>
                        {h.unrealizedPnl === undefined ? <span className="muted">—</span> : (
                          <>
                            <span className={tone(h.unrealizedPnl)}>{signed(h.unrealizedPnl)}</span>
                            {h.avgPrice !== undefined && <div className="asset-sub">avg {money(h.avgPrice)}</div>}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 0 && <div className="empty">{view.holdings.length ? "Only dust here. Untick Hide Dust to see it." : "No balances yet."}</div>}
            {rows.length > 0 && assets.length === 0 && <div className="empty">No positions yet. Ask the agent on Trade to buy a stock or ETF.</div>}
          </div>
        )}
      </section>
      {view?.notes.map((n) => <div key={n} className="note">{n}</div>)}
      {view && error && <div className="err">Could not refresh: {error}</div>}
    </div>
  );
}
