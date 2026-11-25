"use client";

import { useEffect, useState } from "react";
import AssetLogo from "./AssetLogo";
import type { NewsItem } from "./types";

function age(at: number) {
  const min = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (min < 60) return `${min}m`;
  return min < 1440 ? `${Math.floor(min / 60)}h` : `${Math.floor(min / 1440)}d`;
}

/** Recent headlines for the selected Stock or ETF. */
export default function NewsPanel({ symbol, icon }: { symbol: string; icon?: string }) {
  const [state, setState] = useState<{ symbol: string; news: NewsItem[]; failed: boolean } | null>(null);

  useEffect(() => {
    let off = false;
    fetch(`/api/news?symbol=${encodeURIComponent(symbol)}`)
      .then(async (r) => {
        const j = await r.json();
        if (!off) setState({ symbol, news: j.news ?? [], failed: !r.ok });
      })
      .catch(() => { if (!off) setState({ symbol, news: [], failed: true }); });
    return () => { off = true; };
  }, [symbol]);

  // Never show the previous ticker's headlines while the new ones load.
  const current = state?.symbol === symbol ? state : null;

  return (
    <section className="news" aria-label={`${symbol} news`}>
      <div className="news-head"><h2>{symbol} News</h2><span className="muted">via Yahoo Finance</span></div>
      <ul key={symbol}>
        {!current && <li className="empty">Loading news…</li>}
        {current && current.news.length === 0 && <li className="empty">{current.failed ? "News is unavailable right now." : `No recent news for ${symbol}.`}</li>}
        {current?.news.map((n) => (
          <li key={n.url}>
            <a href={n.url} target="_blank" rel="noreferrer noopener">
              <AssetLogo symbol={symbol} icon={icon} size={36} />
              <span className="news-body">
                <span className="news-title">{n.title}</span>
                {n.summary && <span className="news-summary">{n.summary}</span>}
                <span className="news-source">{n.source}</span>
              </span>
              <time className="muted" dateTime={new Date(n.at).toISOString()}>{age(n.at)}</time>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
