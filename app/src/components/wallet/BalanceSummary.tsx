"use client";

import { amount, equityOf, money } from "./WalletCards";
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
  const chains = [...Map.groupBy(connected ?? [], (b) => b.chain)];
  return (
    <>
      <section className="balance-summary" aria-label="Balances">
        {lines.map(([label, value], i) => (
          <div key={label} className={i === 0 ? "balance-line total" : "balance-line"}>
            <span>{label}</span>
            <b>{value}</b>
          </div>
        ))}
        {connected?.length === 0 && <div className="note">No tokens in the connected wallet.</div>}
        {err && (
          <div role="alert">
            <span className="err">Could not load all balances: {err}</span>{" "}
            <button className="link" onClick={retry}>Retry</button>
          </div>
        )}
      </section>
      {chains.length > 0 && (
        // Like the True Markets gateway wallet card: an outlined card around one gray sub-card per chain.
        <section className="wallet-card wallet-total connected-card" aria-label="Connected wallet by chain">
          <div className="card-top">
            <div className="card-summary">
              <div className="card-title">Connected wallet by chain</div>
              <div className="card-equity">{equityOf(connected)}</div>
            </div>
          </div>
          {chains.map(([chain, rows]) => (
            <section key={chain} className="wallet-card" aria-label={chain}>
              <div className="card-top">
                <div className="card-summary">
                  <div className="card-title chain-name">{chain}</div>
                  <div className="card-equity">{equityOf(rows)}</div>
                </div>
              </div>
              <ul className="balances">
                {rows.map((b) => (
                  <li key={b.symbol}>
                    <span><b>{b.symbol}</b></span>
                    <span className="balance-amount">{amount(b.total)}{b.value !== undefined && <span className="note">{money(b.value)}</span>}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </section>
      )}
    </>
  );
}
