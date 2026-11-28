/**
 * Trading policies in TrueMarketsWalletRegistry on Base (contracts/), one per connected wallet and True Markets EVM
 * wallet. The server only reads the chain and prepares the call; the connected wallet sends it and pays the fee.
 */
import { encodeFunctionData, getAddress, hexToString, isAddress, parseAbi, stringToHex, type Address, type Hex } from "viem";
import { base } from "viem/chains";
import { evmChain } from "../truemarkets/chains";
import type { StoredUser } from "../truemarkets/store";
import { RegistryError, baseClient, registryDeployed, tradingWallets } from "../registry/registry";
import { ASSET_CLASSES, ORDER_CHAINS, SIDES, cents, type TradingPolicy } from "./policy";
import type { EvmChain } from "@/components/types";

const abi = parseAbi([
  "struct Link { address evmWallet; uint64 linkedAt; bytes32 solanaWallet; }",
  "struct Policy { bool enabled; uint8 sides; uint8 assetClasses; bool anyChain; uint16 chains; uint64 maxOrderCents; uint64 dailyCents; uint16 dailyOrders; bytes12[] allowedSymbols; bytes12[] blockedSymbols; }",
  "function linkOf(address connectedWallet) view returns (Link)",
  "function setPolicy(address evmWallet, Policy policy)",
  "function policyOf(address connectedWallet, address evmWallet) view returns (Policy policy, uint64 updatedAt)",
  "error NotLinked(address connectedWallet)",
  "error WalletMismatch(address evmWallet)",
  "error InvalidPolicy()",
]);

export interface Registry {
  address: Address;
}

/** The registry that holds policies, or why there is none (then the server's user store holds them). */
export type RegistryState = { registry: Registry } | { registry?: undefined; note?: string };

let checkedRpc: string | undefined;

/** Throws when Base cannot be read: whether a policy exists is then unknown, so nothing may be assumed. */
export async function policyRegistry(): Promise<RegistryState> {
  const address = process.env.WALLET_REGISTRY_ADDRESS?.trim();
  if (!address) return {};
  if (!isAddress(address)) throw new RegistryError("WALLET_REGISTRY_ADDRESS is not a valid address.");
  // On another network the contract would look absent, and stored policies would be silently ignored.
  const rpc = process.env.BASE_RPC_URL ?? "";
  if (checkedRpc !== rpc) {
    if ((await baseClient().getChainId()) !== base.id) throw new RegistryError("BASE_RPC_URL is not a Base mainnet endpoint.");
    checkedRpc = rpc;
  }
  if (!(await registryDeployed(getAddress(address)))) {
    return { note: "WALLET_REGISTRY_ADDRESS has no contract on Base, so the policy is kept on this server only." };
  }
  return { registry: { address: getAddress(address) } };
}

// ---------------------------------------------------------------- encoding

const mask = <T>(options: readonly T[], selected: readonly T[]) => options.reduce((bits, o, i) => (selected.includes(o) ? bits | (1 << i) : bits), 0);
const unmask = <T>(options: readonly T[], bits: number) => options.filter((_, i) => bits & (1 << i));

const toBytes = (symbol: string) => stringToHex(symbol, { size: 12 });
/** Someone may have written the record without this app, so tickers are normalised on the way in. */
const toSymbol = (bytes: Hex) => hexToString(bytes).replace(/\0+$/, "").toUpperCase();
const toCents = (n: number | null) => (n === null ? 0n : BigInt(cents(n)));
const toUsd = (n: bigint) => (n === 0n ? null : Number(n) / 100);

function encode(p: TradingPolicy) {
  return {
    enabled: p.enabled,
    sides: mask(SIDES, p.sides),
    assetClasses: mask(ASSET_CLASSES, p.assetClasses),
    anyChain: p.chains === null,
    chains: p.chains === null ? 0 : mask<string>(ORDER_CHAINS, p.chains),
    maxOrderCents: toCents(p.maxOrderUsd),
    dailyCents: toCents(p.dailyUsd),
    dailyOrders: p.dailyOrders ?? 0,
    allowedSymbols: p.allowedSymbols.map(toBytes),
    blockedSymbols: p.blockedSymbols.map(toBytes),
  };
}

type Encoded = ReturnType<typeof encode>;

/** A chain bit this version does not know allows nothing. */
function decode(p: Omit<Encoded, "allowedSymbols" | "blockedSymbols"> & { allowedSymbols: readonly Hex[]; blockedSymbols: readonly Hex[] }): TradingPolicy {
  return {
    enabled: p.enabled,
    sides: unmask(SIDES, p.sides),
    assetClasses: unmask(ASSET_CLASSES, p.assetClasses),
    chains: p.anyChain ? null : unmask<string>(ORDER_CHAINS, p.chains),
    allowedSymbols: p.allowedSymbols.map(toSymbol),
    blockedSymbols: p.blockedSymbols.map(toSymbol),
    maxOrderUsd: toUsd(p.maxOrderCents),
    dailyUsd: toUsd(p.dailyCents),
    dailyOrders: p.dailyOrders || null,
  };
}

// ---------------------------------------------------------------- reading and writing

/** The owner's policy for this True Markets account, or undefined if none was recorded. */
export async function readPolicy(registry: Registry, user: StoredUser) {
  const owner = getAddress(user.externalWallet);
  const { evmWallet } = tradingWallets(user);
  const [policy, updatedAt] = await baseClient().readContract({ address: registry.address, abi, functionName: "policyOf", args: [owner, evmWallet] });
  return updatedAt === 0n ? undefined : { policy: decode(policy), updatedAt: new Date(Number(updatedAt) * 1000).toISOString() };
}

/** What the Policy page shows about the on-chain record. */
export interface OnchainInfo {
  /** The registry contract on the block explorer. */
  url: string;
  connectedWallet: string;
  tradingWallet: string;
  /** The contract accepts a policy only while these two wallets are linked. */
  linked: boolean;
}

export async function onchainInfo(registry: Registry, user: StoredUser): Promise<OnchainInfo> {
  const owner = getAddress(user.externalWallet);
  const { evmWallet } = tradingWallets(user);
  const link = await baseClient().readContract({ address: registry.address, abi, functionName: "linkOf", args: [owner] });
  return {
    url: `${evmChain("base")!.explorer}/address/${registry.address}#readContract`,
    connectedWallet: owner,
    tradingWallet: evmWallet,
    linked: link.linkedAt !== 0n && getAddress(link.evmWallet) === evmWallet,
  };
}

/** The transaction the connected wallet sends to record `policy`. A dry run comes first, so no fee is paid for a revert. */
export async function setPolicyCall(registry: Registry, user: StoredUser, policy: TradingPolicy): Promise<{ chain: EvmChain; to: Address; data: Hex }> {
  const info = await onchainInfo(registry, user);
  if (!info.linked) throw new RegistryError("Link your True Markets wallet on Base first: the registry records a policy for linked wallets only.");
  const args = [info.tradingWallet as Address, encode(policy)] as const;
  await baseClient().simulateContract({ address: registry.address, abi, functionName: "setPolicy", args, account: info.connectedWallet as Address });
  return { chain: evmChain("base")!, to: registry.address, data: encodeFunctionData({ abi, functionName: "setPolicy", args }) };
}
