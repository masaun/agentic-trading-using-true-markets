/**
 * Block explorers per chain. Testnets are listed FIRST so that e.g. "base-sepolia"
 * matches before "base". Each entry: [aliases, tx URL prefix, URL suffix].
 */
const EXPLORER_TABLE: [string[], string, string][] = [
  // Testnets
  [["base-sepolia", "base_sepolia", "basesepolia"], "https://sepolia.basescan.org/tx/", ""],
  [["arbitrum-sepolia", "arbitrum_sepolia", "arbitrumsepolia", "arb-sepolia"], "https://sepolia.arbiscan.io/tx/", ""],
  [["optimism-sepolia", "optimism_sepolia", "optimismsepolia", "op-sepolia"], "https://sepolia-optimism.etherscan.io/tx/", ""],
  [["polygon-amoy", "polygon_amoy", "polygonamoy", "amoy"], "https://amoy.polygonscan.com/tx/", ""],
  [["ethereum-sepolia", "ethereum_sepolia", "sepolia"], "https://sepolia.etherscan.io/tx/", ""],
  [["solana-devnet", "solana_devnet", "devnet"], "https://solscan.io/tx/", "?cluster=devnet"],
  [["solana-testnet", "solana_testnet"], "https://solscan.io/tx/", "?cluster=testnet"],
  // Mainnets
  [["solana"], "https://solscan.io/tx/", ""],
  [["base"], "https://basescan.org/tx/", ""],
  [["arbitrum"], "https://arbiscan.io/tx/", ""],
  [["optimism"], "https://optimistic.etherscan.io/tx/", ""],
  [["polygon"], "https://polygonscan.com/tx/", ""],
  [["robinhood"], "https://robinhoodchain.blockscout.com/tx/", ""],
  [["ethereum", "evm"], "https://etherscan.io/tx/", ""],
];

/** Canonical chain id: lowercase, spaces/underscores -> "-" ("Base Sepolia" -> "base-sepolia"). */
export function normalizeChain(c: string): string {
  return c.toLowerCase().trim().replace(/[\s_]+/g, "-");
}

/** Does a Gateway asset's chain match the chain the user asked for? Exact on the canonical id. */
export function chainMatches(assetChain: string, requested: string): boolean {
  return normalizeChain(assetChain) === normalizeChain(requested);
}

/** Chains the app can link to an explorer (canonical ids). Used by the agent prompt and the mock catalog. */
export const KNOWN_CHAINS = [
  "solana", "ethereum", "base", "arbitrum", "optimism", "polygon",
  "solana-devnet", "ethereum-sepolia", "base-sepolia", "arbitrum-sepolia", "optimism-sepolia", "polygon-amoy",
];

export function explorerUrl(chain: string | undefined, hash: string): string {
  const c = (chain ?? "").toLowerCase();
  const hit = EXPLORER_TABLE.find(([aliases]) => aliases.some((a) => c.includes(a)));
  if (hit) return hit[1] + hash + hit[2];
  // Unknown chain: guess from the hash format.
  return (hash.startsWith("0x") ? "https://etherscan.io/tx/" : "https://solscan.io/tx/") + hash;
}

const HASH_KEYS = ["tx_hash", "transaction_hash", "txhash", "tx_signature", "transaction_signature", "tx_id", "hash"];

/** Defensively collect tx hashes from any order/transaction JSON (response schema is not fully documented). */
export function findTxHashes(
  node: unknown,
  chainHint?: string,
  out: { chain: string; hash: string }[] = [],
): { chain: string; hash: string }[] {
  if (Array.isArray(node)) {
    node.forEach((n) => findTxHashes(n, chainHint, out));
  } else if (node && typeof node === "object") {
    const o = node as Record<string, unknown>;
    const chain = typeof o.chain === "string" ? o.chain : chainHint;
    for (const k of HASH_KEYS) {
      const v = o[k];
      if (typeof v === "string" && v.length > 20 && !out.some((x) => x.hash === v)) {
        out.push({ chain: chain ?? "", hash: v });
      }
    }
    for (const v of Object.values(o)) if (v && typeof v === "object") findTxHashes(v, chain, out);
  }
  return out;
}
