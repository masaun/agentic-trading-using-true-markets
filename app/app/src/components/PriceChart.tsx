"use client";

import { useEffect, useRef, useState } from "react";
import { createChart, type IChartApi, type ISeriesApi } from "lightweight-charts";

const QUICK = ["AAPL", "TSLA", "NVDA", "MSFT", "SPY", "QQQ"];

export default function PriceChart({ symbol, onSymbol }: { symbol: string; onSymbol: (s: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Area"> | null>(null);
  const [draft, setDraft] = useState(symbol);
  const [last, setLast] = useState<{ px: number; chg: number } | null>(null);
  const [indicative, setIndicative] = useState(false);

  useEffect(() => { setDraft(symbol); }, [symbol]);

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
    fetch(`/api/prices?symbol=${encodeURIComponent(symbol)}`)
      .then((r) => r.json())
      .then((j) => {
        if (off || !series.current) return;
        setIndicative(!!j.indicative);
        series.current.setData(j.data);
        chart.current?.timeScale().fitContent();
        const n = j.data.length;
        setLast({ px: j.data[n - 1].value, chg: j.data[n - 1].value / j.data[n - 2].value - 1 });
      });
    return () => { off = true; };
  }, [symbol]);

  return (
    <>
      <div className="chart-head">
        <span className="sym">{symbol}</span>
        {last && (
          <>
            <span className="px">${last.px.toFixed(2)}</span>
            <span style={{ color: last.chg >= 0 ? "var(--ok)" : "var(--bad)" }}>{(last.chg * 100).toFixed(2)}%</span>
          </>
        )}
        <div className="spacer" />
        <form onSubmit={(e) => { e.preventDefault(); if (draft.trim()) onSymbol(draft.trim().toUpperCase()); }}>
          <input className="input" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Ticker symbol" placeholder="Ticker" />
        </form>
      </div>
      <div className="chips">{QUICK.map((q) => <button key={q} className="chip" onClick={() => onSymbol(q)}>{q}</button>)}</div>
      <div className="chart-box" ref={box} />
      <div className="note">
        {indicative
          ? "No True Markets market data for this ticker — showing an indicative simulated series. The executed price comes from the order quote."
          : "Daily closes from the True Markets Market Data API. The executed price comes from the order quote."}
      </div>
    </>
  );
}
