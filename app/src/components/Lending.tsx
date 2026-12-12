"use client";

import { useCallback, useEffect, useState } from "react";
import type { LendingOverview } from "@/app/api/lending/service";
import { ConnectPrompt } from "./ConnectButton";
import type { Account } from "./types";
import { api, useWallet } from "./wallet/WalletContext";
import "./Lending.css";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const qty = (n: number) => (n > 0 ? n.toLocaleString("en-US", { maximumFractionDigits: 6 }) : "—");
const pct = (n: number) => `${(n * 100).toFixed(2)}%`;

/** How safe a position is: liquidation is at 1.00 and the Agent refuses to go below the floor. */
function tone(hf: number | null, floor: number) {
  if (hf === null) return "ok";
  return hf < 1.1 ? "bad" : hf < floor ? "warn" : "ok";
}

export const LENDING_EXAMPLES = ["Move 1 TSLAC from my True Markets wallet to my connected wallet", "Lend 1 TSLAC", "Borrow 50 USDC", "Repay 50 USDC", "Withdraw 1 TSLAC from Aave"];

/**
 * The user's Aave V4 position on Base (bStocks as collateral, USDC borrowed) and the bStocks held in both wallets.
 * Loans are made from the chat beside it: the AI Trading Agent quotes, the user signs.
 */
export default function Lending({ account, reload }: { account: Account | null; reload: number }) {
  const { fundsVersion, openFunds } = useWallet();
  const [data, setData] = useState<LendingOverview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const userId = account?.userId;

  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true); setError("");
    try {
      setData(await api<LendingOverview>("/api/lending"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [userId]);
  useEffect(() => { setData(null); load(); }, [load, fundsVersion, reload]);

  const pos = data?.position;
  const floor = data?.minHealthFactor ?? 1.5;

  return (
    <div className="lending">
      <div className="ln-head">
        <div>
          <h2>Lending / Borrowing</h2>
          <div className="note">Aave V4 · Base mainnet · bStocks (Coinbase tokenized stocks) as collateral, USDC borrowed</div>
        </div>
        {account && <button className="btn ghost" disabled={loading} onClick={load}>{loading ? "Loading…" : "Refresh"}</button>}
      </div>

      {!account ? (
        <div className="empty">Connect your wallet and create your True Markets wallet to lend and borrow.<div style={{ marginTop: 12 }}><ConnectPrompt /></div></div>
      ) : (
        <>
          {error && <div className="err" role="alert">{error}</div>}
          <div className="ln-cards">
            <div className="ln-card"><span>Collateral</span><b>{pos ? money(pos.collateralUsd) : "—"}</b></div>
            <div className="ln-card"><span>Debt (USDC)</span><b>{pos ? money(pos.debtUsd) : "—"}</b></div>
            <div className="ln-card"><span>Can borrow</span><b>{pos ? money(pos.borrowableUsd) : "—"}</b></div>
            <div className="ln-card"><span>Health factor</span><b className={pos ? `hf ${tone(pos.healthFactor, floor)}` : ""}>{pos ? (pos.healthFactor === null ? "No debt" : pos.healthFactor.toFixed(2)) : "—"}</b><small>Agent floor {floor.toFixed(2)} · liquidation 1.00</small></div>
          </div>

          <section className="ln-section">
            <h3>bStocks you can lend</h3>
            <div className="pf-scroll">
              <table className="pf-table">
                <thead><tr><th>bStock</th><th>In True Markets wallet</th><th>In connected wallet</th><th>Deposited as collateral</th><th>Max LTV</th><th>Supply APY</th><th>Status</th></tr></thead>
                <tbody>
                  {(data?.collateral ?? []).map((c) => (
                    <tr key={c.symbol}>
                      <td><b>{c.symbol.toUpperCase()}</b> <span className="muted">{c.name}</span></td>
                      <td>{qty(c.trueMarkets)}</td><td>{qty(c.wallet)}</td><td>{qty(c.supplied)}</td>
                      <td>{pct(c.collateralFactor)}</td><td>{pct(c.supplyApy)}</td>
                      <td><span className={`badge ${c.paused ? "warn" : "ok"}`}>{c.paused ? "Paused" : "Active"}</span></td>
                    </tr>
                  ))}
                  {!data && <tr><td colSpan={7} className="muted">{loading ? "Loading…" : "—"}</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          {data?.borrow && (
            <section className="ln-section">
              <h3>Borrow</h3>
              <div className="pf-scroll">
                <table className="pf-table">
                  <thead><tr><th>Asset</th><th>Your debt</th><th>Borrow APY</th><th>USDC in True Markets wallet</th><th>USDC in connected wallet</th></tr></thead>
                  <tbody><tr><td><b>{data.borrow.symbol}</b></td><td>{qty(data.borrow.debt)}</td><td>{pct(data.borrow.borrowApy)}</td><td>{qty(data.borrow.trueMarkets)}</td><td>{qty(data.borrow.wallet)}</td></tr></tbody>
                </table>
              </div>
            </section>
          )}

          {pos && (pos.supplies.length > 0 || pos.borrows.length > 0) && (
            <section className="ln-section">
              <h3>Your Aave position</h3>
              <ul className="pf-card">
                {pos.supplies.map((s) => <li key={`s${s.symbol}`}><span className="pf-label">Collateral {s.symbol.toUpperCase()}</span><b>{qty(s.amount)}</b><span className="muted">{s.usd ? money(s.usd) : ""}{s.collateral ? "" : " · not used as collateral"}</span></li>)}
                {pos.borrows.map((b) => <li key={`b${b.symbol}`}><span className="pf-label">Debt {b.symbol}</span><b>{qty(b.amount)}</b><span className="muted">{b.usd ? money(b.usd) : ""}</span></li>)}
              </ul>
            </section>
          )}

          <section className="ln-section ln-how">
            <h3>How it works</h3>
            <ol>
              <li><b>Move:</b> “Move 1 TSLAC from my True Markets wallet to my connected wallet” sends it from your True Markets wallet.</li>
              <li><b>Lend:</b> “Lend 1 TSLAC” deposits it from your connected wallet into Aave as collateral.</li>
              <li><b>Borrow:</b> “Borrow 50 USDC” borrows against that collateral. A risky amount is quoted only after you reply “yes”.</li>
              <li>Each order is quoted in the chat and runs only after you click <b>Sign</b>. When the Agent is unsure, it asks you first. Borrowed USDC and withdrawn bStocks arrive in your connected wallet. <button className="link" onClick={() => openFunds("deposit")}>Deposit funds</button> moves them back to True Markets.</li>
            </ol>
            <div className="note">Base mainnet only: Aave V4 lists bStocks there. A request on another chain, or for a stock that is not a bStock, is refused. Available in eligible geographies outside the United States. Borrowing risks liquidation: stock prices move, and the price feed pauses on weekends and holidays.</div>
          </section>
        </>
      )}
    </div>
  );
}
