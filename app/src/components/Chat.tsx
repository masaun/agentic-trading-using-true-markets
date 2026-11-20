"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentEvent, StepEvent, TradeResult } from "@/app/api/agent/types";
import ResultTable from "./ResultTable";
import type { Account } from "./types";

interface Turn { id: number; prompt: string; steps: StepEvent[]; reply?: string; result?: TradeResult; busy: boolean }

const EXAMPLES = ["Buy $50 of AAPL", "Buy 2 shares of SPY", "Sell $25 of TSLA"];

export default function Chat({ account, onSymbol }: { account: Account | null; onSymbol: (s: string) => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [turns]);

  const patch = (id: number, fn: (t: Turn) => Turn) => setTurns((ts) => ts.map((t) => (t.id === id ? fn(t) : t)));

  async function send(prompt: string) {
    if (!prompt.trim() || busy) return;
    const id = Date.now();
    setTurns((t) => [...t, { id, prompt, steps: [], busy: true }]);
    setText(""); setBusy(true);
    try {
      const res = await fetch("/api/agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt }) });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        patch(id, (t) => ({ ...t, reply: j.error ?? "Request failed", busy: false }));
        return;
      }
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n"); buf = lines.pop()!;
        for (const l of lines.filter(Boolean)) {
          const e: AgentEvent = JSON.parse(l);
          if (e.type === "symbol") onSymbol(e.symbol);
          else if (e.type === "step") patch(id, (t) => ({ ...t, steps: t.steps.some((s) => s.id === e.id) ? t.steps.map((s) => (s.id === e.id ? e : s)) : [...t.steps, e] }));
          else if (e.type === "result") patch(id, (t) => ({ ...t, result: e.result }));
          else if (e.type === "reply") patch(id, (t) => ({ ...t, reply: e.text }));
        }
      }
    } catch (e: any) {
      patch(id, (t) => ({ ...t, reply: `Connection error: ${e.message}` }));
    } finally {
      patch(id, (t) => ({ ...t, busy: false })); setBusy(false);
    }
  }

  return (
    <>
      <div className="messages" aria-live="polite">
        {turns.length === 0 && (
          <div className="empty">
            {account ? "Tell the agent what to trade." : "Connect your wallet (top right) to start trading."}
            <div className="chips" style={{ justifyContent: "center", marginTop: 12 }}>
              {EXAMPLES.map((e) => <button key={e} className="chip" onClick={() => setText(e)}>{e}</button>)}
            </div>
          </div>
        )}
        {turns.map((t) => (
          <div key={t.id} style={{ display: "contents" }}>
            <div className="bubble">{t.prompt}</div>
            <div className="agent">
              {t.steps.length > 0 && (
                <ul className="steps">
                  {t.steps.map((s) => (
                    <li key={s.id} className="step">
                      <span className={`dot ${s.status}`} />
                      <div>{s.label}{s.detail && <div className="detail">{s.detail}</div>}</div>
                    </li>
                  ))}
                </ul>
              )}
              {t.result && <ResultTable r={t.result} />}
              {t.reply && !t.result && <div className="reply">{t.reply}</div>}
              {t.busy && t.steps.length === 0 && <div className="note">Agent is thinking…</div>}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} disabled={!account || busy} placeholder={account ? "e.g. Buy $50 of AAPL" : "Connect a wallet first"} maxLength={500} />
        <button className="btn" disabled={!account || busy || !text.trim()}>Send</button>
      </form>
    </>
  );
}
