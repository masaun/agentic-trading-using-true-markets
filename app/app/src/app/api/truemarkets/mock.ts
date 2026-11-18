import { randomBytes, randomUUID } from "node:crypto";
import type { Wallet } from "./store";

/** Offline simulator used when no Gateway credentials are configured. Hashes are FAKE. */
export const MOCK_ASSETS = ["AAPL", "TSLA", "NVDA", "MSFT", "AMZN", "GOOGL", "META", "SPY", "QQQ", "VOO", "IWM", "GLD"].map(
  (symbol) => ({ id: `mock-${symbol.toLowerCase()}`, symbol, chain: "solana", venue: "simulated" }),
);

export function mockWallets(): Wallet[] {
  return [
    { chain_family: "solana", address: randomBytes(32).toString("base64url").slice(0, 44) },
    { chain_family: "evm", address: "0x" + randomBytes(20).toString("hex") },
  ];
}

const orders = new Map<string, { qty: number; asset_id: string; side: string }>();

export function mockPlaceOrder(body: { asset_id: string; qty: number; side: string }) {
  const order_id = randomUUID();
  orders.set(order_id, { qty: body.qty, asset_id: body.asset_id, side: body.side });
  return {
    order_id,
    quote: { expires_in_seconds: 120, issues: [] },
    payloads: [{ payload: JSON.stringify({ mock: true, order_id }) }],
  };
}

export function mockExecute(order_id: string) {
  const o = orders.get(order_id);
  return {
    status: "complete",
    executed_qty: o?.qty ?? 0,
    chain: "solana",
    tx_hash: randomBytes(64).toString("base64").replace(/[+/=]/g, "x").slice(0, 88),
  };
}

export function mockBalances() {
  return { data: [{ symbol: "USDC", chain: "solana", available: "10000.00" }] };
}
