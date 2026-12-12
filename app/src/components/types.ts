export interface Account {
  username: string;
  userId: string;
  /** True Markets wallets. */
  wallets: { address: string; chain_family: string }[];
  /** Browser wallet that owns the account. */
  externalWallet: string;
  createdAt: string;
}

/** An on-chain transaction on a mainnet. `url` is its block-explorer page, absent for a chain with no known explorer. */
export interface TxLink {
  chain: string;
  hash: string;
  url?: string;
}

/** The signed-in wallet's record in the on-chain registry on Base. */
export interface RegistryInfo {
  /** "off": no registry configured or deployed. "mismatch": other wallets are recorded. */
  status: "off" | "no-account" | "unlinked" | "linked" | "mismatch";
  /** The registry contract on the block explorer. */
  url?: string;
  /** The transaction that records the link, for the signed-in wallet to send. */
  link?: { chain: EvmChain; to: `0x${string}`; data: `0x${string}` };
}

export interface TokenBalance {
  symbol: string;
  chain: string;
  /** The True Markets wallet holding it; "other" for exchange and unrecognised venues. */
  wallet: "solana" | "evm" | "other";
  total: string;
  available?: string;
  /** USD; absent when no price is known. */
  value?: number;
}

export interface EvmChain {
  id: number;
  name: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: string[];
  explorer?: string;
}

export interface DepositAsset {
  assetId: string;
  symbol: string;
  chain: string;
  decimals: number;
  evm: EvmChain;
  /** ERC-20 contract; null for the chain's native coin. */
  token: `0x${string}` | null;
  stable?: boolean;
}

export interface WithdrawAsset {
  assetId: string;
  symbol: string;
  chain: string;
  decimals: number;
  available: string;
}

export interface FundsOverview {
  /** Browser wallet that owns the account: the source of deposits and the destination of withdrawals. */
  wallet: string;
  /** True Markets EVM wallet. */
  depositAddress: string;
  depositAssets: DepositAsset[];
  withdrawable: WithdrawAsset[];
  /** Balances that cannot be sent to an EVM wallet (for example on Solana). */
  elsewhere: { symbol: string; chain: string; available: string }[];
  balancesError?: string;
}

export interface WithdrawQuote {
  withdrawalId: string;
  symbol: string;
  chain: string;
  amount: string;
  to: string;
  fee?: string;
  received?: string;
  expiresAt: string;
}

export interface WithdrawResult {
  status: "completed" | "pending";
  txHash?: string;
  url?: string;
}

export interface Stock {
  symbol: string;
  /** Ticker of the share or fund behind a tokenized listing (AAPLX -> AAPL). */
  underlying: string;
  name?: string;
  icon?: string;
  /** Exchange-traded fund rather than a company's stock; absent when the catalog could not say. */
  etf?: boolean;
  /** Token contract address, when the catalog has one. */
  address?: string;
  /** Names of the chains the token is deployed on ("Base"); empty for an exchange-only listing. */
  chains: string[];
}

export interface Quote {
  price: number;
  /** Fraction, e.g. 0.013 = +1.3%. */
  change: number;
}

export interface NewsItem {
  title: string;
  url: string;
  source: string;
  summary: string;
  /** Publication time, ms since epoch. */
  at: number;
}

export interface Profile {
  name: string;
  kind?: "Stock" | "ETF";
  description: string;
  facts: { label: string; value: string }[];
  website?: string;
  source: { label: string; url?: string };
}
