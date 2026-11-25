"use client";

import { useCallback, useEffect, useState } from "react";
import Sidebar, { type View } from "@/components/Sidebar";
import PriceChart from "@/components/PriceChart";
import Chat from "@/components/Chat";
import ConnectButton from "@/components/ConnectButton";
import Discover from "@/components/Discover";
import Portfolio from "@/components/Portfolio";
import { History } from "@/components/Panels";
import TickerTape from "@/components/TickerTape";
import AssetInfo from "@/components/AssetInfo";
import NewsPanel from "@/components/NewsPanel";
import { useStocks } from "@/components/useStocks";
import type { Account } from "@/components/types";

export default function Home() {
  const [view, setView] = useState<View>("trade");
  const [symbol, setSymbol] = useState("AAPL");
  const [account, setAccount] = useState<Account | null>(null);
  const [mock, setMock] = useState(false);
  const [ready, setReady] = useState(false);
  const { stocks, loading } = useStocks();

  const refresh = useCallback(async () => {
    const r = await fetch("/api/account").then((r) => r.json()).catch(() => null);
    setAccount(r?.user ?? null);
    setMock(!!r?.mock);
    setReady(true);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="shell">
      <Sidebar view={view} onChange={setView} />
      <header className="topbar">
        <h1>Agentic Trading <span className="muted">on True Markets</span></h1>
        {mock && <span className="pill warn" title="No Gateway credentials configured: orders are simulated and tx hashes are fake">Simulation mode</span>}
        <TickerTape stocks={stocks} onPick={(s) => { setSymbol(s); setView("trade"); }} />
        {ready && <ConnectButton account={account} onChange={refresh} />}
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
              <Chat account={account} onSymbol={setSymbol} />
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
            <Portfolio account={account} onAccount={refresh} onSelect={(s) => { setSymbol(s); setView("trade"); }} />
          </div>
        )}
        {view === "history" && <div className="single"><History account={account} /></div>}
      </main>
    </div>
  );
}
