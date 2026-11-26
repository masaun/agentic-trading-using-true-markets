export type StepStatus = "running" | "done" | "error";

export interface StepEvent {
  type: "step";
  id: string;
  label: string;
  status: StepStatus;
  detail?: string;
}

export interface TradeResult {
  orderId: string;
  symbol: string;
  assetClass: string;
  side: "buy" | "sell";
  amount: string;
  status: string;
  executedQty?: string;
  chain: string;
  venue: string;
  at: string;
  simulated: boolean;
  txs: { chain: string; hash: string; url: string }[];
}

/** Step 3 (Quote): shown in chat with Sign / Cancel buttons. Nothing is executed until the user signs. */
export interface TradeQuote {
  quoteId: string;
  symbol: string;
  assetClass: string;
  side: "buy" | "sell";
  amount: string;
  chain: string;
  venue: string;
  expiresAt: string;
  simulated: boolean;
}

/** A chain offered when the Agent asks which one to trade on. */
export interface ChainOption {
  chain: string;
  label: string;
  /** EVM chains only. */
  chainId?: number;
}

export type AgentEvent =
  | StepEvent
  | { type: "chains"; options: ChainOption[] }
  | { type: "quote"; quote: TradeQuote }
  | { type: "result"; result: TradeResult }
  | { type: "reply"; text: string }
  | { type: "symbol"; symbol: string };

export interface TradeIntent {
  action: "trade" | "chat";
  side?: "buy" | "sell";
  symbol?: string;
  amount?: number;
  unit?: "usd" | "shares";
  reply?: string;
}
