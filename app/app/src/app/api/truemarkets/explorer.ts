const EXPLORERS: Record<string, string> = {
  solana: "https://solscan.io/tx/",
  ethereum: "https://etherscan.io/tx/",
  evm: "https://etherscan.io/tx/",
  base: "https://basescan.org/tx/",
  arbitrum: "https://arbiscan.io/tx/",
  optimism: "https://optimistic.etherscan.io/tx/",
  polygon: "https://polygonscan.com/tx/",
};

export function explorerUrl(chain: string | undefined, hash: string): string {
  const c = (chain ?? "").toLowerCase();
  const key = Object.keys(EXPLORERS).find((k) => c.includes(k));
  const prefix = key ? EXPLORERS[key] : hash.startsWith("0x") ? EXPLORERS.evm : EXPLORERS.solana;
  return prefix + hash;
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
