"use client";

/** Multi Injected Provider Discovery: https://eips.ethereum.org/EIPS/eip-6963 */
import { useSyncExternalStore } from "react";

/** EIP-1193 provider. */
export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] | object }): Promise<any>;
  on?(event: string, listener: (...args: any[]) => void): void;
  removeListener?(event: string, listener: (...args: any[]) => void): void;
}

export interface ProviderInfo {
  /** Unique per page load. */
  uuid: string;
  name: string;
  /** Data URI image. */
  icon: string;
  /** Reverse domain name; stable across page loads. */
  rdns: string;
}

export interface ProviderDetail {
  info: ProviderInfo;
  provider: Eip1193Provider;
}

const NONE: ProviderDetail[] = [];
let providers = NONE;
const listeners = new Set<() => void>();

function onAnnounce(event: Event) {
  const detail = (event as CustomEvent<ProviderDetail>).detail;
  if (!detail?.info?.uuid || !detail.info.name || typeof detail.provider?.request !== "function") return;
  // Wallets announce again on every request, so the same one arrives many times.
  if (providers.some((p) => p.info.uuid === detail.info.uuid)) return;
  providers = [...providers, detail];
  listeners.forEach((l) => l());
}

/** Asks every installed wallet to announce itself. */
export function requestProviders() {
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}

function subscribe(listener: () => void) {
  if (!listeners.size) window.addEventListener("eip6963:announceProvider", onAnnounce);
  listeners.add(listener);
  // Listen first, then ask: wallets answer synchronously.
  requestProviders();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener("eip6963:announceProvider", onAnnounce);
  };
}

/** Wallets that have announced themselves, in order of arrival. */
export function useWalletProviders() {
  return useSyncExternalStore(subscribe, () => providers, () => NONE);
}
