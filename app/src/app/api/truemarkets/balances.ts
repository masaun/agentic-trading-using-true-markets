import type { TokenBalance } from "@/components/types";
import { evmChain } from "./chains";
import * as tm from "./client";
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
