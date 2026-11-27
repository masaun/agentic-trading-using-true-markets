import { Fragment } from "react";
import type { Stock } from "./types";

/** An asset's type (Stock or ETF) and one label per network its token is deployed on. */
export default function AssetLabels({ stock }: { stock: Stock }) {
  return (
    <>
      {stock.etf !== undefined && <><span className="tag kind">{stock.etf ? "ETF" : "Stock"}</span>{" "}</>}
      {stock.chains.map((c) => <Fragment key={c}><span className="tag" title={`Deployed on ${c}`}>{c}</span>{" "}</Fragment>)}
    </>
  );
}
