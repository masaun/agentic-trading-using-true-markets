"use client";

import { useEffect, useRef, useState } from "react";

/** Symbols in trending order: `null` while loading, empty when the order is unavailable.
 *  Loaded once; a failed load is tried again whenever `retry` changes. */
export function useTrending(retry: unknown) {
  const [ranking, setRanking] = useState<string[] | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current) return;
    fetch("/api/trending")
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const j = await r.json();
        loaded.current = true;
        setRanking(j.symbols);
      })
      .catch(() => setRanking((old) => old ?? []));
  }, [retry]);

  return ranking;
}
