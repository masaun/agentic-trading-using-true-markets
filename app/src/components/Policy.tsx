"use client";

import { useCallback, useEffect, useState } from "react";
import type { Address, Hex } from "viem";
import type { AssetClass, Side, TradingPolicy } from "@/app/api/policy/policy";
import type { PolicyView } from "@/app/api/policy/source";
import { ConnectPrompt } from "./ConnectButton";
import type { Account, EvmChain } from "./types";
import RegistryLink from "./wallet/RegistryLink";
import { api, useWallet } from "./wallet/WalletContext";
import { sendCall, waitForReceipt, walletError } from "./wallet/evm";
import "./Policy.css";

const SIDE_OPTIONS: { id: Side; label: string }[] = [{ id: "buy", label: "Buy" }, { id: "sell", label: "Sell" }];
/** Crypto is not offered, so a policy saved here does not allow it. */
const CLASS_OPTIONS: { id: AssetClass; label: string }[] = [{ id: "stock", label: "Stocks (including ETFs)" }];

/** The policy as the form holds it: text fields stay text until saved. */
interface Form {
  enabled: boolean;
  sides: Side[];
  assetClasses: AssetClass[];
  anyChain: boolean;
  chains: string[];
  allowed: string;
  blocked: string;
  maxOrderUsd: string;
  dailyUsd: string;
  dailyOrders: string;
}

const text = (n: number | null) => (n === null ? "" : String(n));

/** Asset classes and chains a policy names that cannot be selected here are left out. */
const toForm = (p: TradingPolicy, chains: PolicyView["chains"]): Form => ({
  enabled: p.enabled, sides: p.sides, assetClasses: p.assetClasses.filter((id) => CLASS_OPTIONS.some((o) => o.id === id)),
  anyChain: p.chains === null, chains: (p.chains ?? []).filter((id) => chains.some((c) => c.id === id)),
  allowed: p.allowedSymbols.join(", "), blocked: p.blockedSymbols.join(", "),
  maxOrderUsd: text(p.maxOrderUsd), dailyUsd: text(p.dailyUsd), dailyOrders: text(p.dailyOrders),
});

/** Empty means no limit. Anything that is not a number is sent as typed, so the server rejects it rather than dropping the limit. */
function limit(value: string): number | string | null {
  const v = value.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!v) return null;
  return Number.isFinite(Number(v)) ? Number(v) : v;
}

const tickers = (value: string) => value.toUpperCase().split(/[\s,]+/).filter(Boolean);

/** The request body of `POST` and `PUT /api/policy`. */
const toBody = (f: Form) => ({
  enabled: f.enabled, sides: f.sides, assetClasses: f.assetClasses,
  chains: f.anyChain ? null : f.chains,
  allowedSymbols: tickers(f.allowed), blockedSymbols: tickers(f.blocked),
  maxOrderUsd: limit(f.maxOrderUsd), dailyUsd: limit(f.dailyUsd), dailyOrders: limit(f.dailyOrders),
});

/** A form compared as it would be saved, whatever order its boxes were ticked in. */
const fingerprint = (f: Form) => {
  const b = toBody(f);
  return JSON.stringify({ ...b, sides: [...b.sides].sort(), assetClasses: [...b.assetClasses].sort(), chains: b.chains && [...b.chains].sort() });
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function Checks<T extends string>({ options, selected, onChange }: { options: { id: T; label: string }[]; selected: T[]; onChange: (next: T[]) => void }) {
  return (
    <div className="pl-checks">
      {options.map((o) => (
        <label key={o.id}>
          <input type="checkbox" checked={selected.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...selected, o.id] : selected.filter((v) => v !== o.id))} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

function Field({ label, hint, value, placeholder, decimal, onChange }: {
  label: string; hint: React.ReactNode; value: string; placeholder: string; decimal?: boolean; onChange: (v: string) => void;
}) {
  return (
    <label className="pl-field">
      <span>{label}</span>
      <input className="input" value={value} placeholder={placeholder} inputMode={decimal ? "decimal" : undefined} autoComplete="off" onChange={(e) => onChange(e.target.value)} />
      <span className="note">{hint}</span>
    </label>
  );
}

/** Where the policy in force is kept, and which wallets it belongs to. */
function Storage({ view }: { view: PolicyView }) {
  const { onchain, source, updatedAt } = view;
  if (!onchain) {
    return (
      <section className="card pl-card" aria-label="Storage">
        <div className="pl-store"><h3>Storage</h3><span className="badge">This server</span></div>
        <p className="note">{view.note ?? "No wallet registry is configured, so the policy is kept on this app's server, not on-chain."}</p>
      </section>
    );
  }
  // Until a policy is read from Base, the badge reports the wallet link, as the profile's "Wallet link on Base" card does.
  const badge = source === "base" ? "Read from on-chain (Base)" : onchain.linked ? "Linked" : "Your True Markets wallet has not linked to your connected wallet yet";
  return (
    <section className="card pl-card" aria-label="Storage">
      <div className="pl-store">
        <h3>Storage</h3>
        <span className={`badge ${source === "base" || onchain.linked ? "ok" : "warn"}`}>{badge}</span>
      </div>
      {source !== "base" && onchain.linked && <p className="note">Your connected wallet is linked to your True Markets wallet on Base.</p>}
      <dl className="pl-wallets">
        <div><dt>Connected wallet</dt><dd className="addr" title={onchain.connectedWallet}>{short(onchain.connectedWallet)}</dd></div>
        <div><dt>True Markets wallet</dt><dd className="addr" title={onchain.tradingWallet}>{short(onchain.tradingWallet)}</dd></div>
        <div><dt>Last saved</dt><dd>{updatedAt ? new Date(updatedAt).toLocaleString() : "Never"}</dd></div>
      </dl>
      {source !== "base" && (
        <p className="note">{source === "server" ? "The policy below is the one saved on this server. It applies until you save one to Base." : "No policy is saved: only the app's built-in checks apply."}</p>
      )}
      {onchain.linked ? (
        <a className="note" href={onchain.url} target="_blank" rel="noreferrer noopener">View the registry contract</a>
      ) : (
        <>
          <p className="note pl-warn">To save here, first link your True Markets wallet to your connected wallet on Base.</p>
          {/* Carries its own link to the contract. */}
          <RegistryLink />
        </>
      )}
    </section>
  );
}

/** Where the wallet owner sets the rules every Agent order must pass. */
export default function Policy({ account }: { account: Account | null }) {
  const { address, wallet, registry } = useWallet();
  const [view, setView] = useState<PolicyView | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");
  /** What a save is doing, if one is in progress. */
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState("");
  const [txUrl, setTxUrl] = useState("");
  const userId = account?.userId;
  const linkStatus = userId ? registry.states[userId]?.info?.status : undefined;

  const show = (v: PolicyView) => { setView(v); setForm(toForm(v.policy, v.chains)); };

  const load = useCallback(async () => {
    if (!userId) return;
    setError("");
    try {
      show(await api<PolicyView>("/api/policy"));
    } catch (e) {
      setError(`Could not load your policy: ${(e as Error).message}`);
    }
  }, [userId]);
  useEffect(() => { load(); }, [load]);
  // After linking, refresh what the page knows about the record without discarding edits.
  useEffect(() => {
    if (linkStatus !== "linked" || !view?.onchain || view.onchain.linked) return;
    api<PolicyView>("/api/policy").then(setView).catch(() => {});
  }, [linkStatus, view]);

  if (!account) {
    return (
      <div className="empty">
        <p>Connect your wallet to set the policy for your Agent&apos;s trades.</p>
        <ConnectPrompt />
      </div>
    );
  }
  if (!view || !form) {
    return error
      ? <div className="empty" role="alert"><span className="err">{error}</span>{" "}<button className="link" onClick={load}>Retry</button></div>
      : <div className="empty">Reading your policy…</div>;
  }

  const saving = !!progress;
  const onBase = !!view.onchain;
  const set = (patch: Partial<Form>) => { setForm({ ...form, ...patch }); setMessage(""); setError(""); };
  const dirty = fingerprint(form) !== fingerprint(toForm(view.policy, view.chains));
  // An unrecorded policy can be saved to Base as it is, and the defaults on the server: the chat needs a saved one.
  const canSave = !saving && (onBase ? view.onchain!.linked && (dirty || view.source !== "base") : dirty || view.source === "default");

  /** The connected wallet records the policy; it is then read back from the contract. */
  async function saveToBase(body: ReturnType<typeof toBody>) {
    if (!wallet || !address) throw new Error("The wallet you signed in with was not found in this browser. Enable it and reload.");
    setProgress("Preparing the Base transaction…");
    const { tx } = await api<{ tx: { chain: EvmChain; to: Address; data: Hex } }>("/api/policy", body);
    setProgress("Confirm in your wallet…");
    const hash = await sendCall(wallet.provider, { chain: tx.chain, owner: address, to: tx.to, data: tx.data });
    if (tx.chain.explorer) setTxUrl(`${tx.chain.explorer}/tx/${hash}`);
    setProgress("Confirming on Base…");
    const status = await waitForReceipt(wallet.provider, tx.chain, hash);
    if (status === "reverted") throw new Error("The transaction failed on-chain. The policy was not changed.");
    if (status === "pending") return setMessage("Not confirmed yet. Check the transaction, then reload before sending another.");
    setProgress("Reading it back from Base…");
    const before = view!.updatedAt;
    // The node the server reads can lag a few seconds behind the wallet's.
    for (let i = 0; i < 10; i++) {
      const next = await api<PolicyView>("/api/policy");
      if (next.source === "base" && next.updatedAt !== before) {
        show(next);
        return setMessage("Saved on Base. It applies from your next order or signature.");
      }
      await sleep(1500);
    }
    setMessage("Confirmed, but the server does not see it yet. Reload in a moment.");
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    setProgress("Saving…");
    setError("");
    setMessage("");
    setTxUrl("");
    try {
      if (onBase) await saveToBase(toBody(form!));
      else {
        show(await api<PolicyView>("/api/policy", toBody(form!), "PUT"));
        setMessage("Saved. It applies from your next order or signature.");
      }
    } catch (e) {
      setError(walletError(e));
    } finally {
      setProgress("");
    }
  }

  const { usage, serverMaxOrderUsd, defaults, chains } = view;
  const unread = "Used: unavailable";
  return (
    <form className="policy" onSubmit={save}>
      <div className="pl-head">
        <div>
          <h2>Trading policy</h2>
          <p className="muted">Every order for your account must pass these rules, from the chat or the command line. They are checked on the server before a quote and again when you click Sign. The Agent can read them but cannot change them.</p>
        </div>
        {!view.policy.enabled && <span className="pill warn">Agent trading paused</span>}
      </div>

      {view.source === "default" && <p className="note pl-warn">The chat is locked until you save a policy. The default settings below can be saved as they are.</p>}

      <Storage view={view} />

      {/* Locked while saving, so that an edit made then is not overwritten by the answer. */}
      <fieldset className="pl-body" disabled={saving}>
        <section className="card pl-card" aria-labelledby="pl-agent">
          <h3 id="pl-agent">Agent trading</h3>
          <div className="pl-checks">
            <label><input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />Allow the Agent to trade</label>
          </div>
          <p className="note">Off pauses all orders, including quotes waiting for your signature. Deposits and withdrawals are not affected.</p>
        </section>

        <section className="card pl-card" aria-labelledby="pl-limits">
          <h3 id="pl-limits">Spending limits</h3>
          <div className="pl-fields">
            <Field label="Max per order (USD)" decimal value={form.maxOrderUsd} placeholder="No limit" onChange={(maxOrderUsd) => set({ maxOrderUsd })}
              hint={serverMaxOrderUsd === null ? "Applies to buys and sells." : `Cannot exceed the server's ${money(serverMaxOrderUsd)} cap on dollar orders.`} />
            <Field label="Max per 24 hours (USD)" decimal value={form.dailyUsd} placeholder="No limit" onChange={(dailyUsd) => set({ dailyUsd })}
              hint={usage ? `Used: ${money(usage.usd)}${usage.unvalued ? ` plus ${usage.unvalued} order(s) without a dollar value` : ""}` : unread} />
            <Field label="Max orders per 24 hours" decimal value={form.dailyOrders} placeholder="No limit" onChange={(dailyOrders) => set({ dailyOrders })}
              hint={usage ? `Used: ${usage.orders}${usage.truncated ? " or more" : ""}` : unread} />
          </div>
          {view.usageError && <p className="note pl-warn">The order history could not be read, so orders are refused while a 24-hour limit is set. {view.usageError}</p>}
          <p className="note">The 24-hour limits count buys and sells in your True Markets order history, except failed orders and cancelled ones that traded nothing. An order given in shares is valued with a True Markets quote.</p>
        </section>

        <section className="card pl-card" aria-labelledby="pl-assets">
          <h3 id="pl-assets">What the Agent may trade</h3>
          <div className="pl-group" role="group" aria-label="Sides"><span>Sides</span><Checks options={SIDE_OPTIONS} selected={form.sides} onChange={(sides) => set({ sides })} /></div>
          <div className="pl-group" role="group" aria-label="Asset classes"><span>Asset classes</span><Checks options={CLASS_OPTIONS} selected={form.assetClasses} onChange={(assetClasses) => set({ assetClasses })} /></div>
          <div className="pl-fields">
            <Field label="Allowed tickers" value={form.allowed} placeholder="Any ticker" onChange={(allowed) => set({ allowed })}
              hint="Up to 50, comma separated, such as SPY, AAPL. Empty allows any." />
            <Field label="Blocked tickers" value={form.blocked} placeholder="None" onChange={(blocked) => set({ blocked })}
              hint="Up to 50. Wins over the allowed list." />
          </div>
          <p className="note">A share&apos;s ticker also covers its issuer listings: AAPL covers AAPLC, AAPLX and AAPLON.</p>
        </section>

        <section className="card pl-card" aria-labelledby="pl-chains">
          <h3 id="pl-chains">Chains</h3>
          <div className="pl-checks">
            <label><input type="radio" name="pl-chains" checked={form.anyChain} onChange={() => set({ anyChain: true })} />Any chain</label>
            <label><input type="radio" name="pl-chains" checked={!form.anyChain} onChange={() => set({ anyChain: false })} />Only the ones I select</label>
          </div>
          {!form.anyChain && <Checks options={chains} selected={form.chains} onChange={(next) => set({ chains: next })} />}
          <p className="note">These are the True Markets chains for spot orders. The app trades on-chain only, not on the True Markets exchange. You still choose the chain of each order.</p>
        </section>
      </fieldset>

      {onBase && <p className="note">Saving sends a transaction on Base from your connected wallet, which pays the fee. The policy, ticker lists and limits included, is public and permanent.</p>}
      <div className="pl-actions">
        <button className="btn" disabled={!canSave}>{progress || (onBase ? "Save to on-chain (Base)" : "Save policy")}</button>
        <button type="button" className="btn ghost" disabled={!dirty || saving} onClick={() => { setForm(toForm(view.policy, chains)); setError(""); }}>Discard changes</button>
        <button type="button" className="btn ghost" disabled={saving || fingerprint(form) === fingerprint(toForm(defaults, chains))} onClick={() => set(toForm(defaults, chains))}>Reset to defaults</button>
        <span role="status" className="note">
          {message || (dirty && !saving ? "Unsaved changes: your saved policy still applies." : "")}{" "}
          {txUrl && <a href={txUrl} target="_blank" rel="noreferrer noopener">View transaction</a>}
        </span>
      </div>
      {error && <div className="err" role="alert">{error}</div>}
    </form>
  );
}
