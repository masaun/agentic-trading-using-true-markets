/** The policy in force for a user, and how it is shown. */
import { chainLabel } from "../truemarkets/chains";
import type { StoredUser } from "../truemarkets/store";
import { onchainInfo, policyRegistry, readPolicy, type OnchainInfo, type RegistryState } from "./onchain";
import { DEFAULT_POLICY, ORDER_CHAINS, serverMaxOrderUsd, storedPolicy, usd, type TradingPolicy, type Usage } from "./policy";
import { loadUsage } from "./usage";

export interface LoadedPolicy {
  policy: TradingPolicy;
  /** "base": the record in the registry. "server": the user store. "default": nothing was saved. */
  source: "base" | "server" | "default";
  /** When the Base record was last written. */
  updatedAt?: string;
}

/** viem's long messages can carry the RPC URL and its API key, so only the short one is passed on. */
export const readableError = (e: any): string => e?.shortMessage ?? e?.message ?? String(e);

/**
 * The record on Base wins. The server's copy applies only while the owner has none there. If Base cannot be read this
 * throws: the caller must refuse the order rather than fall back to looser rules.
 */
async function load(user: StoredUser, state: RegistryState): Promise<LoadedPolicy> {
  const onchain = state.registry && (await readPolicy(state.registry, user));
  if (onchain) return { ...onchain, source: "base" };
  return { policy: storedPolicy(user), source: user.policy ? "server" : "default" };
}

export async function loadPolicy(user: StoredUser): Promise<LoadedPolicy> {
  return load(user, await policyRegistry());
}

/** What `GET /api/policy` returns to the Policy page. */
export interface PolicyView extends LoadedPolicy {
  defaults: TradingPolicy;
  /** Null if MAX_ORDER_USD is not a number. */
  serverMaxOrderUsd: number | null;
  chains: { id: string; label: string }[];
  /** Null if the order history could not be read. */
  usage: Usage | null;
  usageError?: string;
  /** Present when policies are stored in the registry on Base. */
  onchain?: OnchainInfo;
  /** Why they are not, although a registry address is set. */
  note?: string;
}

export async function policyView(user: StoredUser): Promise<PolicyView> {
  const state = await policyRegistry();
  const [loaded, onchain, used] = await Promise.all([
    load(user, state),
    state.registry && onchainInfo(state.registry, user),
    loadUsage(user).then((usage) => ({ usage, usageError: undefined }), (e) => ({ usage: null, usageError: readableError(e) })),
  ]);
  const max = serverMaxOrderUsd();
  return {
    ...loaded,
    ...used,
    onchain,
    note: state.registry ? undefined : state.note,
    defaults: DEFAULT_POLICY,
    serverMaxOrderUsd: Number.isFinite(max) ? max : null,
    chains: ORDER_CHAINS.map((id) => ({ id, label: chainLabel(id) })),
  };
}

const SOURCES = { base: "recorded on Base", server: "kept on the app's server, not on Base", default: "defaults, nothing saved" };

/** The policy in words, for the `policy` command. */
export function describePolicy(view: PolicyView): string {
  const { policy: p, usage } = view;
  const limit = (n: number | null) => (n === null ? "no limit" : usd(n));
  return [
    `Policy: ${SOURCES[view.source]}${view.updatedAt ? ` (updated ${view.updatedAt})` : ""}`,
    `Agent trading: ${p.enabled ? "on" : "paused"}`,
    `Sides: ${p.sides.join(", ")}`,
    `Asset classes: ${p.assetClasses.join(", ") || "none"}`,
    `Chains: ${p.chains ? p.chains.map(chainLabel).join(", ") || "none" : "any"}`,
    `Allowed tickers: ${p.allowedSymbols.join(", ") || "any"}`,
    `Blocked tickers: ${p.blockedSymbols.join(", ") || "none"}`,
    `Per order: ${limit(p.maxOrderUsd)}${view.serverMaxOrderUsd === null ? "" : ` (server limit on dollar orders: ${usd(view.serverMaxOrderUsd)})`}`,
    `Per 24 hours: ${limit(p.dailyUsd)}, ${p.dailyOrders === null ? "any number of orders" : `${p.dailyOrders} order(s)`}`,
    usage ? `Used in the last 24 hours: ${usd(usage.usd)} in ${usage.orders} order(s)` : `Use in the last 24 hours: unavailable (${view.usageError})`,
    "Only the wallet owner can change this, on the Policy page.",
  ].join("\n");
}
