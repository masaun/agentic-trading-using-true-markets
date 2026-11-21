"use client";

import { useState } from "react";
import type { Account } from "./types";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export default function ConnectButton({ account, onChange }: { account: Account | null; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"create" | "connect">("create");
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    const r = await fetch("/api/account", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: name, mode }) });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) return setErr(j.error + (j.requestId ? ` (request_id ${j.requestId})` : ""));
    setOpen(false); setName(""); onChange();
  }

  if (account) {
    const evm = account.wallets.find((w) => w.chain_family === "evm") ?? account.wallets[0];
    return (
      <>
        <button className="btn ghost" onClick={() => setOpen((o) => !o)}>● {account.username} · {evm ? short(evm.address) : ""}</button>
        {open && (
          <div className="menu">
            <b>True Markets Gateway wallets</b>
            {account.wallets.map((w) => (
              <div key={w.address}><span className="badge">{w.chain_family}</span><div className="addr">{w.address}</div></div>
            ))}
            <div className="note">User id: {account.userId}</div>
            <button className="btn ghost" onClick={async () => { await fetch("/api/account", { method: "DELETE" }); setOpen(false); onChange(); }}>Disconnect</button>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}>Connect Wallet</button>
      {open && (
        <div className="modal-bg" onClick={() => setOpen(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
            <h2>Connect to True Markets</h2>
            <div className="note">The Gateway creates a custodial Solana + EVM wallet for each account. No browser extension is needed.</div>
            <div className="tabs">
              <button type="button" className={`btn ${mode === "create" ? "" : "ghost"}`} onClick={() => setMode("create")}>New account</button>
              <button type="button" className={`btn ${mode === "connect" ? "" : "ghost"}`} onClick={() => setMode("connect")}>Existing</button>
            </div>
            <input className="input" autoFocus placeholder="Username" value={name} onChange={(e) => setName(e.target.value)} />
            {err && <div className="err">{err}</div>}
            <button className="btn" disabled={busy || name.length < 3}>{busy ? "Working…" : mode === "create" ? "Create account" : "Connect"}</button>
          </form>
        </div>
      )}
    </>
  );
}
