"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { Address, Hex } from "viem";
import type { RegistryInfo } from "@/components/types";
import type { Eip1193Provider } from "./eip6963";
import { sendCall, waitForReceipt, walletError } from "./evm";
import { api } from "./WalletContext";

export interface LinkState {
  info?: RegistryInfo;
  /** What is in progress, if anything. */
  busy?: string;
  error?: string;
  tx?: { hash: Hex; url?: string; status: "waiting" | "success" | "reverted" | "pending" };
}

/** Asks the server to read a confirmed link, which records it in the database. Its node can trail the wallet's. */
async function reportLink() {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await new Promise((res) => setTimeout(res, 2000));
    const info = await api<RegistryInfo>("/api/registry").catch(() => undefined);
    if (info?.status === "linked") return;
  }
}

/**
 * State of the on-chain wallet link, per account. It lives in the wallet provider, so a transaction in flight is
 * still tracked (and not sent twice) after the dialog that started it is closed.
 */
export function useRegistryLink() {
  const [states, setStates] = useState<Record<string, LinkState>>({});
  const running = useRef(new Set<string>());

  const patch = useCallback((id: string, next: LinkState) => setStates((s) => ({ ...s, [id]: { ...s[id], ...next } })), []);

  const refresh = useCallback(async (userId: string) => {
    if (running.current.has(userId)) return;
    try {
      const info = await api<RegistryInfo>("/api/registry");
      if (running.current.has(userId)) return;
      patch(userId, info.status === "linked" ? { info, error: undefined } : { info });
    } catch (e) {
      patch(userId, { error: (e as Error).message });
    }
  }, [patch]);

  /** Records the link, if the registry is on and has none yet. Never throws: failures are kept in the state. */
  const link = useCallback(async (userId: string, owner: Address, provider: Eip1193Provider | undefined) => {
    if (running.current.has(userId)) return;
    running.current.add(userId);
    patch(userId, { busy: "Preparing the Base transaction…", error: undefined, tx: undefined });
    try {
      const info = await api<RegistryInfo>("/api/registry", {});
      patch(userId, { info });
      if (!info.link) return;
      if (!provider) throw new Error("The wallet you signed in with was not found in this browser. Enable it and reload.");
      const { chain, to, data } = info.link;
      patch(userId, { busy: "Confirm in your wallet…" });
      const hash = await sendCall(provider, { chain, owner, to, data });
      const url = chain.explorer ? `${chain.explorer}/tx/${hash}` : undefined;
      patch(userId, { busy: "Confirming on Base…", tx: { hash, url, status: "waiting" } });
      const status = await waitForReceipt(provider, chain, hash);
      patch(userId, { tx: { hash, url, status }, ...(status === "success" && { info: { status: "linked", url: info.url } }) });
      // Not awaited: the link is on Base whether or not this succeeds.
      if (status === "success") void reportLink();
    } catch (e) {
      patch(userId, { error: walletError(e) });
    } finally {
      running.current.delete(userId);
      patch(userId, { busy: undefined });
    }
  }, [patch]);

  return useMemo(() => ({ states, refresh, link }), [states, refresh, link]);
}

export type RegistryLinks = ReturnType<typeof useRegistryLink>;
