import type { TradeResult } from "@/app/api/agent/types";

export default function ResultTable({ r }: { r: TradeResult }) {
  const rows: [string, React.ReactNode][] = [
    ["Result", <span className="badge ok" key="s">✓ {r.status}</span>],
    ["Action", <span className={`badge ${r.side}`} key="a">{r.side.toUpperCase()}</span>],
    ["Asset", `${r.symbol} (${r.assetClass})`],
    ["Amount", r.amount],
    ...(r.executedQty ? [["Executed qty", r.executedQty] as [string, React.ReactNode]] : []),
    ["Network / venue", `${r.chain} · ${r.venue}`],
    ["Order ID", r.orderId],
    ["Time", new Date(r.at).toLocaleString()],
    ...(r.txs.length
      ? r.txs.map((t, i): [string, React.ReactNode] => [
          r.txs.length > 1 ? `Transaction ${i + 1}` : "Transaction hash",
          <>
            {t.hash}
            <br />
            <a href={t.url} target="_blank" rel="noreferrer noopener">View on block explorer ↗</a>
          </>,
        ])
      : [["Transaction hash", "Not yet published by the Gateway"] as [string, React.ReactNode]]),
  ];
  return (
    <>
      <table className="result"><tbody>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
      {r.simulated && <div className="note">⚠ Simulation mode: this order and hash are not real, so the explorer link will not resolve.</div>}
    </>
  );
}
