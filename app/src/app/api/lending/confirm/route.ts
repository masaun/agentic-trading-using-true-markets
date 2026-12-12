import { currentUser, sameOrigin } from "../../../session";
import { settleLend } from "../service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Sign / Cancel on a loan quote. Only the buttons in the chat call this; the LLM has no path here.
 * After Sign the stream carries a `txs` event: the connected wallet sends those transactions.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Cross-origin request refused" }, { status: 403 });
  const user = await currentUser();
  if (!user) return Response.json({ error: "Connect your wallet / create an account first" }, { status: 401 });
  const { quoteId, decision } = await req.json().catch(() => ({}));
  if (typeof quoteId !== "string" || !/^[0-9a-f-]{36}$/.test(quoteId) || (decision !== "sign" && decision !== "cancel")) {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: unknown) => controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
      try {
        const r = await settleLend(user, quoteId, decision, emit);
        if (!r.ok || decision === "cancel") emit({ type: "reply", text: r.text });
      } catch (e: any) {
        emit({ type: "reply", text: `Unexpected error: ${e.message}` });
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}
