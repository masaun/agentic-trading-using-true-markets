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

const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";

/** A balance found in the connected wallet, before pricing. `total` is in whole units. */
interface Found { symbol: string; chain: string; total: string; stable: boolean }

/** One EVM chain: its native coin (whether or not the catalog lists it) and every catalog token on it. */
async function readEvmChain(list: Awaited<ReturnType<typeof walletAssets>>, owner: `0x${string}`): Promise<Found[]> {
  const c = list[0].evm;
  // multicall needs the chain's Multicall3 address; Multicall3 is deployed at the same address on every supported chain.
  const client = createPublicClient({
    chain: { id: c.id, name: c.name, nativeCurrency: c.nativeCurrency, rpcUrls: { default: { http: c.rpcUrls } }, contracts: { multicall3: { address: MULTICALL3 } } },
    transport: http(c.rpcUrls[0]),
  });
  const erc20 = list.filter((a) => a.token);
  const [native, tokens] = await Promise.all([
    client.getBalance({ address: owner }),
    erc20.length
      ? client.multicall({ allowFailure: true, contracts: erc20.map((a) => ({ address: a.token!, abi: erc20Abi, functionName: "balanceOf", args: [owner] }) as const) })
          // A chain without Multicall3: one read per token instead.
          .catch(() => Promise.all(erc20.map((a) => client.readContract({ address: a.token!, abi: erc20Abi, functionName: "balanceOf", args: [owner] })
            .then((result) => ({ status: "success" as const, result }), () => ({ status: "failure" as const, result: undefined })))))
      : [],
  ]);
  const out: Found[] = [];
  // The catalog lists the native coin on some chains only, so it is always read from the chain's own settings.
  if (native > 0n) out.push({ symbol: c.nativeCurrency.symbol, chain: list[0].chain, total: formatUnits(native, c.nativeCurrency.decimals), stable: false });
  tokens.forEach((t, i) => {
    if (t.status === "success" && (t.result as bigint) > 0n) out.push({ symbol: erc20[i].symbol, chain: erc20[i].chain, total: formatUnits(t.result as bigint, erc20[i].decimals), stable: !!erc20[i].stable });
  });
  return out;
}

/** Non-zero balances of the user's connected (browser) wallet, read on-chain from every chain the True Markets catalog lists
 *  that an EVM address can hold: each EVM chain (native coin and every catalog token, bStocks and ETFs included).
 *  Solana is left out: an EVM address cannot hold Solana assets. A chain that cannot be read is logged and skipped, so one outage does not hide the rest. */
export async function connectedWalletBalances(user: StoredUser): Promise<TokenBalance[]> {
  const owner = getAddress(user.externalWallet);
  const [assets, price] = await Promise.all([walletAssets(), pricer(user)]);
  const guarded = (chain: string, read: () => Promise<Found[]>) => read().catch((e: any) => {
    console.error(`Connected wallet balances on ${chain} could not be read:`, e?.shortMessage ?? e?.message);
    return [] as Found[];
  });
  const found = (await Promise.all([...Map.groupBy(assets, (a) => a.chain)].map(([chain, list]) => guarded(chain, () => readEvmChain(list, owner))))).flat();

  // Tokens the gateway holds are priced above; the rest at public market prices.
  const unpriced = (f: Found) => price({ symbol: f.symbol, chain: f.chain, stable: f.stable }) === undefined;
  const quotes = await latestQuotes([...new Set(found.filter(unpriced).map((f) => f.symbol))]).catch(() => ({}) as Record<string, { price: number }>);
  return found
    .map((f): TokenBalance => {
      const usd = price({ symbol: f.symbol, chain: f.chain, stable: f.stable }) ?? (quotes as any)[f.symbol]?.price;
      return { symbol: f.symbol, chain: f.chain, wallet: "evm", total: f.total, value: usd === undefined ? undefined : Number(f.total) * usd };
    })
    .sort((a, b) => a.chain.localeCompare(b.chain) || a.symbol.localeCompare(b.symbol));
}
