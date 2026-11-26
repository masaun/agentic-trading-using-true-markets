import { NextResponse } from "next/server";
import { FundsError } from "@/app/api/truemarkets/funds";
import type { StoredUser } from "@/app/api/truemarkets/store";
import { currentUser, sameOrigin } from "../../session";

/** Runs a funds request as the signed-in user and turns failures into JSON errors. */
export async function handle(req: Request, run: (user: StoredUser, body: any) => Promise<unknown>) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403 });
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Connect your wallet and create your True Markets wallet first" }, { status: 401 });
  try {
    return NextResponse.json(await run(user, await req.json().catch(() => ({}))));
  } catch (e: any) {
    return NextResponse.json({ error: e.message, requestId: e.requestId }, { status: e instanceof FundsError ? 400 : 502 });
  }
}
