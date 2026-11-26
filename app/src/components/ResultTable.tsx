import type { TradeResult } from "@/app/api/agent/types";
import { StatusBadge, TxLinks } from "./Transaction";

export default function ResultTable({ r }: { r: TradeResult }) {
  const rows: [string, React.ReactNode][] = [
    ["Result", <StatusBadge status={r.status} key="s" />],
    ["Action", <span className={`badge ${r.side}`} key="a">{r.side.toUpperCase()}</span>],
    ["Asset", `${r.symbol} (${r.assetClass})`],
    ["Amount", r.amount],
    ...(r.executedQty ? [["Executed qty", r.executedQty] as [string, React.ReactNode]] : []),
    ["Network / venue", `${r.chain || "exchange"} · ${r.venue}`],
    ["Order ID", r.orderId],
    ["Time", new Date(r.at).toLocaleString()],
    ...(r.failureReason ? [["Reason", r.failureReason] as [string, React.ReactNode]] : []),
    ["Transaction hash", <TxLinks txs={r.txs} venue={r.venue} status={r.status} key="t" />],
  ];
  return <table className="result"><tbody>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>;
}
