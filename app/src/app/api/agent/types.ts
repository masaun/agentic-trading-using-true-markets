import type { EvmChain, TxLink } from "@/components/types";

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
  failureReason?: string;
  txs: TxLink[];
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
}

/** A chain offered when the Agent asks which one to trade on. */
export interface ChainOption {
  chain: string;
  label: string;
  /** EVM chains only. */
  chainId?: number;
}

/** One answer to a question from the Agent: the chip's text, and the message a click sends. */
export interface AskOption {
  label: string;
  prompt: string;
}

/** A loan action waiting for the user's decision. The rows are what the quote card shows. */
export interface LendQuote {
  quoteId: string;
  /** "transfer" moves funds from the True Markets wallet to the connected wallet, "send" the other way (ETH, USDC); the rest act on Aave. */
  action: "transfer" | "send" | "deposit" | "withdraw" | "borrow" | "repay";
  symbol: string;
  amount: string;
  rows: [string, string][];
  expiresAt: string;
}

/** A transaction the connected wallet sends: the True Markets wallet cannot sign contract calls. */
export interface LendTx {
  to: `0x${string}`;
  data: `0x${string}`;
  value: string;
  label: string;
}

export type AgentEvent =
  | StepEvent
  | { type: "lend"; quote: LendQuote }
  | { type: "txs"; quoteId: string; action: LendQuote["action"]; symbol: string; amount: string; chain: EvmChain; txs: LendTx[]; next?: string }
  /** The Agent asked a yes/no question and waits for the user's answer. */
  | { type: "approval" }
  | { type: "chains"; options: ChainOption[] }
  /** The Agent asked an open question and offers these answers. The user can also type one. */
  | { type: "options"; options: AskOption[] }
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
