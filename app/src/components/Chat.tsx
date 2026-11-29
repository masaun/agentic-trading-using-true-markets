"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentEvent, ChainOption, StepEvent, TradeQuote, TradeResult } from "@/app/api/agent/types";
import type { LoadedPolicy } from "@/app/api/policy/source";
import ResultTable from "./ResultTable";
import type { Account } from "./types";
import RegistryLink from "./wallet/RegistryLink";
import { api, useWallet } from "./wallet/WalletContext";

interface Turn { id: number; prompt: string; steps: StepEvent[]; reply?: string; result?: TradeResult; quote?: TradeQuote; chains?: ChainOption[]; decided?: "signing" | "cancelled" | "done"; busy: boolean }

const EXAMPLES = ["Buy $50 of SPY", "Buy 2 shares of NVDA", "Sell $25 of TSLA"];

export default function Chat({ account, walletConnected, onSymbol, onPolicy }: {
  account: Account | null; walletConnected: boolean; onSymbol: (s: string) => void; onPolicy: () => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [turns]);

  const { registry } = useWallet();
  const { refresh } = registry;
  const userId = account?.userId;
  // Asked again each time the chat opens, so a link removed since the last answer is noticed.
  useEffect(() => { if (userId) refresh(userId); }, [userId, refresh]);
  const link = userId ? registry.states[userId] : undefined;
  const status = link?.info?.status;
  /** Open only once the link is recorded on Base, or no registry applies. An unknown status counts as not linked. */
  const needsLink = !!account && status !== "linked" && status !== "off";

  /** Where the policy in force comes from ("default": the user saved none), or why that is unknown. */
  const [policy, setPolicy] = useState<{ source?: LoadedPolicy["source"]; error?: string }>({});
  const checkPolicy = useCallback(async () => {
    setPolicy({});
    try {
      setPolicy({ source: (await api<Pick<LoadedPolicy, "source">>("/api/policy?only=source")).source });
    } catch (e) {
      setPolicy({ error: (e as Error).message });
    }
  }, []);
  // The link comes first, because a policy is saved on Base only for a linked wallet.
  useEffect(() => { if (userId && !needsLink) checkPolicy(); }, [userId, needsLink, checkPolicy]);
  /** Open only once the user has saved a policy. An unknown answer counts as none saved. */
  const needsPolicy = !!account && !needsLink && (!policy.source || policy.source === "default");
  const canPrompt = !!account && !needsLink && !needsPolicy;

  const patch = (id: number, fn: (t: Turn) => Turn) => setTurns((ts) => ts.map((t) => (t.id === id ? fn(t) : t)));

  /** Reads an NDJSON agent stream and folds every event into the turn. */
  async function consume(id: number, res: Response) {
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
        else if (e.type === "chains") patch(id, (t) => ({ ...t, chains: e.options }));
        else if (e.type === "quote") patch(id, (t) => ({ ...t, quote: e.quote }));
        else if (e.type === "result") patch(id, (t) => ({ ...t, result: e.result }));
        else if (e.type === "reply") patch(id, (t) => ({ ...t, reply: e.text }));
      }
    }
  }

  async function send(prompt: string) {
    if (!prompt.trim() || busy || !canPrompt) return;
    const id = Date.now();
    setTurns((t) => [...t, { id, prompt, steps: [], busy: true }]);
    setText(""); setBusy(true);
    try {
      await consume(id, await fetch("/api/agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt }) }));
    } catch (e: any) {
      patch(id, (t) => ({ ...t, reply: `Connection error: ${e.message}` }));
    } finally {
      patch(id, (t) => ({ ...t, busy: false })); setBusy(false);
    }
  }

  /** Step 4: the user clicks Sign or Cancel on the quote. Step 5 (settle) runs server-side after Sign. */
  async function decide(id: number, quoteId: string, decision: "sign" | "cancel") {
    if (busy) return;
    setBusy(true);
    patch(id, (t) => ({ ...t, busy: true, decided: decision === "sign" ? "signing" : "cancelled" }));
    try {
      await consume(id, await fetch("/api/agent/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quoteId, decision }) }));
    } catch (e: any) {
      patch(id, (t) => ({ ...t, reply: `Connection error: ${e.message}` }));
    } finally {
      patch(id, (t) => ({ ...t, busy: false, decided: t.decided === "signing" ? "done" : t.decided })); setBusy(false);
    }
  }

  return (
    <>
      <div className="messages" aria-live="polite">
        {turns.length === 0 && !needsLink && !needsPolicy && (
          <div className="empty">
            {account ? "Tell the agent what to trade." : walletConnected ? "Create your True Markets wallet (top right) to start trading." : "Connect your wallet (top right) to start trading."}
            <div className="chips" style={{ justifyContent: "center", marginTop: 12 }}>
              {EXAMPLES.map((e) => <button key={e} className="chip" onClick={() => setText(e)}>{e}</button>)}
            </div>
          </div>
        )}
        {turns.map((t, i) => (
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
              {t.quote && !t.result && (
                <div className="quote">
                  <div className="quote-title">Quote · review before signing</div>
                  <table className="result"><tbody>
                    {([
                      ["Action", <span className={`badge ${t.quote.side}`} key="a">{t.quote.side.toUpperCase()}</span>],
                      ["Asset", `${t.quote.symbol} (${t.quote.assetClass})`],
                      ["Amount", t.quote.amount],
                      ["Network / venue", `${t.quote.chain || "exchange"} · ${t.quote.venue}`],
                      ["Quote expires", new Date(t.quote.expiresAt).toLocaleTimeString()],
                    ] as [string, React.ReactNode][]).map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}
                  </tbody></table>
                  {!t.decided && (
                    <div className="quote-actions">
                      <button className="btn" disabled={busy} onClick={() => decide(t.id, t.quote!.quoteId, "sign")}>Sign</button>
                      <button className="btn ghost" disabled={busy} onClick={() => decide(t.id, t.quote!.quoteId, "cancel")}>Cancel</button>
                    </div>
                  )}
                  {t.decided === "cancelled" && <div className="note">Cancelled. Nothing was executed.</div>}
                  {!t.decided && <div className="note">⚠ Real transaction: Sign executes this order with real funds.</div>}
                </div>
              )}
              {t.result && <ResultTable r={t.result} />}
              {t.reply && !t.result && <div className="reply">{t.reply}</div>}
              {/* Only the latest question can be answered: the server keeps one waiting order per user. */}
              {t.chains && !t.busy && i === turns.length - 1 && (
                <div className="chips" role="group" aria-label="Choose a chain">
                  {t.chains.map((c) => (
                    <button key={c.chain} type="button" className="chip" disabled={!canPrompt || busy} onClick={() => send(c.label)}>
                      {c.label}{c.chainId !== undefined && ` · ${c.chainId}`}
                    </button>
                  ))}
                </div>
              )}
              {t.busy && t.steps.length === 0 && <div className="note">Agent is thinking…</div>}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      {needsLink && (
        <div className="chat-gate">
          <b>
            {status ? "Link your connected wallet to your True Markets wallet to start trading."
              : link?.error ? "Your wallet link on Base could not be checked. The chat stays locked until it can be."
              : "Checking your wallet link on Base…"}
          </b>
          <RegistryLink />
        </div>
      )}
      {needsPolicy && (
        <div className="chat-gate" role="status">
          <b>
            {policy.source ? "Set your trading policy first: save it on the Policy page to start trading."
              : policy.error ? "Your trading policy could not be checked. The chat stays locked until it can be."
              : "Checking your trading policy…"}
          </b>
          {policy.source && <div className="note">The default settings can be saved as they are.</div>}
          {policy.error && <div className="err">{policy.error}</div>}
          {policy.source && <button type="button" className="btn" onClick={onPolicy}>Go to the Policy page</button>}
          {/* A policy saved elsewhere, or confirmed late on Base, is noticed only by asking again. */}
          {(policy.source || policy.error) && <button type="button" className="link" onClick={checkPolicy}>{policy.error ? "Retry" : "Check again"}</button>}
        </div>
      )}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} disabled={!canPrompt || busy} placeholder={needsLink ? "Link your wallet on Base first" : needsPolicy ? "Set a trading policy first" : account ? "e.g. Buy $50 of SPY" : walletConnected ? "Create your True Markets wallet first" : "Connect a wallet first"} maxLength={500} />
        <button className="btn" disabled={!canPrompt || busy || !text.trim()}>Send</button>
      </form>
    </>
  );
}
