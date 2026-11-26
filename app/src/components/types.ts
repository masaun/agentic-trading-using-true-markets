export interface Account {
  username: string;
  userId: string;
  /** True Markets wallets. */
  wallets: { address: string; chain_family: string }[];
  /** Browser wallet that owns the account. */
  externalWallet?: string;
  mock: boolean;
  createdAt: string;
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
}

export interface WithdrawAsset {
  assetId: string;
  symbol: string;
  chain: string;
  decimals: number;
  available: string;
}

export interface FundsOverview {
  simulated: boolean;
  /** Browser wallet that owns the account: the source of deposits and the destination of withdrawals. */
  wallet: string;
  /** True Markets EVM wallet; null in Simulation mode. */
  depositAddress: string | null;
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
  simulated: boolean;
}

export interface WithdrawResult {
  status: "completed" | "pending";
  txHash?: string;
  url?: string;
  simulated: boolean;
}

export interface Stock {
  symbol: string;
  /** Ticker of the share or fund behind a tokenized listing (AAPLX -> AAPL). */
  underlying: string;
  name?: string;
  icon?: string;
  /** Exchange-traded fund rather than a company's stock; absent when the catalog could not say. */
  etf?: boolean;
  /** Token contract address; absent in Simulation mode. */
  address?: string;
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
