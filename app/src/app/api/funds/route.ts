import { fundsOverview } from "@/app/api/truemarkets/funds";
import { handle } from "./handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Deposit address, depositable assets and withdrawable balances. */
export async function GET(req: Request) {
  return handle(req, (user) => fundsOverview(user));
}
