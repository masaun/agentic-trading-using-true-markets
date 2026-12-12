import { createPublicClient, erc20Abi, formatUnits, getAddress, http } from "viem";
import type { TokenBalance } from "@/components/types";
import { evmChain } from "./chains";
import * as tm from "./client";
import { walletAssets } from "./funds";
import { latestQuotes } from "./market";
import { KNOWN_CHAINS, isTestNetwork, normalizeChain } from "./explorer";
import { STABLES } from "./portfolio";
import type { StoredUser } from "./store";

/** Which of the user's wallets holds a balance on `chain`. Exchange and other venues belong to neither. */
function walletOf(chain: string): TokenBalance["wallet"] {
  const c = normalizeChain(chain);
  if (c.startsWith("solana")) return "solana";
  return evmChain(c) || KNOWN_CHAINS.includes(c) ? "evm" : "other";
}

const key = (symbol: unknown, chain: unknown) => `${symbol}@${chain}`.toLowerCase();

/** USD price per balance: the Gateway's own. A price that cannot be read is left out rather than failing the balances. */
async function pricer(user: StoredUser) {
  const portfolio = await tm.getGatewayPortfolio(user).catch(() => undefined);
  const prices = new Map<string, number>(
    ((portfolio?.balances ?? []) as any[]).flatMap((b): [string, number][] => (Number(b.price) > 0 ? [[key(b.symbol, b.chain ?? b.venue), Number(b.price)]] : [])),
  );
  return (b: any) => prices.get(key(b.symbol, b.chain ?? b.venue)) ?? (b.stable || STABLES.has(b.symbol) ? 1 : undefined);
}

/** Non-zero mainnet token balances, from the Gateway. */
export async function tokenBalances(user: StoredUser): Promise<TokenBalance[]> {
  const rows: any[] = (((await tm.getBalances(user)).data ?? []) as any[])
    .filter((b) => Number(b.total ?? b.available) > 0 && !isTestNetwork(b.chain ?? ""));
  const price = await pricer(user);
  return rows
    .map((b): TokenBalance => {
      const chain = String((b.venue === "cefi" ? "" : b.chain) || b.venue || "unknown");
      const total = String(b.total ?? b.available);
      const usd = price(b);
      return {
        symbol: String(b.symbol),
        chain,
        wallet: walletOf(chain),
        total,
        available: b.available === undefined ? undefined : String(b.available),
        value: usd === undefined ? undefined : Number(total) * usd,
      };
    })
    .sort((a, b) => a.chain.localeCompare(b.chain) || a.symbol.localeCompare(b.symbol));
}

/** Non-zero balances of the user's connected (browser) wallet, read on-chain: every catalog token on each supported EVM chain, and its native coin.
 *  A chain whose RPC fails is skipped, so one outage does not hide the rest. */
export async function connectedWalletBalances(user: StoredUser): Promise<TokenBalance[]> {
  const owner = getAddress(user.externalWallet);
  const [assets, price] = await Promise.all([walletAssets(), pricer(user)]);
  const byChain = Map.groupBy(assets, (a) => a.chain);
  const found = (await Promise.all([...byChain.values()].map(async (list) => {
    try {
      const client = createPublicClient({ transport: http(list[0].evm.rpcUrls[0]) });
      const erc20 = list.filter((a) => a.token);
      const [native, tokens] = await Promise.all([
        client.getBalance({ address: owner }),
        erc20.length
          ? client.multicall({ allowFailure: true, contracts: erc20.map((a) => ({ address: a.token!, abi: erc20Abi, functionName: "balanceOf", args: [owner] }) as const) })
          : [],
      ]);
      const held = new Map<string, bigint>();
      const nativeAsset = list.find((a) => !a.token);
      if (nativeAsset && native > 0n) held.set(nativeAsset.assetId, native);
      tokens.forEach((t, i) => { if (t.status === "success" && (t.result as bigint) > 0n) held.set(erc20[i].assetId, t.result as bigint); });
      return list.flatMap((a) => (held.has(a.assetId) ? [{ a, units: held.get(a.assetId)! }] : []));
    } catch {
      return [];
    }
  }))).flat();

  // Tokens the gateway holds are priced above; the rest at public market prices.
  const quotes = await latestQuotes([...new Set(found.filter((f) => price({ symbol: f.a.symbol, chain: f.a.chain, stable: f.a.stable }) === undefined).map((f) => f.a.symbol))]).catch(() => ({}) as Record<string, { price: number }>);
  return found
    .map(({ a, units }): TokenBalance => {
      const total = formatUnits(units, a.decimals);
      const usd = price({ symbol: a.symbol, chain: a.chain, stable: a.stable }) ?? (quotes as any)[a.symbol]?.price;
      return { symbol: a.symbol, chain: a.chain, wallet: "evm", total, value: usd === undefined ? undefined : Number(total) * usd };
    })
    .sort((a, b) => a.chain.localeCompare(b.chain) || a.symbol.localeCompare(b.symbol));
}
