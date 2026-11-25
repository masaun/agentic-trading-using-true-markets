export interface Account {
  username: string;
  userId: string;
  wallets: { address: string; chain_family: string }[];
  mock: boolean;
  createdAt: string;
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
