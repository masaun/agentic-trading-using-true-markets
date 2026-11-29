import { NextResponse } from "next/server";
import { RegistryError } from "@/app/api/registry/registry";
import { saveTradingPolicy, type StoredUser } from "@/app/api/truemarkets/store";
import { currentUser, sameOrigin } from "../../session";
import { policyRegistry, setPolicyCall } from "./onchain";
import { PolicyInputError, parsePolicy } from "./policy";
import { loadPolicy, policyView, readableError } from "./source";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const signedOut = () => NextResponse.json({ error: "Connect your wallet and create your True Markets wallet first" }, { status: 401 });
const failed = (error: string, status: number) => NextResponse.json({ error }, { status });
const onFailure = (e: unknown) => failed(readableError(e), e instanceof PolicyInputError ? 400 : e instanceof RegistryError ? 409 : 502);

/**
 * The signed-in user's trading policy, where it is stored and the last 24 hours' use of it. With `?only=source`, just
 * where it is stored ("default": none saved), without reading the order history: what the chat asks before it opens.
 */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return signedOut();
  try {
    if (new URL(req.url).searchParams.get("only") === "source") return NextResponse.json({ source: (await loadPolicy(user)).source });
    return NextResponse.json(await policyView(user));
  } catch (e) {
    return onFailure(e);
  }
}

/** A policy write: the signed-in user's own, from this origin, fully validated. */
async function write(req: Request, run: (user: StoredUser, body: unknown) => Promise<Response>) {
  if (!sameOrigin(req)) return failed("Cross-origin request refused", 403);
  const user = await currentUser();
  if (!user) return signedOut();
  try {
    return await run(user, await req.json().catch(() => undefined));
  } catch (e) {
    return onFailure(e);
  }
}

/**
 * With the registry on: the transaction that records the policy on Base, for the connected wallet to send.
 * Nothing is stored or sent here.
 */
export const POST = (req: Request) =>
  write(req, async (user, body) => {
    const policy = parsePolicy(body);
    const { registry } = await policyRegistry();
    if (!registry) return failed("No registry is configured: save the policy on the server instead", 409);
    return NextResponse.json({ tx: await setPolicyCall(registry, user, policy) });
  });

/** Without a registry: replaces the policy kept on this server. */
export const PUT = (req: Request) =>
  write(req, async (user, body) => {
    const policy = parsePolicy(body);
    if ((await policyRegistry()).registry) return failed("Policies are stored on Base: save it with your wallet", 409);
    await saveTradingPolicy(user.userId, policy);
    return NextResponse.json(await policyView({ ...user, policy }));
  });
