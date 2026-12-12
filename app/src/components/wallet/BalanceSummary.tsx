"use client";

import { equityOf } from "./WalletCards";
import { useAccountBalances } from "./useAccountBalances";

/** Total, connected wallet and True Markets gateway wallet, in USD. Loads when shown. */
export default function BalanceSummary() {
  const { gateway, connected, err, retry } = useAccountBalances();
  const both = gateway && connected ? [...gateway, ...connected] : undefined;
  const lines: [string, React.ReactNode][] = [
    ["Total balance", equityOf(both)],
    ["Connected wallet", equityOf(connected)],
    ["True Markets gateway wallet", equityOf(gateway)],
  ];
  return (
    <section className="balance-summary" aria-label="Balances">
      {lines.map(([label, value], i) => (
        <div key={label} className={i === 0 ? "balance-line total" : "balance-line"}>
          <span>{label}</span>
          <b>{value}</b>
        </div>
      ))}
      {err && (
        <div role="alert">
          <span className="err">Could not load all balances: {err}</span>{" "}
          <button className="link" onClick={retry}>Retry</button>
        </div>
      )}
    </section>
  );
}
