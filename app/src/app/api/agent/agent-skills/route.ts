import { promises as fs } from "node:fs";
import path from "node:path";
import { currentUser } from "../../../session";
import { COMMANDS, SKILL_DIR, execute } from "./scripts/cli";
import type { AgentEvent } from "../types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** GET → the skill manifest: SKILL.md plus the CLI command catalog. Public, contains no user data. */
export async function GET() {
  const skill = await fs.readFile(path.join(SKILL_DIR, "SKILL.md"), "utf8").catch(() => "");
  return Response.json({
    skill,
    commands: COMMANDS.map(({ name, summary, usage, examples, mutating }) => ({ name, summary, usage, examples, mutating: !!mutating })),
  });
}

/** POST { command: "trade buy AAPL --usd 50" } or { argv: [...] } → runs one CLI command as the connected user (cookie session). */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ ok: false, text: "Not logged in — sign in with a wallet in the web app. For tmcli, set TMCLI_COOKIE to that session cookie (tm_session=…)" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const input = Array.isArray(body.argv) && body.argv.every((a: unknown) => typeof a === "string") ? (body.argv as string[]) : body.command;
  if (typeof input === "string" ? input.length > 300 : !Array.isArray(input)) {
    return Response.json({ ok: false, text: "Send { command: string } or { argv: string[] }" }, { status: 400 });
  }
  const steps: AgentEvent[] = [];
  const result = await execute(input, { user, emit: (e) => steps.push(e), tradesLeft: { n: 1 } });
  return Response.json({ ...result, steps: steps.filter((s) => s.type === "step") });
}
