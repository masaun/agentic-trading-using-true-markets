/** How an order's status and on-chain transaction are shown, in the chat result and in the order history. */
import type { TxLink } from "./types";

export function StatusBadge({ status }: { status: string }) {
  const done = status === "complete";
  const bad = status === "failed" || status === "canceled";
  return <span className={`badge ${done ? "ok" : bad ? "bad" : "warn"}`}>{done ? "✓ " : bad ? "✗ " : "… "}{status}</span>;
}

/** The hash itself is the block-explorer link. `short` abbreviates it for table cells. */
export function TxLinks({ txs, venue, status, short }: { txs: TxLink[]; venue?: string; status: string; short?: boolean }) {
  if (!txs.length) {
    const why = venue === "cefi" ? "None (exchange order)" : status === "failed" || status === "canceled" ? "None" : "Not yet published by the Gateway";
    return <span className="muted">{why}</span>;
  }
  return (
    <>
      {txs.map((t) => {
        const text = short ? `${t.hash.slice(0, 8)}…${t.hash.slice(-6)}` : t.hash;
        return (
          <div key={t.hash}>
            {t.url ? <a href={t.url} target="_blank" rel="noreferrer noopener" title={`View ${t.hash} on the block explorer`}>{text} ↗</a> : <span title={t.hash}>{text}</span>}
          </div>
        );
      })}
    </>
  );
}
