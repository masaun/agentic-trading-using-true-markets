import { simulateDeposit } from "@/app/api/truemarkets/funds";
import { handle } from "../handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Simulation mode only: live deposits are on-chain transfers sent by the browser wallet. */
export async function POST(req: Request) {
  return handle(req, async (user, { amount }) => {
    await simulateDeposit(user, amount);
    return { ok: true };
  });
}
