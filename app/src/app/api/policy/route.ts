import { NextResponse } from "next/server";
import { saveTradingPolicy } from "@/app/api/truemarkets/store";
import { currentUser, sameOrigin } from "../../session";
import { PolicyInputError, parsePolicy, policyView } from "./policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const signedOut = () => NextResponse.json({ error: "Connect your wallet and create your True Markets wallet first" }, { status: 401 });

/** The signed-in user's trading policy and the last 24 hours' use of it. */
export async function GET() {
  const user = await currentUser();
  return user ? NextResponse.json(policyView(user)) : signedOut();
}

/** Replaces the policy. Only the Policy page calls this: no agent command writes a policy. */
export async function PUT(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403 });
  const user = await currentUser();
  if (!user) return signedOut();
  try {
    const policy = parsePolicy(await req.json().catch(() => undefined));
    await saveTradingPolicy(user.userId, policy);
    return NextResponse.json(policyView(user, policy));
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: e instanceof PolicyInputError ? 400 : 500 });
  }
}
