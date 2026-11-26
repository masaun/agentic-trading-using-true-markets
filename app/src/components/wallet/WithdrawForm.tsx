"use client";

import { useState } from "react";
import type { FundsOverview, WithdrawQuote, WithdrawResult } from "@/components/types";
import { api, useWallet } from "./WalletContext";

/** Enter an amount, review it, then confirm. The destination is always the signed-in wallet. */
export default function WithdrawForm({ overview, onBusy }: { overview: FundsOverview; onBusy: (busy: boolean) => void }) {
  const { fundsChanged } = useWallet();
  const { withdrawable, elsewhere, balancesError, simulated } = overview;
  const [chosen, setChosen] = useState("");
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<WithdrawQuote | null>(null);
  const [result, setResult] = useState<WithdrawResult | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const asset = withdrawable.find((a) => a.assetId === chosen) ?? withdrawable[0];

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label); setErr(""); onBusy(true);
    try {
      await action();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(""); onBusy(false);
    }
  }

  const review = (e: React.FormEvent) => {
    e.preventDefault();
    setResult(null);
    run("Checking…", async () => setQuote(await api<WithdrawQuote>("/api/funds/withdraw", { assetId: asset.assetId, amount })));
  };

  const confirm = () =>
    run("Withdrawing…", async () => {
      try {
        setResult(await api<WithdrawResult>("/api/funds/withdraw/confirm", { withdrawalId: quote!.withdrawalId }));
        setAmount("");
      } finally {
        // A review is single use, and balances may have changed even if the request failed.
        setQuote(null);
        fundsChanged();
      }
    });

  const outcome = result && (
    <div className="reply" role="status">
      <div>
        {result.status === "completed" ? "Withdrawal completed" : "Withdrawal submitted and still pending. Check it before trying again"}
        {result.simulated ? " (simulated)." : "."}
      </div>
      {result.txHash && <div className="addr">{result.url ? <a href={result.url} target="_blank" rel="noreferrer noopener">{result.txHash}</a> : result.txHash}</div>}
    </div>
  );

  if (quote) {
    return (
      <div className="funds-form">
        <table className="result"><tbody>
          {([
            ["Amount", `${quote.amount} ${quote.symbol}`],
            ["Network", quote.chain],
            ["To (your wallet)", quote.to],
            ["Fee", quote.fee && Number(quote.fee) > 0 ? `${quote.fee} ${quote.symbol}` : undefined],
            ["You receive", quote.received && Number(quote.received) > 0 ? `${quote.received} ${quote.symbol}` : undefined],
            ["Review expires", new Date(quote.expiresAt).toLocaleTimeString()],
          ] as const).filter(([, v]) => v).map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}
        </tbody></table>
        {!simulated && <div className="note">Withdrawals are final once confirmed on-chain.</div>}
        <div className="quote-actions">
          <button className="btn" disabled={!!busy} onClick={confirm}>{busy || "Confirm withdrawal"}</button>
          <button className="btn ghost" disabled={!!busy} onClick={() => setQuote(null)}>Back</button>
        </div>
      </div>
    );
  }

  return (
    <form className="funds-form" onSubmit={review}>
      {balancesError ? (
        <div className="err" role="alert">Balances could not be read: {balancesError}</div>
      ) : !asset ? (
        <div className="empty">Nothing to withdraw yet.</div>
      ) : (
        <>
          <label>
            Asset
            <select className="input" value={asset.assetId} disabled={!!busy} onChange={(e) => { setChosen(e.target.value); setAmount(""); setErr(""); }}>
              {withdrawable.map((a) => <option key={a.assetId} value={a.assetId}>{a.symbol} {simulated ? "(simulated)" : `on ${a.chain}`}: {a.available}</option>)}
            </select>
          </label>
          <label>
            Amount
            <span className="funds-amount">
              <input className="input" inputMode="decimal" placeholder="0.00" autoFocus value={amount} disabled={!!busy} onChange={(e) => setAmount(e.target.value.trim())} />
              <button type="button" className="btn ghost" disabled={!!busy} onClick={() => setAmount(asset.available)}>Max</button>
            </span>
          </label>
          <dl className="funds-route">
            <dt>To (your wallet)</dt><dd className="addr">{overview.wallet}</dd>
          </dl>
        </>
      )}
      {elsewhere.length > 0 && (
        <div className="note">Cannot be withdrawn to this EVM wallet: {elsewhere.map((b) => `${b.available} ${b.symbol} (${b.chain})`).join(", ")}.</div>
      )}
      {err && <div className="err" role="alert">{err}</div>}
      {outcome}
      {asset && <button className="btn" disabled={!!busy || !amount}>{busy || "Withdraw"}</button>}
    </form>
  );
}
