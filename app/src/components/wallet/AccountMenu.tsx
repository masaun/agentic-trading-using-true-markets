"use client";

import type { View } from "@/components/Sidebar";
import type { Account } from "@/components/types";
import Icon, { type IconName } from "./icons";
import { useCopy } from "./useCopy";
import WalletCards from "./WalletCards";
import { useWallet } from "./WalletContext";

function Row({ label, icon, danger, onClick }: { label: React.ReactNode; icon: IconName; danger?: boolean; onClick: () => void }) {
  return (
    <button className={`menu-row ${danger ? "danger" : ""}`} onClick={onClick}>
      <span>{label}</span>
      <Icon name={icon} />
    </button>
  );
}

function CopyRow({ label, text, icon = "copy" }: { label: string; text: string; icon?: IconName }) {
  const { state, copy } = useCopy();
  return (
    <Row
      label={<span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : label}</span>}
      icon={state === "copied" ? "check" : icon}
      onClick={() => copy(text)}
    />
  );
}

/** Popover under the connected wallet button: wallet balances, then account actions. */
export default function AccountMenu({ account, onClose, onNavigate }: { account: Account; onClose: () => void; onNavigate: (view: View) => void }) {
  const { address, mock, openFunds, logout } = useWallet();
  const then = (action: () => void) => () => { onClose(); action(); };
  return (
    <div className="account-menu" role="dialog" aria-label="Account">
      <WalletCards
        key={account.userId}
        wallets={account.wallets}
        // Username accounts (CLI, Simulation mode) have no browser wallet to move funds with.
        onFunds={address ? (tab) => then(() => openFunds(tab))() : undefined}
      />
      {mock && <div className="note menu-note">⚠ Simulation mode: addresses and balances are simulated. Never send real funds to these addresses.</div>}
      <div className="menu-rows">
        {address && <CopyRow label="Copy Address" text={address} />}
        <CopyRow label="Copy User ID" text={account.userId} icon="user" />
        <Row label="Portfolio" icon="portfolio" onClick={then(() => onNavigate("portfolio"))} />
        <Row label="Order History" icon="history" onClick={then(() => onNavigate("history"))} />
        <Row label="Sign out" icon="signOut" danger onClick={then(logout)} />
      </div>
    </div>
  );
}
