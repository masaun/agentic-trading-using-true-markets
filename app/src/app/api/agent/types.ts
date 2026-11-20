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

export type AgentEvent =
  | StepEvent
  | { type: "result"; result: TradeResult }
  | { type: "reply"; text: string }
  | { type: "symbol"; symbol: string };

export interface TradeIntent {
  action: "trade" | "chat";
  side?: "buy" | "sell";
  symbol?: string;
  amount?: number;
  unit?: "usd" | "shares";
  chain?: string;
  reply?: string;
}
