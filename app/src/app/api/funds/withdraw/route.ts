import { prepareWithdrawal } from "@/app/api/truemarkets/funds";
import { handle } from "../handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Review step: `{ assetId, amount }`. The destination is the signed-in wallet and cannot be chosen. */
export async function POST(req: Request) {
  return handle(req, (user, { assetId, amount }) => prepareWithdrawal(user, assetId, amount));
}
