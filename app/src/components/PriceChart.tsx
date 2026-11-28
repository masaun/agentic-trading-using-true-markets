"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createChart, type IChartApi, type ISeriesApi } from "lightweight-charts";
import AssetLabels from "./AssetLabels";
import AssetLogo from "./AssetLogo";
import AssetPicker from "./AssetPicker";
import { DEFAULT_PERIOD, PERIODS, periodOf, type PeriodId } from "./periods";
import type { Quote, Stock } from "./types";
import { REFRESH } from "./useQuotes";
import { useTrending } from "./useTrending";

export default function PriceChart({ symbol, onSymbol, stocks, loading }: {
  symbol: string; onSymbol: (s: string) => void; stocks: Stock[]; loading: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Area"> | null>(null);
  const [periodId, setPeriodId] = useState<PeriodId>(DEFAULT_PERIOD);
  const period = periodOf(periodId);
  const [last, setLast] = useState<{ symbol: string; quote?: Quote } | null>(null);
  /** What the series on screen is; stale until its key matches the selection. */
  const [view, setView] = useState<{ key: string; status: "ok" | "empty" | "error"; noData?: boolean } | null>(null);
  const key = `${symbol}:${periodId}`;
  const status = view?.key === key ? view.status : "loading";
  const quote = last?.symbol === symbol ? last.quote : undefined;
  const [open, setOpen] = useState(false);
  // Loaded with the chart so that the asset list is already ordered when it opens.
  const ranking = useTrending(open);
  const close = useCallback(() => setOpen(false), []);
  const pick = (t: string) => { onSymbol(t); setOpen(false); };
  const stock = stocks.find((s) => s.symbol === symbol);

  useEffect(() => {
    if (!box.current) return;
    const dark = !window.matchMedia("(prefers-color-scheme: light)").matches;
    const c = createChart(box.current, {
      autoSize: true,
      layout: { background: { color: "transparent" }, textColor: dark ? "#8b95ab" : "#61708a" },
      grid: { vertLines: { color: dark ? "#1b2233" : "#e8ecf4" }, horzLines: { color: dark ? "#1b2233" : "#e8ecf4" } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
    });
    series.current = c.addAreaSeries({ lineColor: "#4f8cff", topColor: "#4f8cff55", bottomColor: "#4f8cff00", lineWidth: 2 });
    chart.current = c;
    return () => c.remove();
  }, []);

  useEffect(() => {
    let off = false;
    const { step } = periodOf(periodId);
    // Never leave another asset's or period's line on screen while loading.
    series.current?.setData([]);
    chart.current?.applyOptions({ timeScale: { timeVisible: step < 86400, secondsVisible: false } });
    const load = (first: boolean) =>
      fetch(`/api/prices?symbol=${encodeURIComponent(symbol)}&period=${periodId}`)
        .then(async (r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const j = await r.json();
          if (off || !series.current) return;
          series.current.setData(j.data);
          if (first) chart.current?.timeScale().fitContent();
          setLast({ symbol, quote: j.quote });
          setView({ key: `${symbol}:${periodId}`, status: j.data.length ? "ok" : "empty", noData: !!j.noData });
        })
        // A failed refresh keeps what is on screen.
        .catch(() => { if (!off && first) setView({ key: `${symbol}:${periodId}`, status: "error" }); });
    load(true);
    // Stay in step with the ticker tape; a refresh keeps the user's zoom.
    const id = setInterval(() => load(false), REFRESH);
    return () => { off = true; clearInterval(id); };
  }, [symbol, periodId]);

  return (
    <>
      <div className="chart-head">
        <button className="asset-button" onClick={() => setOpen(true)} aria-haspopup="dialog" title="Select asset">
          <AssetLogo symbol={symbol} icon={stock?.icon} size={32} />
          <span className="asset-id">
            <span className="sym">
              {symbol}
              {stock && <AssetLabels stock={stock} />}
              <span className="caret" aria-hidden>▾</span>
            </span>
            {stock?.name && <span className="asset-sub">{stock.name}</span>}
          </span>
        </button>
        {quote && (
          <>
            <span className="px">${quote.price.toFixed(2)}</span>
            <span style={{ color: quote.change >= 0 ? "var(--ok)" : "var(--bad)" }} title="Change from the previous daily close">{(quote.change * 100).toFixed(2)}%</span>
          </>
        )}
      </div>
      {open && <AssetPicker stocks={stocks} loading={loading} ranking={ranking} selected={symbol} onPick={pick} onClose={close} />}
      <div className="chart-card">
        <div className="period-bar" role="group" aria-label="Chart period">
          {PERIODS.map((p) => (
            <button key={p.id} className={p.id === periodId ? "on" : ""} aria-pressed={p.id === periodId} onClick={() => setPeriodId(p.id)}>{p.label}</button>
          ))}
        </div>
        <div className="chart-area">
          <div className="chart-box" ref={box} />
          {status !== "ok" && (
            <div className="chart-message" role="status">
              {status === "loading" && "Loading prices…"}
              {status === "empty" && (view?.noData ? "No True Markets market data for this ticker." : `No price data for the ${period.past}. Try a longer period.`)}
              {status === "error" && "Prices are unavailable right now."}
            </div>
          )}
        </div>
      </div>
      <div className="note">
        {`${period.every} prices from the True Markets Market Data API${period.step < 86400 ? " (times in UTC)" : ""}. The executed price comes from the order quote.`}
      </div>
    </>
  );
}
