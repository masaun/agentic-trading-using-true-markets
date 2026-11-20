"use client";

import { useCallback, useEffect, useState } from "react";
import Sidebar, { type View } from "@/components/Sidebar";
import PriceChart from "@/components/PriceChart";
import Chat from "@/components/Chat";
import ConnectButton from "@/components/ConnectButton";
import { Portfolio, History } from "@/components/Panels";
import type { Account } from "@/components/types";

export default function Home() {
  const [view, setView] = useState<View>("trade");
  const [symbol, setSymbol] = useState("AAPL");
  const [account, setAccount] = useState<Account | null>(null);
  const [mock, setMock] = useState(false);
  const [ready, setReady] = useState(false);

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
        <div className="spacer" />
        {ready && <ConnectButton account={account} onChange={refresh} />}
      </header>
      <main className="main">
        {view === "trade" && (
          <>
            <section className="chart-pane">
              <PriceChart symbol={symbol} onSymbol={setSymbol} />
            </section>
            <section className="chat-pane">
              <Chat account={account} onSymbol={setSymbol} />
            </section>
          </>
        )}
        {view === "portfolio" && <div className="single"><Portfolio account={account} /></div>}
        {view === "history" && <div className="single"><History account={account} /></div>}
      </main>
    </div>
  );
}
