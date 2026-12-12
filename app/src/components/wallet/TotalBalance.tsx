"use client";

import { equityOf } from "./WalletCards";
import { useAccountBalances } from "./useAccountBalances";

/** USD total of the True Markets gateway wallet plus the connected wallet, refreshed every minute and after a deposit or withdrawal.
 *  Key it by account, so that one account's total is never shown for another. */
export default function TotalBalance() {
  const { gateway, connected, err } = useAccountBalances();
  const rows = gateway && connected ? [...gateway, ...connected] : undefined;
  const unpriced = rows?.filter((b) => b.value === undefined).map((b) => b.symbol) ?? [];
  const title = err
    ? `${rows ? "Could not refresh balances" : "Could not load balances"}: ${err}`
    : unpriced.length ? `Excludes ${unpriced.join(", ")}: no price.` : "True Markets gateway wallet + connected wallet";

  return (
    <div className="topbar-balance" title={title}>
      <span className="note">Total balance{err && rows ? " (not updated)" : ""}</span>
      <b>{equityOf(rows)}</b>
    </div>
  );
}
