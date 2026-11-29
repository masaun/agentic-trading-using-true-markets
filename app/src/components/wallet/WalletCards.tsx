"use client";

import { useEffect, useState } from "react";
import type { Account, TokenBalance } from "@/components/types";
import Icon from "./icons";
import { useCopy } from "./useCopy";
import { api, useWallet, type FundsTab } from "./WalletContext";

const NAMES: Record<string, string> = { evm: "EVM", solana: "Solana" };

/** Six decimals, or six significant digits below 1, so that a tiny holding never reads as zero. */
const amount = (value: string) => {
  const n = Number(value);
  return n.toLocaleString("en-US", n >= 1 ? { maximumFractionDigits: 6 } : { maximumSignificantDigits: 6 });
};
const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** USD value of the priced balances; "—" while unknown, or when none of the balances has a price. */
export const equityOf = (rows: TokenBalance[] | undefined) => {
  const priced = rows?.filter((b) => b.value !== undefined) ?? [];
  return !rows || (rows.length && !priced.length) ? "—" : money(priced.reduce((sum, b) => sum + b.value!, 0));
};

function Address({ address, wallet }: { address: string; wallet: string }) {
  const { state, copy } = useCopy();
  return (
    <button className="card-address" title={address} aria-label={`Copy ${wallet} address ${address}`} onClick={() => copy(address)}>
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : `${address.slice(0, 6)}…${address.slice(-4)}`}</span>
      <Icon name={state === "copied" ? "check" : "copy"} />
    </button>
  );
}

/** A USD value, with the actions it supports. Below it: the tokens of one wallet, or the cards passed as children. */
function Card({ title, address, rows, loading, actions, children }: {
  title: string; address?: React.ReactNode; rows: TokenBalance[] | undefined; loading: boolean; actions?: React.ReactNode; children?: React.ReactNode;
}) {
  const priced = rows?.filter((b) => b.value !== undefined) ?? [];
  const unpriced = rows?.filter((b) => b.value === undefined).map((b) => b.symbol) ?? [];
  const equity = equityOf(rows);
  return (
    <section className={children ? "wallet-card wallet-total" : "wallet-card"} aria-label={title}>
      <div className="card-top">
        <div className="card-summary">
          <div className="card-title">{title} {address}</div>
          {loading ? <div className="skeleton" role="status" aria-label="Loading balances" /> : <div className="card-equity">{equity}</div>}
        </div>
        {actions && <div className="card-actions">{actions}</div>}
      </div>
      {children}
      {!children && rows && rows.length > 0 && (
        <ul className="balances">
          {rows.map((b, i) => (
            <li key={`${b.symbol}@${b.chain}#${i}`}>
              <span><b>{b.symbol}</b> <span className="muted">{b.chain}</span></span>
              <span className="balance-amount">
                {amount(b.total)}
                {b.available !== undefined && Number(b.available) < Number(b.total) && <span className="note">{amount(b.available)} available</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!children && rows && rows.length === 0 && <div className="note">No tokens yet.</div>}
      {unpriced.length > 0 && priced.length > 0 && <div className="note">Value excludes {unpriced.join(", ")}: no price.</div>}
    </section>
  );
}

/** The True Markets wallets. Loads when shown, so reopening the menu refreshes it. */
export default function WalletCards({ wallets, onFunds }: { wallets: Account["wallets"]; onFunds: (tab: FundsTab) => void }) {
  const { fundsVersion } = useWallet();
  const [balances, setBalances] = useState<TokenBalance[] | null>(null);
  const [err, setErr] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    setErr("");
    api<{ balances: TokenBalance[] }>("/api/balances").then(
      (r) => { if (!stale) setBalances(r.balances); },
      (e: Error) => { if (!stale) setErr(e.message); },
    );
    return () => { stale = true; };
  }, [fundsVersion, attempt]);

  const loading = !balances && !err;
  // EVM first: it is the wallet deposits and withdrawals use.
  const sorted = [...wallets].sort((a, b) => Number(b.chain_family === "evm") - Number(a.chain_family === "evm"));
  const other = balances?.filter((b) => !wallets.some((w) => w.chain_family === b.wallet)) ?? [];

  return (
    <div className="wallet-cards">
      {/* The same sum as the top bar: exchange and unrecognised venues are not True Markets wallets. */}
      <Card title="Total balance of your True Markets wallet" rows={balances?.filter((b) => b.wallet !== "other")} loading={loading}>
        {sorted.map((w) => {
          const name = NAMES[w.chain_family] ?? w.chain_family;
          return (
            <Card
              key={w.address}
              title={`${name} Equity`}
              address={<Address address={w.address} wallet={name} />}
              rows={balances?.filter((b) => b.wallet === w.chain_family)}
              loading={loading}
              actions={w.chain_family === "evm" && (
                <>
                  <button className="card-action" title="Deposit funds" aria-label="Deposit funds" onClick={() => onFunds("deposit")}><Icon name="deposit" /></button>
                  <button className="card-action" title="Withdraw" aria-label="Withdraw" onClick={() => onFunds("withdraw")}><Icon name="withdraw" /></button>
                </>
              )}
            />
          );
        })}
      </Card>
      {other.length > 0 && <Card title="Other Equity" rows={other} loading={false} />}
      {err && (
        <div role="alert">
          <span className="err">{balances ? "Could not refresh balances" : "Could not load balances"}: {err}</span>{" "}
          <button className="link" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </div>
      )}
    </div>
  );
}
