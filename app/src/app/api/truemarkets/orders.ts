/** Keeping the stored order history in step with what the Gateway reports. */
import * as tm from "./client";
import { txLink } from "./explorer";
import { DAY } from "./market";
import { saveOrder, type OrderRecord, type StoredUser } from "./store";

/** Statuses that never change. */
const FINAL = ["complete", "canceled", "failed"];
/** Older orders are no longer asked about. */
const MAX_AGE_MS = 7 * DAY * 1000;
const MAX_PER_SYNC = 10;

/** Nothing more is expected: the status is final and an on-chain fill has its hash. Exchange orders never get one. */
export const isSettled = (o: OrderRecord) => FINAL.includes(o.status) && (o.status !== "complete" || o.venue === "cefi" || o.txs.length > 0);

/** The stored order with the Gateway's answer applied. A known transaction is never dropped. */
export function applyOrder(rec: OrderRecord, order: tm.GatewayOrder): OrderRecord {
  const tx = txLink(order, rec.chain);
  return { ...rec, status: order.status || rec.status, txs: tx ? [tx] : rec.txs };
}

/** The order history, after asking the Gateway about recent orders that had not settled. Failures keep what is stored. */
export async function syncOrders(user: StoredUser): Promise<OrderRecord[]> {
  const orders = user.orders ?? [];
  const open = orders.filter((o) => !isSettled(o) && Date.now() - Date.parse(o.at) < MAX_AGE_MS).slice(0, MAX_PER_SYNC);
  const updated = new Map<string, OrderRecord>();
  await Promise.all(open.map(async (o) => {
    const order = await tm.getOrder(user, o.orderId).catch(() => undefined);
    if (!order) return;
    const next = applyOrder(o, order);
    if (next.status === o.status && next.txs[0]?.hash === o.txs[0]?.hash) return;
    await saveOrder(user.userId, next).catch(() => {});
    updated.set(o.orderId, next);
  }));
  return orders.map((o) => updated.get(o.orderId) ?? o);
}
