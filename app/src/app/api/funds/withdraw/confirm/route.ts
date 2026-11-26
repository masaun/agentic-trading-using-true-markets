import { confirmWithdrawal } from "@/app/api/truemarkets/funds";
import { handle } from "../../handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Signs and executes a reviewed withdrawal. Only the Confirm button calls this; the agent has no path here. */
export async function POST(req: Request) {
  return handle(req, (user, { withdrawalId }) => confirmWithdrawal(user, withdrawalId));
}
