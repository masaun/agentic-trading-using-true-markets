"use client";

import { useCallback, useEffect, useState } from "react";
import type { AssetKind, PolicyView, Side, TradingPolicy } from "@/app/api/policy/policy";
import { ConnectPrompt } from "./ConnectButton";
import type { Account } from "./types";
import { api } from "./wallet/WalletContext";
import "./Policy.css";

const SIDE_OPTIONS: { id: Side; label: string }[] = [{ id: "buy", label: "Buy" }, { id: "sell", label: "Sell" }];
const KIND_OPTIONS: { id: AssetKind; label: string }[] = [
  { id: "stock", label: "Stocks" },
  { id: "etf", label: "ETFs" },
  { id: "other", label: "Other (crypto, stablecoins)" },
];

/** The policy as the form holds it: text fields stay text until saved. */
interface Form {
  enabled: boolean;
  sides: Side[];
  assetKinds: AssetKind[];
  anyChain: boolean;
  chains: string[];
  allowed: string;
  blocked: string;
  maxOrderUsd: string;
  dailyUsd: string;
  dailyOrders: string;
}

const text = (n: number | null) => (n === null ? "" : String(n));

const toForm = (p: TradingPolicy): Form => ({
  enabled: p.enabled, sides: p.sides, assetKinds: p.assetKinds,
  anyChain: p.chains === null, chains: p.chains ?? [],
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

/** The request body of `PUT /api/policy`. */
const toBody = (f: Form) => ({
  enabled: f.enabled, sides: f.sides, assetKinds: f.assetKinds,
  chains: f.anyChain ? null : f.chains,
  allowedSymbols: tickers(f.allowed), blockedSymbols: tickers(f.blocked),
  maxOrderUsd: limit(f.maxOrderUsd), dailyUsd: limit(f.dailyUsd), dailyOrders: limit(f.dailyOrders),
});

/** A form compared as it would be saved, whatever order its boxes were ticked in. */
const fingerprint = (f: Form) => {
  const b = toBody(f);
  return JSON.stringify({ ...b, sides: [...b.sides].sort(), assetKinds: [...b.assetKinds].sort(), chains: b.chains && [...b.chains].sort() });
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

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

/** Where the wallet owner sets the rules every Agent order must pass. */
export default function Policy({ account }: { account: Account | null }) {
  const [view, setView] = useState<PolicyView | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const userId = account?.userId;

  const show = (v: PolicyView) => { setView(v); setForm(toForm(v.policy)); };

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
      : <div className="empty">Loading…</div>;
  }

  const set = (patch: Partial<Form>) => { setForm({ ...form, ...patch }); setSaved(false); setError(""); };
  const dirty = fingerprint(form) !== fingerprint(toForm(view.policy));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      show(await api<PolicyView>("/api/policy", toBody(form!), "PUT"));
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const { usage, serverMaxOrderUsd } = view;
  return (
    <form className="policy" onSubmit={save}>
      <div className="pl-head">
        <div>
          <h2>Trading policy</h2>
          <p className="muted">Every order for your account must pass these rules, from the chat or the command line. They are checked on the server before a quote and again when you click Sign. The Agent can read them but cannot change them.</p>
        </div>
        {!view.policy.enabled && <span className="pill warn">Agent trading paused</span>}
      </div>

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
              hint={`Used: ${money(usage.usd)}${usage.unvalued ? ` plus ${usage.unvalued} order(s) without a dollar value` : ""}`} />
            <Field label="Max orders per 24 hours" decimal value={form.dailyOrders} placeholder="No limit" onChange={(dailyOrders) => set({ dailyOrders })}
              hint={`Used: ${usage.orders}`} />
          </div>
          <p className="note">The 24-hour limits count signed orders, buys and sells, except failed and cancelled ones. An order given in shares is valued at the latest market price, so its figure is an estimate. It is refused if a dollar limit is set and no price is available.</p>
        </section>

        <section className="card pl-card" aria-labelledby="pl-assets">
          <h3 id="pl-assets">What the Agent may trade</h3>
          <div className="pl-group" role="group" aria-label="Sides"><span>Sides</span><Checks options={SIDE_OPTIONS} selected={form.sides} onChange={(sides) => set({ sides })} /></div>
          <div className="pl-group" role="group" aria-label="Asset types"><span>Asset types</span><Checks options={KIND_OPTIONS} selected={form.assetKinds} onChange={(assetKinds) => set({ assetKinds })} /></div>
          <div className="pl-fields">
            <Field label="Allowed tickers" value={form.allowed} placeholder="Any ticker" onChange={(allowed) => set({ allowed })}
              hint="Comma separated, such as SPY, AAPL. Empty allows any." />
            <Field label="Blocked tickers" value={form.blocked} placeholder="None" onChange={(blocked) => set({ blocked })}
              hint="Wins over the allowed list." />
          </div>
          <p className="note">A share&apos;s ticker also covers its issuer listings: AAPL covers AAPLC, AAPLX and AAPLON.</p>
        </section>

        <section className="card pl-card" aria-labelledby="pl-chains">
          <h3 id="pl-chains">Chains</h3>
          <div className="pl-checks">
            <label><input type="radio" name="pl-chains" checked={form.anyChain} onChange={() => set({ anyChain: true })} />Any chain</label>
            <label><input type="radio" name="pl-chains" checked={!form.anyChain} onChange={() => set({ anyChain: false })} />Only the ones I select</label>
          </div>
          {!form.anyChain && <Checks options={view.chains} selected={form.chains} onChange={(chains) => set({ chains })} />}
          <p className="note">You still choose the chain of each order. The Agent offers only the allowed ones.</p>
        </section>
      </fieldset>

      <div className="pl-actions">
        <button className="btn" disabled={!dirty || saving}>{saving ? "Saving…" : "Save policy"}</button>
        <button type="button" className="btn ghost" disabled={!dirty || saving} onClick={() => { setForm(toForm(view.policy)); setError(""); }}>Discard changes</button>
        <button type="button" className="btn ghost" disabled={saving || fingerprint(form) === fingerprint(toForm(view.defaults))} onClick={() => set(toForm(view.defaults))}>Reset to defaults</button>
        <span role="status" className="note">{dirty ? "Unsaved changes: your saved policy still applies." : saved ? "Saved. It applies from your next order or signature." : ""}</span>
      </div>
      {error && <div className="err" role="alert">{error}</div>}
    </form>
  );
}
