import { randomBytes, randomUUID } from "node:crypto";
import type { Wallet } from "./store";
import { KNOWN_CHAINS } from "./explorer";

/** Offline simulator used when no Gateway credentials are configured. Hashes are FAKE. */
const MOCK_SYMBOLS = ["AAPL", "TSLA", "NVDA", "MSFT", "AMZN", "GOOGL", "META", "SPY", "QQQ", "VOO", "IWM", "GLD"];
// Chain-major so the first match for a ticker (the default when no chain is requested) is Solana.
export const MOCK_ASSETS = KNOWN_CHAINS.flatMap((chain) =>
  MOCK_SYMBOLS.map((symbol) => ({ id: `mock-${symbol.toLowerCase()}-${chain}`, symbol, chain, venue: "simulated" })),
);

export function mockWallets(): Wallet[] {
  return [
    { chain_family: "solana", address: randomBytes(32).toString("base64url").slice(0, 44) },
    { chain_family: "evm", address: "0x" + randomBytes(20).toString("hex") },
  ];
}

const orders = new Map<string, { qty: number; asset_id: string; side: string; chain: string }>();
const chainOf = (asset_id: string) => MOCK_ASSETS.find((a) => a.id === asset_id)?.chain ?? "solana";

export function mockPlaceOrder(body: { asset_id: string; qty: number; side: string }) {
  const order_id = randomUUID();
  orders.set(order_id, { qty: body.qty, asset_id: body.asset_id, side: body.side, chain: chainOf(body.asset_id) });
  return {
    order_id,
    quote: { expires_in_seconds: 120, issues: [] },
    payloads: [{ payload: JSON.stringify({ mock: true, order_id }) }],
  };
}

export function mockExecute(order_id: string) {
  const o = orders.get(order_id);
  const chain = o?.chain ?? "solana";
  return {
    status: "complete",
    executed_qty: o?.qty ?? 0,
    chain,
    tx_hash: chain.startsWith("solana")
      ? randomBytes(64).toString("base64").replace(/[+/=]/g, "x").slice(0, 88)
      : "0x" + randomBytes(32).toString("hex"),
  };
}

export function mockBalances() {
  return { data: [{ symbol: "USDC", chain: "solana", available: "10000.00" }] };
}
