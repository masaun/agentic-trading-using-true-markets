"use client";

import { useEffect, useState } from "react";
import { requestProviders, type ProviderDetail } from "./eip6963";
import { walletError } from "./evm";
import Modal from "./Modal";
import RegistryLink from "./RegistryLink";
import { api, useWallet } from "./WalletContext";
import type { RegistryInfo } from "@/components/types";

/** Choose a wallet and sign in, then create the True Markets wallet linked to it. */
export default function ConnectModal({ onClose }: { onClose: () => void }) {
  const { address, account, providers, configured, login, createAccount, openFunds, logout } = useWallet();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  // Catches wallets that were not ready when the page loaded.
  useEffect(requestProviders, []);

  /** Whether creating the account is followed by a Base transaction, so the user can be told beforehand. */
  const [recorded, setRecorded] = useState(false);
  useEffect(() => {
    if (!address || account) return;
    let stale = false;
    api<RegistryInfo>("/api/registry").then((r) => { if (!stale) setRecorded(r.status === "no-account"); }).catch(() => {});
    return () => { stale = true; };
  }, [address, account]);

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label); setErr("");
    try {
      await action();
    } catch (e) {
      setErr(walletError(e));
    } finally {
      setBusy("");
    }
  }

  const pick = (p: ProviderDetail) => run(p.info.uuid, () => login(p));

  if (!address) {
    return (
      <Modal title="Connect a wallet" onClose={onClose}>
        <div className="note">Choose a wallet, then sign a message to prove it is yours. Signing in costs nothing and moves no funds.</div>
        {providers.length > 0 ? (
          <ul className="wallet-list">
            {providers.map((p) => (
              <li key={p.info.uuid}>
                <button className="wallet-row" disabled={!!busy} onClick={() => pick(p)}>
                  {/* An <img> never runs scripts, even for an SVG icon. */}
                  {p.info.icon?.startsWith("data:image/") ? <img src={p.info.icon} alt="" width={32} height={32} /> : <span className="wallet-letter">{p.info.name[0]}</span>}
                  <span className="asset-id"><b>{p.info.name}</b><span className="asset-sub">{p.info.rdns}</span></span>
                  {busy === p.info.uuid && <span className="note">Check your wallet…</span>}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="empty">No browser wallet found. Install or enable a wallet extension that supports EIP-6963, then reload this page.</div>
        )}
        {err && <div className="err" role="alert">{err}</div>}
      </Modal>
    );
  }

  if (!account) {
    return (
      <Modal title="Create your True Markets wallet" onClose={onClose}>
        <div className="note">Signed in as</div>
        <div className="addr">{address}</div>
        <div className="note">
          True Markets creates a Solana and an EVM wallet linked to this address. Deposits come from this wallet and withdrawals return to it.
          {" "}Both are real mainnet wallets.
        </div>
        {recorded && (
          <div className="note">
            Your wallet then asks you to confirm one transaction on Base (network fee in ETH). It publicly links this address to the new wallets, and that history cannot be erased. You can reject it and link later, but you cannot trade here until you do.
          </div>
        )}
        {!configured && <div className="err">The server has no True Markets credentials, so wallets cannot be created yet.</div>}
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn" disabled={!!busy || !configured} onClick={() => run("create", createAccount)}>{busy ? "Creating…" : "Create True Markets wallet"}</button>
        <button className="btn ghost" disabled={!!busy} onClick={logout}>Disconnect</button>
      </Modal>
    );
  }

  return (
    <Modal title="Your True Markets wallet is ready" onClose={onClose}>
      {account.wallets.map((w) => (
        <div key={w.address}><span className="badge">{w.chain_family}</span><div className="addr">{w.address}</div></div>
      ))}
      <div className="note">Linked to {address}</div>
      <RegistryLink />
      <button className="btn" onClick={() => { onClose(); openFunds("deposit"); }}>Deposit funds</button>
      <button className="btn ghost" onClick={onClose}>Done</button>
    </Modal>
  );
}
