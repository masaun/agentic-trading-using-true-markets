import type { Chain } from "viem";
import { arbitrum, base, mainnet, optimism, polygon, robinhood } from "viem/chains";
import { KNOWN_CHAINS, TEST_NETWORK_WORDS, isTestNetwork, normalizeChain } from "./explorer";
import type { ChainOption } from "../agent/types";
import type { EvmChain } from "@/components/types";

/** EVM chains the app can move funds on, by the Gateway catalog's chain name. */
const CHAINS: Record<string, Chain> = { ethereum: mainnet, base, arbitrum, optimism, polygon, robinhood };

/** What a browser wallet needs to switch to (or add) the chain. */
export function evmChain(name: string | null | undefined): EvmChain | undefined {
  const c = name ? CHAINS[normalizeChain(name)] : undefined;
  if (!c) return undefined;
  return {
    id: c.id,
    name: c.name,
    nativeCurrency: c.nativeCurrency,
    rpcUrls: [...c.rpcUrls.default.http],
    explorer: c.blockExplorers?.default.url,
  };
}

// ---------------------------------------------------------------- chains named by the user

/** EVM chain ids by canonical chain name. Solana has none. */
const CHAIN_IDS: Record<string, number> = Object.fromEntries(Object.entries(CHAINS).map(([name, c]) => [name, c.id]));

/** Other ways people write a chain (lower case, space-separated). */
const ALIASES: Record<string, string> = {
  eth: "ethereum", sol: "solana", arb: "arbitrum", op: "optimism",
  "arbitrum one": "arbitrum", "op mainnet": "optimism", "robinhood chain": "robinhood",
};

/** A test network as written, with the chain it belongs to if named: "base sepolia", "solana devnet", "testnet". */
const TEST_PHRASE = new RegExp(`\\b(?:(?:ethereum|eth|base|arbitrum|arb|optimism|op|polygon|solana|sol|robinhood) )?(?:${TEST_NETWORK_WORDS})\\b`, "g");

const spaced = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, " ").trim();

/** Every accepted spelling -> canonical id. `listed` adds the catalog's own chain names. */
function spellings(listed: string[]) {
  const ids = [...KNOWN_CHAINS, ...Object.keys(CHAIN_IDS), ...listed.map(normalizeChain)];
  return new Map<string, string>([...Object.entries(ALIASES), ...ids.map((id) => [spaced(id), id] as [string, string])]);
}

/** An unknown id is kept as "chain-id-N", so it is reported as unavailable rather than ignored. */
const fromId = (n: number) => Object.keys(CHAIN_IDS).find((k) => CHAIN_IDS[k] === n) ?? `chain-id-${n}`;
const isKnownId = (n: number) => Object.values(CHAIN_IDS).includes(n);

/** A `--chain` value (name, alias or chain id) -> canonical chain id. */
export function resolveChain(value: string): string {
  const v = value.trim();
  return /^\d+$/.test(v) ? fromId(Number(v)) : (ALIASES[spaced(v)] ?? normalizeChain(v));
}

export function chainLabel(chain: string): string {
  const id = chain.match(/^chain-id-(\d+)$/)?.[1];
  return id ? `chain ID ${id}` : normalizeChain(chain).split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

export function chainOption(chain: string): ChainOption {
  return { chain, label: chainLabel(chain), chainId: CHAIN_IDS[normalizeChain(chain)] };
}

/**
 * Distinct chains named in an order such as "buy $50 of AAPL on Base" or "... chain ID 8453".
 * Strict on purpose, because asking is cheaper than guessing: a one-word name only counts next to a marker
 * ("on X", "or X", "X network", "chain: X", ", X" at the end), so "buy $50 of Robinhood" names no chain.
 * A test network is returned as itself (never as its mainnet), so the caller can refuse it.
 */
export function chainsInText(text: string, listed: string[] = []): string[] {
  let t = spaced(text);
  const found = new Set<string>();

  for (const m of t.matchAll(/\b(?:chain|network) ?(?:id)? ?(?:[:#=]|is\b)? ?(\d{1,10})\b/g)) found.add(fromId(Number(m[1])));
  for (const m of t.matchAll(/\b(?:on|via) (\d{3,10})\b/g)) if (isKnownId(Number(m[1]))) found.add(fromId(Number(m[1])));

  // First, blanking each match, so "base sepolia" is never also read as "base".
  t = t.replace(TEST_PHRASE, (m) => {
    found.add(normalizeChain(m));
    return " ".repeat(m.length);
  });

  const names = spellings(listed);
  // Longest first, blanking each match, so "arbitrum one" is not also read as "arbitrum".
  for (const name of [...names.keys()].sort((a, b) => b.length - a.length)) {
    // Multi-word names cannot be mistaken for a company or a ticker.
    const distinct = name.includes(" ");
    const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
    for (const m of t.matchAll(re)) {
      const before = t.slice(0, m.index);
      const after = t.slice(m.index + name.length);
      const marked =
        /(?:\b(?:on|via|using|over|through|or)(?: the)?|\b(?:chain|network)(?: ?(?:name|is|[:=]))*) ?$/.test(before) ||
        (name !== "robinhood" && /\bin(?: the)? $/.test(before)) ||
        /^ ?(?:chain|network|mainnet)\b/.test(after) ||
        (/, ?$/.test(before) && /^(?: please)?\W*$/.test(after));
      if (distinct || (marked && !/^ (?:etf|trust|fund|stock|shares)\b/.test(after))) found.add(names.get(name)!);
      t = before + " ".repeat(name.length) + after;
    }
  }
  return [...found];
}

/** The chain, if the whole message is just one ("Base", "on Solana please", "8453"). Answers "which chain?". */
export function chainAnswer(text: string, listed: string[] = []): string | undefined {
  const rest = spaced(text)
    .replace(/[.,!?:;#=()"'’]/g, " ")
    .replace(/\b(?:please|pls|on|use|using|via|the|chain|network|mainnet|id|choose|select|go|with|execute|it|let s|lets)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (/^\d{1,10}$/.test(rest)) {
    // A bare number is a chain only if it is a known id, or the message says it is a chain.
    return isKnownId(Number(rest)) || /chain|network/i.test(text) ? fromId(Number(rest)) : undefined;
  }
  // A test network answers the question too, and is then refused.
  if (isTestNetwork(rest) && rest.split(" ").length <= 3) return normalizeChain(rest);
  return spellings(listed).get(rest);
}
