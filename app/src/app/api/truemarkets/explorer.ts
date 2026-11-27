/** Mainnet chains: their names, their block explorers and the links to their transactions. */
import type { TxLink } from "@/components/types";

/** Transaction URL prefix by canonical chain name. Test networks are deliberately absent. */
const EXPLORERS: Record<string, string> = {
  solana: "https://solscan.io/tx/",
  ethereum: "https://etherscan.io/tx/",
  base: "https://basescan.org/tx/",
  arbitrum: "https://arbiscan.io/tx/",
  optimism: "https://optimistic.etherscan.io/tx/",
  polygon: "https://polygonscan.com/tx/",
  robinhood: "https://robinhoodchain.blockscout.com/tx/",
};

/** Chains the app can link to an explorer (canonical ids). */
export const KNOWN_CHAINS = Object.keys(EXPLORERS);

/** Words that mark a test network, in a chain name or in a sentence ("Base Sepolia", "solana devnet"). */
export const TEST_NETWORK_WORDS = "(?:test|dev)[ _-]?net(?:work)?s?|sepolia|goerli|holesky|hoodi|amoy|mumbai";
const TEST_NETWORK = new RegExp(`(?:${TEST_NETWORK_WORDS})`, "i");

/** Test networks are not supported. They are recognised so that "Base Sepolia" is refused, never read as Base. */
export const isTestNetwork = (chain: string) => TEST_NETWORK.test(chain);

/** Canonical chain id: lowercase, spaces/underscores -> "-" ("Hypercore Spot" -> "hypercore-spot"). */
export function normalizeChain(c: string): string {
  return c.toLowerCase().trim().replace(/[\s_]+/g, "-");
}

/** Does a Gateway asset's chain match the chain the user asked for? Exact on the canonical id. */
export function chainMatches(assetChain: string, requested: string): boolean {
  return normalizeChain(assetChain) === normalizeChain(requested);
}

/** Undefined for a chain the app has no explorer for: no link is better than a guessed one. */
export function explorerUrl(chain: string | undefined, hash: string): string | undefined {
  const prefix = EXPLORERS[normalizeChain(chain ?? "")];
  return prefix && prefix + encodeURIComponent(hash);
}

/**
 * The on-chain transaction of a Gateway order or transfer. Only the documented `tx_hash` is read, so the hash is
 * always the Gateway's own. The link is its `explorer_url`, or else the chain's explorer.
 */
export function txLink(record: { tx_hash?: string | null; explorer_url?: string | null; chain?: string | null }, chain = ""): TxLink | undefined {
  const hash = record.tx_hash;
  if (!hash) return;
  const on = record.chain || chain;
  return { chain: on, hash, url: record.explorer_url?.startsWith("https://") ? record.explorer_url : explorerUrl(on, hash) };
}
