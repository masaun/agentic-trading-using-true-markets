"use client";

import { useState } from "react";
import Sidebar, { type View } from "@/components/Sidebar";
import PriceChart from "@/components/PriceChart";
import Chat from "@/components/Chat";
import ConnectButton from "@/components/ConnectButton";
import Discover from "@/components/Discover";
import Portfolio from "@/components/Portfolio";
import Policy from "@/components/Policy";
import Lending, { LENDING_EXAMPLES } from "@/components/Lending";
import { History } from "@/components/Panels";
import TickerTape from "@/components/TickerTape";
import AssetInfo from "@/components/AssetInfo";
import NewsPanel from "@/components/NewsPanel";
import { useStocks } from "@/components/useStocks";
import { useWallet } from "@/components/wallet/WalletContext";

export default function Home() {
  const [view, setView] = useState<View>("trade");
  const [symbol, setSymbol] = useState("SPY");
  /** Changes after a loan action, so the Lending page reloads the position. */
  const [loanVersion, setLoanVersion] = useState(0);
  const { account, address, configured, ready } = useWallet();
  const { stocks, loading } = useStocks();

  return (
    <div className="shell">
      <Sidebar view={view} onChange={setView} />
      <header className="topbar">
        <h1>Agentic Trading <span className="muted">on True Markets</span></h1>
        {ready && !configured && <span className="pill warn" title="Set TM_ORGANIZATION_ID, TM_API_KEY_ID and TM_API_PRIVATE_KEY on the server, then restart it">Trading unavailable: credentials missing</span>}
        <TickerTape stocks={stocks} onPick={(s) => { setSymbol(s); setView("trade"); }} />
        {ready && <ConnectButton onNavigate={setView} />}
      </header>
      <main className="main">
        {view === "trade" && (
          <>
            <section className="chart-pane">
              <div className="chart-main">
                <PriceChart symbol={symbol} onSymbol={setSymbol} stocks={stocks} loading={loading} />
              </div>
              <div className="info-col">
                <NewsPanel symbol={symbol} icon={stocks.find((s) => s.symbol === symbol)?.icon} />
                <AssetInfo symbol={symbol} />
              </div>
            </section>
            <section className="chat-pane">
              <Chat key={account?.userId ?? "none"} account={account} walletConnected={!!address} onSymbol={setSymbol} onPolicy={() => setView("policy")} />
            </section>
          </>
        )}
        {view === "lending" && (
          <>
            <section className="lending-pane">
              <Lending account={account} reload={loanVersion} />
            </section>
            <section className="chat-pane">
              <Chat key={`lending-${account?.userId ?? "none"}`} account={account} walletConnected={!!address} onSymbol={setSymbol} onPolicy={() => setView("policy")}
                examples={LENDING_EXAMPLES} placeholder="e.g. Move 1 TSLAC from my True Markets wallet to my connected wallet" onLendingDone={() => setLoanVersion((v) => v + 1)} />
            </section>
          </>
        )}
        {view === "discover" && (
          <div className="single">
            <Discover onSelect={(s) => { setSymbol(s); setView("trade"); }} />
          </div>
        )}
        {view === "portfolio" && (
          <div className="single">
            <Portfolio account={account} onSelect={(s) => { setSymbol(s); setView("trade"); }} />
          </div>
        )}
        {view === "history" && <div className="single"><History account={account} /></div>}
        {view === "policy" && (
          <div className="single">
            <Policy key={account?.userId ?? "none"} account={account} />
          </div>
        )}
      </main>
    </div>
  );
}
