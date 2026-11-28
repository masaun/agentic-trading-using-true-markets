/** The last 24 hours of trading, from the Gateway's order list plus what this app knows it submitted. */
import * as tm from "../truemarkets/client";
import { DAY } from "../truemarkets/market";
import { STABLES } from "../truemarkets/portfolio";
import type { OrderRecord, StoredUser } from "../truemarkets/store";
import type { Usage } from "./policy";

const WINDOW_MS = DAY * 1000;
/** 100 orders each. A user with more in one day is treated as unreadable, not as under the limit. */
const MAX_PAGES = 5;
const DEAD = ["failed", "canceled"];

/** The USD value stored with an order. Records saved without one only have it if given in dollars. */
function recordUsd(o: OrderRecord): number | undefined {
  const dollars = o.amount.match(/^\$(\d+(?:\.\d+)?)$/)?.[1];
  return o.usd ?? (dollars ? Number(dollars) : undefined);
}

const positive = (v: unknown) => (Number(v) > 0 ? Number(v) : undefined);
const dollarQuoted = (o: tm.ListedOrder) => !o.quote_asset || o.quote_asset === "USD" || STABLES.has(o.quote_asset);

/** "skip" for an order that traded nothing; undefined when its value cannot be told. */
function listedUsd(o: tm.ListedOrder, record: OrderRecord | undefined): number | "skip" | undefined {
  const qty = positive(o.executed_qty);
  const price = positive(o.executed_vwap);
  const filled = qty && price && dollarQuoted(o) ? qty * price : undefined;
  // A cancelled order may have filled in part; that part was traded.
  if (DEAD.includes(o.status)) return qty ? filled : "skip";
  if (o.status === "complete" && filled) return filled;
  // `qty` is dollars only for an order sized in the quote asset.
  const requested = o.qty_unit === "quote" && dollarQuoted(o) ? positive(o.qty) : undefined;
  return requested ?? (record && recordUsd(record));
}

/** Throws if the Gateway cannot be read. */
export async function loadUsage(user: StoredUser): Promise<Usage> {
  const since = Date.now() - WINDOW_MS;
  const listed: tm.ListedOrder[] = [];
  let cursor: string | undefined;
  let truncated = false;
  for (let page = 0; ; page++) {
    const r = await tm.listOrders(user, cursor);
    const rows = r.data ?? [];
    const recent = rows.filter((o) => Date.parse(o.created_at ?? o.updated_at) > since);
    listed.push(...recent);
    cursor = r.pagination?.next_cursor ?? undefined;
    // Newest first: an older order means the window is complete.
    if (!cursor || recent.length < rows.length) break;
    if (page + 1 >= MAX_PAGES) {
      truncated = true;
      break;
    }
  }
  const records = new Map((user.orders ?? []).map((o) => [o.orderId, o]));
  const values = listed.map((o) => listedUsd(o, records.get(o.order_id))).filter((v) => v !== "skip");
  // Orders this app submitted that the Gateway does not list (yet), including those with an unknown outcome.
  const known = new Set(listed.map((o) => o.order_id));
  const unlisted = (user.orders ?? []).filter((o) => !known.has(o.orderId) && Date.parse(o.at) > since && !DEAD.includes(o.status));
  const all = [...values, ...unlisted.map(recordUsd)] as (number | undefined)[];
  return {
    orders: all.length,
    usd: all.reduce<number>((total, v) => total + (v ?? 0), 0),
    unvalued: all.filter((v) => v === undefined).length,
    truncated,
  };
}
