"use client";

import { useEffect, useState } from "react";
import { formatUnits, getAddress, type Hex } from "viem";
import type { DepositAsset, FundsOverview } from "@/components/types";
import { chainId, parseAmount, sendDeposit, walletBalance, walletError, waitForReceipt } from "./evm";
import { useWallet } from "./WalletContext";

interface Sent { hash: Hex; url?: string; status: "waiting" | "success" | "reverted" | "pending" }

const STATUS = {
  waiting: "Sent. Waiting for the network to confirm…",
  success: "Confirmed on-chain. Your True Markets balance updates shortly, usually within a few minutes.",
  reverted: "The transaction failed on-chain. Nothing was deposited.",
  pending: "Not confirmed yet. Check the transaction before sending again.",
};

/** Enter an amount, review the quote, then Sign. The wallet is asked for nothing before that click. */
export default function DepositForm({ overview, onBusy }: { overview: FundsOverview; onBusy: (busy: boolean) => void }) {
  const { wallet, openConnect, logout, fundsChanged } = useWallet();
  const { depositAssets, depositAddress } = overview;
  const [assetId, setAssetId] = useState(depositAssets[0]?.assetId ?? "");
  const [amount, setAmount] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const [held, setHeld] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const asset = depositAssets.find((a) => a.assetId === assetId);
  const owner = getAddress(overview.wallet);

  // The wallet's balance, shown only when it is already on the asset's chain (no prompt to switch just to look).
  useEffect(() => {
    setHeld("");
    if (!asset || !wallet) return;
    let stale = false;
    (async () => {
      if ((await chainId(wallet.provider)) !== asset.evm.id) return;
      const units = await walletBalance(wallet.provider, asset, owner);
      if (!stale) setHeld(formatUnits(units, asset.decimals));
    })().catch(() => {});
    return () => { stale = true; };
  }, [asset, wallet, owner, sent?.status]);

  function review(e: React.FormEvent) {
    e.preventDefault();
    setErr(""); setSent(null);
    try {
      parseAmount(amount, asset!.decimals);
      setReviewing(true);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function sign() {
    setErr("");
    onBusy(true);
    try {
      await send(asset!);
    } catch (e) {
      setErr(walletError(e));
    } finally {
      setBusy(""); onBusy(false);
    }
  }

  async function send(asset: DepositAsset) {
    setBusy("Confirm in your wallet…");
    const hash = await sendDeposit(wallet!.provider, { asset, owner, to: getAddress(depositAddress), amount });
    const url = asset.evm.explorer ? `${asset.evm.explorer}/tx/${hash}` : undefined;
    setSent({ hash, url, status: "waiting" });
    setAmount("");
    setReviewing(false);
    // The transaction is out: the dialog may be closed while it confirms.
    setBusy("Confirming…"); onBusy(false);
    const status = await waitForReceipt(wallet!.provider, asset.evm, hash);
    setSent({ hash, url, status });
    if (status === "success") fundsChanged();
  }

  if (!wallet) {
    return (
      <>
        <div className="note">The wallet you signed in with was not found in this browser. Enable it and reload, or sign in again.</div>
        <button className="btn" onClick={async () => { await logout(); openConnect(); }}>Sign in again</button>
      </>
    );
  }
  if (!depositAssets.length) return <div className="empty">No depositable assets are listed right now.</div>;

  if (reviewing && asset) {
    return (
      <div className="funds-form">
        <div className="quote">
          <div className="quote-title">Deposit quote · review before signing</div>
          <table className="result"><tbody>
            {[
              ["Amount", `${amount} ${asset.symbol}`],
              ["Network", asset.evm.name],
              ["From (your wallet)", overview.wallet],
              ["To (True Markets wallet)", depositAddress],
              ["Network fee", "Paid by your wallet, shown there before you confirm"],
            ].map(([k, v]) => <tr key={k}><th>{k}</th><td className={v.startsWith("0x") ? "addr" : undefined}>{v}</td></tr>)}
          </tbody></table>
          <div className="quote-actions">
            <button type="button" className="btn" disabled={!!busy} onClick={sign}>{busy || "Sign"}</button>
            <button type="button" className="btn ghost" disabled={!!busy} onClick={() => { setReviewing(false); setErr(""); }}>Cancel</button>
          </div>
          <div className="note">⚠ Real transaction: Sign opens your wallet to send real funds.</div>
        </div>
        {err && <div className="err" role="alert">{err}</div>}
      </div>
    );
  }

  return (
    <form className="funds-form" onSubmit={review}>
      <label>
        Asset and network
        <select className="input" value={assetId} disabled={!!busy} onChange={(e) => { setAssetId(e.target.value); setErr(""); }}>
          {depositAssets.map((a) => <option key={a.assetId} value={a.assetId}>{a.symbol} on {a.evm.name}</option>)}
        </select>
      </label>
      <label>
        Amount
        <input className="input" inputMode="decimal" placeholder="0.00" autoFocus value={amount} disabled={!!busy} onChange={(e) => setAmount(e.target.value.trim())} />
      </label>
      {held && <div className="note">In your wallet: {held} {asset!.symbol}</div>}
      <dl className="funds-route">
        <dt>From (your wallet)</dt><dd className="addr">{overview.wallet}</dd>
        <dt>To (True Markets wallet)</dt><dd className="addr">{depositAddress}</dd>
      </dl>
      <div className="note">Real funds on {asset?.evm.name}. Your wallet pays the network fee.</div>
      {err && <div className="err" role="alert">{err}</div>}
      {sent && (
        <div className="reply" role="status">
          <div className={sent.status === "reverted" ? "err" : undefined}>{STATUS[sent.status]}</div>
          <div className="addr">{sent.url ? <a href={sent.url} target="_blank" rel="noreferrer noopener">{sent.hash}</a> : sent.hash}</div>
        </div>
      )}
      <button className="btn" disabled={!!busy || !amount}>{busy || "Review deposit"}</button>
    </form>
  );
}
