"use client";

import { useEffect } from "react";
import type { Address } from "viem";
import { useWallet } from "./WalletContext";

const TX = {
  waiting: "Sent. Waiting for Base to confirm…",
  success: "Confirmed on Base.",
  reverted: "The transaction failed on-chain. No link was recorded.",
  pending: "Not confirmed yet. Check the transaction before sending another.",
};

/** Whether the True Markets wallet is recorded on Base, with the button that records it. Hidden when not applicable. */
export default function RegistryLink() {
  const { account, address, wallet, registry } = useWallet();
  const userId = account?.userId;
  const { refresh } = registry;

  useEffect(() => {
    if (userId && address) refresh(userId);
  }, [userId, address, refresh]);

  if (!userId || !address) return null;
  const { info, busy, error, tx } = registry.states[userId] ?? {};
  const status = info?.status;
  const shown = status === "unlinked" || status === "linked" || status === "mismatch";
  // Nothing to say until the server has answered, or when no registry applies to this account.
  if (!shown && (info || !error)) return null;

  return (
    <div className="registry">
      <div className="registry-head">
        <b>Wallet link on Base</b>
        {shown && <span className={`badge ${status === "linked" ? "ok" : ""}`}>{status === "linked" ? "Linked" : status === "mismatch" ? "Different record" : "Not linked"}</span>}
      </div>
      {status === "linked" && <div className="note">Your connected wallet is linked to your True Markets wallet.</div>}
      {status === "unlinked" && <div className="note">Linking records on Base that your True Markets wallet belongs to your connected wallet. The record is public; your connected wallet pays the network fee.</div>}
      {status === "mismatch" && <div className="note">Base records other True Markets wallets for this address. Call <code>unlink()</code> on the registry from this wallet, then link again.</div>}
      {/* Once the record shows as linked, an earlier "not confirmed yet" no longer applies. */}
      {tx && (status !== "linked" || tx.status === "success") && (
        <div className="note" role="status">
          <span className={tx.status === "reverted" ? "err" : undefined}>{TX[tx.status]}</span>{" "}
          {tx.url && <a href={tx.url} target="_blank" rel="noreferrer noopener">View transaction</a>}
        </div>
      )}
      {error && <div className="err" role="alert">{error}</div>}
      {status === "unlinked" && (
        <button className="btn" disabled={!!busy} onClick={() => registry.link(userId, address as Address, wallet?.provider)}>{busy ?? "Link on Base"}</button>
      )}
      {!shown && <button className="link" onClick={() => refresh(userId)}>Retry</button>}
      {/* A transaction that confirms late is noticed only by asking again. */}
      {status === "unlinked" && tx?.status === "pending" && <button className="link" onClick={() => refresh(userId)}>Check again</button>}
      {info?.url && <a className="note" href={info.url} target="_blank" rel="noreferrer noopener">View the registry contract</a>}
    </div>
  );
}
