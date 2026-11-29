"use client";

import { useEffect, useState } from "react";
import type { TokenBalance } from "@/components/types";
import { REFRESH } from "@/components/useQuotes";
import { equityOf } from "./WalletCards";
import { api, useWallet } from "./WalletContext";

/** USD total across the True Markets wallets, refreshed every minute and after a deposit or withdrawal.
 *  Key it by account, so that one account's total is never shown for another. */
export default function TotalBalance() {
  const { fundsVersion } = useWallet();
  const [balances, setBalances] = useState<TokenBalance[]>();
  const [err, setErr] = useState("");

  useEffect(() => {
    let stale = false;
    const load = () => api<{ balances: TokenBalance[] }>("/api/balances").then(
      (r) => { if (!stale) { setBalances(r.balances); setErr(""); } },
      (e: Error) => { if (!stale) setErr(e.message); },
    );
    load();
    const id = setInterval(load, REFRESH);
    return () => { stale = true; clearInterval(id); };
  }, [fundsVersion]);

  // Exchange and unrecognised venues are not True Markets wallets.
  const rows = balances?.filter((b) => b.wallet !== "other");
  const unpriced = rows?.filter((b) => b.value === undefined).map((b) => b.symbol) ?? [];
  const title = err
    ? `${balances ? "Could not refresh balances" : "Could not load balances"}: ${err}`
    : unpriced.length ? `Excludes ${unpriced.join(", ")}: no price.` : "Total value of your True Markets wallets";

  return (
    <div className="topbar-balance" title={title}>
      <span className="note">Total balance of your True Markets wallet{err && balances ? " (not updated)" : ""}</span>
      <b>{equityOf(rows)}</b>
    </div>
  );
}
