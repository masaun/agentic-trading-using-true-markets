"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentEvent, AskOption, ChainOption, LendQuote, LendTx, StepEvent, TradeQuote, TradeResult } from "@/app/api/agent/types";
import type { LoadedPolicy } from "@/app/api/policy/source";
import ResultTable from "./ResultTable";
import type { Account, EvmChain, TxLink } from "./types";
import RegistryLink from "./wallet/RegistryLink";
import { sendCall, walletError, waitForReceipt } from "./wallet/evm";
import { api, useWallet } from "./wallet/WalletContext";

interface LendDone { action: LendQuote["action"]; symbol: string; amount: string; txs: TxLink[]; next?: string }
interface Turn { id: number; prompt: string; steps: StepEvent[]; reply?: string; result?: TradeResult; quote?: TradeQuote; lend?: LendQuote; lendDone?: LendDone; chains?: ChainOption[]; options?: AskOption[]; approval?: boolean; decided?: "signing" | "cancelled" | "done"; busy: boolean }

const EXAMPLES = ["Buy $50 of SPY", "Buy 2 shares of NVDA", "Sell $25 of TSLA"];
/** Aave V4 (Base) prompts, shown under the trade examples so a user can see how to lend, borrow and repay. */
const AAVE_EXAMPLES = [
  { label: "Lend", prompt: "Lend 1 TSLAC" },
  { label: "Borrow", prompt: "Borrow 50 USDC" },
  { label: "Repay", prompt: "Repay 50 USDC" },
];

export default function Chat({ account, walletConnected, onSymbol, onPolicy, examples = EXAMPLES, placeholder = "e.g. Buy $50 of SPY", onLendingDone }: {
  account: Account | null; walletConnected: boolean; onSymbol: (s: string) => void; onPolicy: () => void;
  /** Example prompts and the input hint: the Lending page shows its own. */
  examples?: string[]; placeholder?: string;
  /** Called after a loan action was sent, so the page can reload the position. */
  onLendingDone?: () => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [turns]);

  const { registry, wallet, address, fundsChanged } = useWallet();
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
  async function consume(id: number, res: Response): Promise<Extract<AgentEvent, { type: "txs" }> | undefined> {
    let txs: Extract<AgentEvent, { type: "txs" }> | undefined;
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
        else if (e.type === "options") patch(id, (t) => ({ ...t, options: e.options }));
        else if (e.type === "quote") patch(id, (t) => ({ ...t, quote: e.quote }));
        else if (e.type === "result") patch(id, (t) => ({ ...t, result: e.result }));
        else if (e.type === "lend") patch(id, (t) => ({ ...t, lend: e.quote }));
        else if (e.type === "txs") txs = e;
        else if (e.type === "approval") patch(id, (t) => ({ ...t, approval: true }));
        else if (e.type === "reply") patch(id, (t) => ({ ...t, reply: e.text }));
      }
    }
    return txs;
  }

  const upsertStep = (id: number, s: StepEvent) =>
    patch(id, (t) => ({ ...t, steps: t.steps.some((x) => x.id === s.id) ? t.steps.map((x) => (x.id === s.id ? s : x)) : [...t.steps, s] }));

  /** The connected wallet sends the Aave transactions one by one: the True Markets wallet cannot sign contract calls. */
  async function sendLoanTxs(id: number, e: { action: LendQuote["action"]; symbol: string; amount: string; chain: EvmChain; txs: LendTx[]; next?: string }) {
    if (!wallet || !address) throw new Error("Connect your wallet to sign the Aave transactions.");
    const sent: TxLink[] = [];
    for (const [i, tx] of e.txs.entries()) {
      const label = `Confirm in your wallet (${i + 1}/${e.txs.length}): ${tx.label}`;
      upsertStep(id, { type: "step", id: `wtx${i}`, label, status: "running" });
      try {
        const hash = await sendCall(wallet.provider, { chain: e.chain, owner: address, to: tx.to, data: tx.data, value: tx.value as `0x${string}` });
        sent.push({ chain: "base", hash, url: e.chain.explorer ? `${e.chain.explorer}/tx/${hash}` : undefined });
        upsertStep(id, { type: "step", id: `wtx${i}`, label, status: "running", detail: "Waiting for the transaction to be mined" });
        const status = await waitForReceipt(wallet.provider, e.chain, hash);
        if (status === "reverted") throw new Error("The transaction reverted on Base.");
        upsertStep(id, { type: "step", id: `wtx${i}`, label, status: "done", detail: status === "pending" ? "Sent, not mined yet" : undefined });
      } catch (err) {
        upsertStep(id, { type: "step", id: `wtx${i}`, label, status: "error", detail: walletError(err) });
        patch(id, (t) => ({ ...t, reply: `The ${e.action} was not completed: ${walletError(err)}${sent.length ? " Earlier transactions of this action were sent." : ""}`, lendDone: sent.length ? { action: e.action, symbol: e.symbol, amount: e.amount, txs: sent } : undefined }));
        recordLoan(e, sent);
        return;
      }
    }
    patch(id, (t) => ({ ...t, lendDone: { action: e.action, symbol: e.symbol, amount: e.amount, txs: sent, next: e.next } }));
    recordLoan(e, sent);
  }

  /** Adds the action to the Lending / Borrowing history. The history is a convenience: a failure to save must not undo the action. */
  function recordLoan(e: { action: LendQuote["action"]; symbol: string; amount: string }, sent: TxLink[]) {
    if (!sent.length) return;
    fetch("/api/lending/history", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: e.action, symbol: e.symbol, amount: e.amount, txs: sent.map((t) => ({ hash: t.hash })) }) }).catch(() => {});
  }

  /** Sign / Cancel on a loan quote. Sign: the server moves tokens if needed, then the connected wallet signs the Aave transactions. */
  async function decideLend(id: number, quoteId: string, decision: "sign" | "cancel") {
    if (busy) return;
    setBusy(true);
    patch(id, (t) => ({ ...t, busy: true, decided: decision === "sign" ? "signing" : "cancelled" }));
    try {
      const txs = await consume(id, await fetch("/api/lending/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quoteId, decision }) }));
      if (txs) await sendLoanTxs(id, txs);
    } catch (e: any) {
      patch(id, (t) => ({ ...t, reply: `Connection error: ${e.message}` }));
    } finally {
      patch(id, (t) => ({ ...t, busy: false, decided: t.decided === "signing" ? "done" : t.decided })); setBusy(false);
      if (decision === "sign") { fundsChanged(); onLendingDone?.(); }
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
              {examples.map((e) => <button key={e} className="chip" onClick={() => setText(e)}>{e}</button>)}
            </div>
            {examples === EXAMPLES && (
              <>
                <div style={{ marginTop: 16 }}>Tell the agent what to lend, borrow and repay on Aave V4's Coinbase Stocks Market (on Base).</div>
                <div className="chips" style={{ justifyContent: "center", marginTop: 8 }}>
                  {AAVE_EXAMPLES.map((e) => <button key={e.prompt} className="chip" title={e.label} onClick={() => setText(e.prompt)}>{e.label}: “{e.prompt}”</button>)}
                </div>
              </>
            )}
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
              {t.lend && !t.lendDone && (
                <div className="quote">
                  <div className="quote-title">{t.lend.action === "transfer" ? "Transfer quote · True Markets wallet → connected wallet" : t.lend.action === "send" ? "Deposit quote · connected wallet → True Markets wallet" : "Loan quote · Aave V4 on Base"} · review before signing</div>
                  <table className="result"><tbody>
                    {t.lend.rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}
                    <tr><th>Quote expires</th><td>{new Date(t.lend.expiresAt).toLocaleTimeString()}</td></tr>
                  </tbody></table>
                  {!t.decided && (
                    <div className="quote-actions">
                      <button className="btn" disabled={busy} onClick={() => decideLend(t.id, t.lend!.quoteId, "sign")}>Sign</button>
                      <button className="btn ghost" disabled={busy} onClick={() => decideLend(t.id, t.lend!.quoteId, "cancel")}>Cancel</button>
                    </div>
                  )}
                  {t.decided === "cancelled" && <div className="note">Cancelled. Nothing was executed.</div>}
                  {!t.decided && <div className="note">{t.lend.action === "transfer"
                    ? "⚠ Real transaction: Sign moves real funds to your connected wallet."
                    : t.lend.action === "send"
                    ? "⚠ Real transaction: Sign opens your wallet to send real funds to your True Markets wallet."
                    : "⚠ Real transactions: Sign moves real funds, and your connected wallet will ask you to confirm each Aave transaction. Borrowing can lead to liquidation."}</div>}
                </div>
              )}
              {t.lendDone && (
                <div className="quote">
                  <div className="quote-title">{t.lendDone.action === "send" ? "Deposit sent · connected wallet → True Markets wallet" : "Loan action sent · Aave V4 on Base"}</div>
                  <table className="result"><tbody>
                    <tr><th>Action</th><td>{t.lendDone.action.toUpperCase()}</td></tr>
                    <tr><th>Amount</th><td>{t.lendDone.amount} {t.lendDone.symbol}</td></tr>
                    <tr><th>Transactions</th><td>{t.lendDone.txs.map((x) => <div key={x.hash} className="addr">{x.url ? <a href={x.url} target="_blank" rel="noreferrer noopener">{x.hash}</a> : x.hash}</div>)}</td></tr>
                  </tbody></table>
                  {t.lendDone.next && !t.reply?.startsWith("The ") && <div className="note">{t.lendDone.next}</div>}
                </div>
              )}
              {t.result && <ResultTable r={t.result} />}
              {t.reply && !t.result && (!t.lendDone || t.reply.startsWith("The ")) && <div className="reply">{t.reply}</div>}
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
              {/* Answers to the Agent's question. Typing another message works too. */}
              {t.options && !t.busy && i === turns.length - 1 && (
                <div className="chips options" role="group" aria-label="Choose an answer">
                  {t.options.map((o) => (
                    <button key={o.prompt} type="button" className="chip" disabled={!canPrompt || busy} onClick={() => send(o.prompt)}>{o.label}</button>
                  ))}
                </div>
              )}
              {/* Like a chain question, only the latest one can be answered. */}
              {t.approval && !t.busy && i === turns.length - 1 && (
                <div className="chips" role="group" aria-label="Approve or stop">
                  {["Yes", "No"].map((a) => <button key={a} type="button" className="chip" disabled={!canPrompt || busy} onClick={() => send(a)}>{a}</button>)}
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
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} disabled={!canPrompt || busy} placeholder={needsLink ? "Link your wallet on Base first" : needsPolicy ? "Set a trading policy first" : account ? placeholder : walletConnected ? "Create your True Markets wallet first" : "Connect a wallet first"} maxLength={500} />
        <button className="btn" disabled={!canPrompt || busy || !text.trim()}>Send</button>
      </form>
    </>
  );
}
