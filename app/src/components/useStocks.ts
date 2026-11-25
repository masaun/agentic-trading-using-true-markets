"use client";

import { useEffect, useState } from "react";
import type { Stock } from "./types";

/** All selectable Stocks and ETFs, loaded once. */
export function useStocks() {
  const [stocks, setStocks] = useState<Stock[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    fetch("/api/tickers")
      .then((r) => r.json())
      .then((j) => setStocks(j.stocks ?? []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);
  return { stocks, loading };
}
