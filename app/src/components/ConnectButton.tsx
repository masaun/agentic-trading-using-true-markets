"use client";

import { useEffect, useRef, useState } from "react";
import type { View } from "./Sidebar";
import AccountMenu from "./wallet/AccountMenu";
import { useWallet } from "./wallet/WalletContext";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Deposit funds / Withdraw, for accounts owned by a browser wallet. */
export function FundsButtons() {
  const { account, address, openFunds } = useWallet();
  if (!account || !address) return null;
  return (
    <div className="funds-actions">
      <button className="btn" onClick={() => openFunds("deposit")}>Deposit funds</button>
      <button className="btn ghost" onClick={() => openFunds("withdraw")}>Withdraw</button>
    </div>
  );
}

/** The next step towards trading: connect a wallet, then create the True Markets wallet. */
export function ConnectPrompt() {
  const { address, openConnect } = useWallet();
  return <button className="btn" onClick={openConnect}>{address ? "Create True Markets wallet" : "Connect Wallet"}</button>;
}

/** Top right of the screen: connect, or the signed-in wallet and its menu. */
export default function ConnectButton({ onNavigate }: { onNavigate: (view: View) => void }) {
  const { account, address, wallet, openFunds, logout } = useWallet();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // Like any popover, the menu closes on a click elsewhere or on Escape.
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  // A menu left open must not reappear for the next account.
  useEffect(() => setOpen(false), [account?.userId]);

  // Username accounts (CLI, Simulation mode) have a session without a browser wallet.
  if (!account) {
    return (
      <>
        <ConnectPrompt />
        {address && <button className="btn ghost" title={address} onClick={logout}>Disconnect {short(address)}</button>}
      </>
    );
  }

  const evm = account.wallets.find((w) => w.chain_family === "evm") ?? account.wallets[0];
  return (
    <>
      {address && <button className="btn topbar-deposit" onClick={() => { setOpen(false); openFunds("deposit"); }}>Deposit funds</button>}
      <div className={`account ${open ? "open" : ""}`} ref={root}>
        <button className="btn ghost" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {wallet?.info.icon.startsWith("data:image/") ? <img className="btn-icon" src={wallet.info.icon} alt="" width={16} height={16} /> : "● "}
          {address ? short(address) : `${account.username} · ${evm ? short(evm.address) : ""}`}
        </button>
        {open && <AccountMenu account={account} onClose={() => setOpen(false)} onNavigate={onNavigate} />}
      </div>
    </>
  );
}
