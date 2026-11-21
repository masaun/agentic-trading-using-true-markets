"use client";

import { useEffect, useState } from "react";
import type { Account } from "./types";

function useFetch<T>(url: string, enabled: boolean) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!enabled) return;
    fetch(url).then(async (r) => { const j = await r.json(); r.ok ? setData(j) : setErr(j.error); });
  }, [url, enabled]);
  return { data, err };
}

export function Portfolio({ account }: { account: Account | null }) {
  const { data, err } = useFetch<{ data: { symbol: string; chain: string; available: string }[] }>("/api/portfolio", !!account);
  if (!account) return <div className="empty">Connect your wallet to see balances.</div>;
  return (
    <>
      <h2>Portfolio</h2>
      {err && <div className="err">{err}</div>}
      <table className="data">
        <thead><tr><th>Asset</th><th>Network</th><th>Available</th></tr></thead>
        <tbody>{(data?.data ?? []).map((b, i) => <tr key={i}><td>{b.symbol}</td><td>{b.chain}</td><td>{b.available}</td></tr>)}</tbody>
      </table>
    </>
  );
}

export function History({ account }: { account: Account | null }) {
  const { data } = useFetch<{ orders: any[] }>("/api/orders", !!account);
  if (!account) return <div className="empty">Connect your wallet to see order history.</div>;
  return (
    <>
      <h2>Order history</h2>
      <table className="data">
        <thead><tr><th>Time</th><th>Side</th><th>Asset</th><th>Amount</th><th>Status</th><th>Transaction</th></tr></thead>
        <tbody>
          {(data?.orders ?? []).map((o) => (
            <tr key={o.orderId}>
              <td>{new Date(o.at).toLocaleString()}</td>
              <td>{o.side.toUpperCase()}</td>
              <td>{o.symbol}</td><td>{o.amount}</td><td>{o.status}</td>
              <td>{o.txs.map((t: any) => <div key={t.hash}><a href={t.url} target="_blank" rel="noreferrer noopener">{t.hash.slice(0, 10)}…</a></div>)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
