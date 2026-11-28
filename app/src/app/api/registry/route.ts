import { NextResponse } from "next/server";
import type { Address } from "viem";
import { StoreError } from "../truemarkets/db";
import { currentSession, currentUser, sameOrigin } from "../../session";
import { RegistryError, registryConfig, registryDeployed, registryInfo } from "./registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function respond(prepare: boolean) {
  try {
    const config = registryConfig();
    if (!config) return NextResponse.json({ status: "off" });
    const session = await currentSession();
    if (!session) return NextResponse.json({ error: "Connect your wallet first" }, { status: 401 });
    if (!(await registryDeployed(config.address))) return NextResponse.json({ status: "off" });
    const user = await currentUser();
    if (!user) return NextResponse.json({ status: "no-account" });
    return NextResponse.json(await registryInfo(config, session.address as Address, user, prepare));
  } catch (e: any) {
    // viem's long messages can carry the RPC URL and its API key, so only the short one leaves the server.
    const error = e instanceof RegistryError || e instanceof StoreError ? e.message : `Could not read the wallet registry on Base. ${e.shortMessage ?? ""}`.trim();
    return NextResponse.json({ error }, { status: 502 });
  }
}

/** Is the signed-in wallet's True Markets account recorded on Base? */
export const GET = () => respond(false);

/** The same, plus the transaction that records it when it is not. Nothing is sent from the server. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403 });
  return respond(true);
}
