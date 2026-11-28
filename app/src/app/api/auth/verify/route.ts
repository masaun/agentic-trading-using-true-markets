import { NextResponse } from "next/server";
import { isHex, verifyMessage } from "viem";
import { missingCredentials } from "@/app/api/truemarkets/config";
import { getUserByWallet, publicUser } from "@/app/api/truemarkets/store";
import { sameOrigin, startSession } from "../../../session";
import { takeChallenge } from "../challenges";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Step 2 of wallet login: check the signature, then start the session. Externally owned accounts only. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403 });
  const { nonce, signature } = await req.json().catch(() => ({}));
  const challenge = typeof nonce === "string" ? await takeChallenge(nonce) : undefined;
  if (!challenge) return NextResponse.json({ error: "The sign-in request expired. Please try again." }, { status: 401 });
  const valid = isHex(signature) && (await verifyMessage({ address: challenge.address, message: challenge.message, signature }).catch(() => false));
  if (!valid) {
    return NextResponse.json({ error: "The signature does not match this wallet. Smart contract wallets are not supported yet." }, { status: 401 });
  }
  await startSession({ kind: "wallet", address: challenge.address });
  let user;
  try {
    user = await getUserByWallet(challenge.address);
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 503 });
  }
  return NextResponse.json({ wallet: challenge.address, user: user ? publicUser(user) : null, configured: missingCredentials().length === 0 });
}
