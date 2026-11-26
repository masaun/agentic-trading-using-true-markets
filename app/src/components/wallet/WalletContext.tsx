"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Address } from "viem";
import type { Account } from "@/components/types";
import ConnectModal from "./ConnectModal";
import FundsModal from "./FundsModal";
import { useWalletProviders, type ProviderDetail } from "./eip6963";
import { chainId, requestAccount, signMessage } from "./evm";
import { useRegistryLink, type RegistryLinks } from "./useRegistryLink";

/** The chosen wallet's rdns, to find it again after a reload. */
const LAST = "tm.wallet";

export type FundsTab = "deposit" | "withdraw";

interface WalletState {
  /** False until the server has said who is signed in. */
  ready: boolean;
  /** False when the server lacks True Markets credentials, so accounts and orders cannot work. */
  configured: boolean;
  /** Address of the signed-in browser wallet. */
  address: Address | null;
  /** True Markets account, once created. */
  account: Account | null;
  providers: ProviderDetail[];
  /** The announced provider behind the session, when it could be found. */
  wallet: ProviderDetail | null;
  /** Changes after every deposit or withdrawal, so balances can be reloaded. */
  fundsVersion: number;
  /** On-chain record (Base) of which True Markets wallets belong to the signed-in wallet. */
  registry: RegistryLinks;
  /** Connects the wallet, then signs in with it. Throws with the wallet's or the server's reason. */
  login: (detail: ProviderDetail) => Promise<void>;
  logout: () => Promise<void>;
  createAccount: () => Promise<void>;
  openConnect: () => void;
  openFunds: (tab: FundsTab) => void;
  fundsChanged: () => void;
}

const Context = createContext<WalletState | null>(null);

export function useWallet() {
  const value = useContext(Context);
  if (!value) throw new Error("useWallet needs <WalletProvider>");
  return value;
}

export async function api<T>(url: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  const r = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error ?? `Request failed (HTTP ${r.status})`) + (j.requestId ? ` (request_id ${j.requestId})` : ""));
  return j;
}

interface SessionResponse { wallet: Address | null; user: Account | null; configured: boolean }

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const providers = useWalletProviders();
  const [session, setSession] = useState<SessionResponse>({ wallet: null, user: null, configured: true });
  const [ready, setReady] = useState(false);
  const [rdns, setRdns] = useState<string | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [funds, setFunds] = useState<FundsTab | null>(null);
  const [fundsVersion, setFundsVersion] = useState(0);
  const address = session.wallet;
  const wallet = (address && providers.find((p) => p.info.rdns === rdns)) || null;
  /** True while signing in, when the wallet's account events are expected. */
  const signingIn = useRef(false);
  const registry = useRegistryLink();
  const { link } = registry;

  useEffect(() => {
    setRdns(localStorage.getItem(LAST));
    api<SessionResponse>("/api/account").then(setSession).catch(() => {}).finally(() => setReady(true));
  }, []);

  const logout = useCallback(async () => {
    setFunds(null);
    setConnectOpen(false);
    await api("/api/account", undefined, "DELETE").catch(() => {});
    localStorage.removeItem(LAST);
    setRdns(null);
    setSession((s) => ({ ...s, wallet: null, user: null }));
  }, []);

  const login = useCallback(async (detail: ProviderDetail) => {
    signingIn.current = true;
    try {
      const account = await requestAccount(detail.provider);
      const { nonce, message } = await api<{ nonce: string; message: string }>("/api/auth/nonce", { address: account, chainId: await chainId(detail.provider) });
      const signature = await signMessage(detail.provider, account, message);
      const result = await api<SessionResponse>("/api/auth/verify", { nonce, signature });
      localStorage.setItem(LAST, detail.info.rdns);
      setRdns(detail.info.rdns);
      setSession(result);
    } finally {
      signingIn.current = false;
    }
  }, []);

  const createAccount = useCallback(async () => {
    const result = await api<SessionResponse>("/api/account", {});
    setSession(result);
    // Not awaited: the account exists whether or not the user confirms the Base transaction.
    if (result.user && result.wallet) void link(result.user.userId, result.wallet, wallet?.provider);
  }, [link, wallet]);

  // The session belongs to one address: end it when the wallet moves to another account or revokes access.
  useEffect(() => {
    if (!wallet || !address) return;
    const { provider } = wallet;
    const check = (accounts: string[]) => {
      if (!signingIn.current && accounts?.[0]?.toLowerCase() !== address.toLowerCase()) logout();
    };
    provider.on?.("accountsChanged", check);
    // The account may have changed while the page was closed. A locked wallet reports none, which says nothing.
    provider.request({ method: "eth_accounts" }).then((a: string[]) => { if (a?.length) check(a); }).catch(() => {});
    return () => provider.removeListener?.("accountsChanged", check);
  }, [wallet, address, logout]);

  const value = useMemo<WalletState>(() => ({
    ready, configured: session.configured, address, account: session.user, providers, wallet, fundsVersion, registry,
    login, logout, createAccount,
    openConnect: () => setConnectOpen(true),
    openFunds: setFunds,
    fundsChanged: () => setFundsVersion((v) => v + 1),
  }), [ready, session, address, providers, wallet, fundsVersion, registry, login, logout, createAccount]);

  return (
    <Context.Provider value={value}>
      {children}
      {connectOpen && <ConnectModal onClose={() => setConnectOpen(false)} />}
      {funds && session.user && <FundsModal key={session.user.userId} tab={funds} onTab={setFunds} onClose={() => setFunds(null)} />}
    </Context.Provider>
  );
}
