"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LoanRecord, OrderRecord } from "@/app/api/truemarkets/store";
import { StatusBadge, TxLinks } from "./Transaction";
import type { Account } from "./types";
import { REFRESH } from "./useQuotes";
import { api } from "./wallet/WalletContext";

export type HistoryTab = "trading" | "lending";
export const HISTORY_TABS: { id: HistoryTab; label: string; hint: string }[] = [
  { id: "trading", label: "Trading Order History", hint: "Orders via True Markets, from the True Markets gateway wallet" },
  { id: "lending", label: "Lending / Borrowing History", hint: "Aave V4 (Coinbase bStock market) on Base, from the connected wallet" },
];

/** The two histories: trading orders (gateway wallet) and lending / borrowing (connected wallet).
 *  `embedded` leaves out the heading, for use inside another page. */
export function History({ account, embedded }: { account: Account | null; embedded?: boolean }) {
  const [tab, setTab] = useState<HistoryTab>("trading");
  return (
    <>
      {!embedded && <h2>History</h2>}
      <div className="pf-tabs">
        {HISTORY_TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "on" : ""} aria-pressed={tab === t.id} title={t.hint} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>
      {tab === "trading" ? <TradingHistory account={account} /> : <LendingHistory account={account} />}
    </>
  );
}

/** Orders placed by this account, refreshed so that pending ones gain their status and transaction hash. */
export function TradingHistory({ account }: { account: Account | null }) {
  const [state, setState] = useState<{ userId: string; orders: OrderRecord[] } | null>(null);
  const [error, setError] = useState("");
  const userId = account?.userId;
  const wanted = useRef(userId);
  wanted.current = userId;

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const { orders } = await api<{ orders: OrderRecord[] }>("/api/orders");
      if (wanted.current !== userId) return;
      setError("");
      setState({ userId, orders });
    } catch (e) {
      if (wanted.current === userId) setError((e as Error).message);
    }
  }, [userId]);
  useEffect(() => {
    setError("");
    load();
    const id = setInterval(load, REFRESH);
    return () => clearInterval(id);
  }, [load]);

  if (!account) return <div className="empty">Connect your wallet to see order history.</div>;
  // Never show another account's orders while this one loads.
  const orders = state?.userId === userId ? state?.orders : undefined;
  return (
    <>
      {error && (
        <div role="alert">
          <span className="err">Could not {orders ? "refresh" : "load"} your orders: {error}</span>{" "}
          <button className="link" onClick={load}>Retry</button>
        </div>
      )}
      {!orders ? (
        !error && <div className="empty">Loading…</div>
      ) : orders.length === 0 ? (
        <div className="empty">No orders yet. Ask the agent on Trade to buy a stock or ETF.</div>
      ) : (
        <table className="data">
          <thead><tr><th>Time</th><th>Side</th><th>Asset</th><th>Amount</th><th>Network</th><th>Status</th><th>Transaction hash</th></tr></thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.orderId} title={`Order ${o.orderId}`}>
                <td>{new Date(o.at).toLocaleString()}</td>
                <td><span className={`badge ${o.side}`}>{o.side.toUpperCase()}</span></td>
                <td>{o.symbol}</td>
                <td>{o.amount}</td>
                <td>{o.chain || o.txs[0]?.chain || (o.venue === "cefi" ? "exchange" : "—")}</td>
                <td><StatusBadge status={o.status} /></td>
                <td><TxLinks txs={o.txs} venue={o.venue} status={o.status} short /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/** Aave V4 actions signed by the connected wallet, plus the moves out of the True Markets wallet that fed them. */
export function LendingHistory({ account }: { account: Account | null }) {
  const [state, setState] = useState<{ userId: string; loans: LoanRecord[] } | null>(null);
  const [error, setError] = useState("");
  const userId = account?.userId;
  const wanted = useRef(userId);
  wanted.current = userId;

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const { loans } = await api<{ loans: LoanRecord[] }>("/api/lending/history");
      if (wanted.current !== userId) return;
      setError("");
      setState({ userId, loans });
    } catch (e) {
      if (wanted.current === userId) setError((e as Error).message);
    }
  }, [userId]);
  useEffect(() => {
    setError("");
    load();
    const id = setInterval(load, REFRESH);
    return () => clearInterval(id);
  }, [load]);

  if (!account) return <div className="empty">Connect your wallet to see lending history.</div>;
  const loans = state?.userId === userId ? state?.loans : undefined;
  return (
    <>
      {error && (
        <div role="alert">
          <span className="err">Could not {loans ? "refresh" : "load"} your lending history: {error}</span>{" "}
          <button className="link" onClick={load}>Retry</button>
        </div>
      )}
      {!loans ? (
        !error && <div className="empty">Loading…</div>
      ) : loans.length === 0 ? (
        <div className="empty">No lending or borrowing yet. Ask the agent on Lending to lend or borrow against a bStock.</div>
      ) : (
        <table className="data">
          <thead><tr><th>Time</th><th>Action</th><th>Asset</th><th>Amount</th><th>Platform</th><th>Network</th><th>Transaction hash</th></tr></thead>
          <tbody>
            {loans.map((l) => (
              <tr key={l.loanId} title={`Action ${l.loanId}`}>
                <td>{new Date(l.at).toLocaleString()}</td>
                <td><span className="badge">{LOAN_ACTIONS[l.action] ?? l.action}</span></td>
                <td>{l.symbol}</td>
                <td>{l.amount}</td>
                <td>{l.platform ?? "AAVE v4"}</td>
                <td>{l.txs[0]?.chain ?? "base"}</td>
                <td><TxLinks txs={l.txs} venue="defi" status="complete" short /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

const LOAN_ACTIONS: Record<LoanRecord["action"], string> = {
  deposit: "LEND", withdraw: "WITHDRAW", borrow: "BORROW", repay: "REPAY", transfer: "MOVE TO WALLET", send: "SEND TO TM",
};
