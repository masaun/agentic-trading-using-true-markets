"use client";

import { useEffect, useState } from "react";
import type { Profile } from "./types";

/** Short company or ETF detail for the selected asset. */
export default function AssetInfo({ symbol }: { symbol: string }) {
  const [state, setState] = useState<{ symbol: string; profile: Profile | null; failed: boolean } | null>(null);
  const [expanded, setExpanded] = useState("");

  useEffect(() => {
    let off = false;
    fetch(`/api/profile?symbol=${encodeURIComponent(symbol)}`)
      .then(async (r) => {
        const j = await r.json();
        if (!off) setState({ symbol, profile: j.profile ?? null, failed: !r.ok });
      })
      .catch(() => { if (!off) setState({ symbol, profile: null, failed: true }); });
    return () => { off = true; };
  }, [symbol]);

  // Never show the previous asset's detail while the new one loads.
  const current = state?.symbol === symbol ? state : null;
  const p = current?.profile;
  const open = expanded === symbol;

  return (
    <section className="card about" aria-label={`About ${symbol}`}>
      <div className="about-head">
        <h2>About {p?.name ?? symbol}</h2>
        {p?.kind && <span className="pill">{p.kind}</span>}
      </div>
      {!current && <div className="muted">Loading details…</div>}
      {current && !p && <div className="muted">{current.failed ? "Details are unavailable right now." : `No description available for ${symbol}.`}</div>}
      {p && (
        <>
          <p className={open ? "" : "clamp"}>{p.description}</p>
          {p.description.length > 220 && (
            <button className="link" aria-expanded={open} onClick={() => setExpanded(open ? "" : symbol)}>{open ? "Show less" : "Show more"}</button>
          )}
          {p.facts.length > 0 && (
            <dl>
              {p.facts.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
            </dl>
          )}
          {p.website && <a className="site" href={p.website} target="_blank" rel="noreferrer noopener">Website ↗</a>}
          <div className="about-source">
            Source: {p.source.url ? <a href={p.source.url} target="_blank" rel="noreferrer noopener">{p.source.label}</a> : p.source.label}
          </div>
        </>
      )}
    </section>
  );
}
