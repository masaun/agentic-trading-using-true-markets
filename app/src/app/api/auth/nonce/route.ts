import { NextResponse } from "next/server";
import { getAddress, isAddress } from "viem";
import { sameOrigin } from "../../../session";
import { appOrigin, createChallenge } from "../challenges";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Step 1 of wallet login: the message the wallet has to sign. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403 });
  const { address, chainId } = await req.json().catch(() => ({}));
  if (typeof address !== "string" || !isAddress(address, { strict: false }) || !Number.isSafeInteger(chainId) || chainId <= 0) {
    return NextResponse.json({ error: "A wallet address and chain id are required" }, { status: 400 });
  }
  try {
    return NextResponse.json(await createChallenge(appOrigin(req), getAddress(address.toLowerCase()), chainId));
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
