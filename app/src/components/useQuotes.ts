"use client";

import { useEffect, useRef, useState } from "react";
import type { Quote } from "./types";

const BATCH = 40;
export const REFRESH = 60_000;
const RETRY = 15_000;

/** Prices for the given symbols, refreshed every minute while they stay wanted.
 *  `undefined` = not loaded yet, `null` = the Market Data API has no price for the ticker. */
export function useQuotes(symbols: string[]) {
  const [quotes, setQuotes] = useState<Record<string, Quote | null>>({});
  const due = useRef(new Map<string, number>());
  const [tick, setTick] = useState(0);
  const wanted = symbols.join(",");

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), RETRY);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const now = Date.now();
    const stale = [...new Set(wanted.split(","))].filter((s) => s && (due.current.get(s) ?? 0) <= now);
    for (let i = 0; i < stale.length; i += BATCH) {
      const batch = stale.slice(i, i + BATCH);
      batch.forEach((s) => due.current.set(s, now + REFRESH));
      fetch(`/api/quotes?symbols=${encodeURIComponent(batch.join(","))}`)
        .then(async (r) => {
          if (!r.ok) throw new Error();
          const j = await r.json();
          setQuotes((old) => ({ ...old, ...Object.fromEntries(batch.map((s) => [s, j.quotes[s] ?? null])) }));
        })
        // Keep what is on screen and try again shortly.
        .catch(() => batch.forEach((s) => due.current.set(s, Date.now() + RETRY)));
    }
  }, [wanted, tick]);

  return quotes;
}
