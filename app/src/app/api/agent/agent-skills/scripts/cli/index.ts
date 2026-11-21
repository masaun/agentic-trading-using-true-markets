import { COMMANDS, helpText, type CmdResult, type Ctx } from "./commands";
import { parseArgv, tokenize } from "./parse";

export { COMMANDS, helpText, SKILL_DIR, settleQuote, type CmdResult, type Ctx } from "./commands";

/** Run one CLI command (string line or argv) in-process. Never throws. */
export async function execute(input: string | string[], ctx: Ctx): Promise<CmdResult> {
  let argv: string[];
  try {
    argv = typeof input === "string" ? tokenize(input) : input;
  } catch (e: any) {
    return { ok: false, text: e.message };
  }
  if (argv[0] === "tmcli") argv = argv.slice(1); // tolerate a leading program name
  const [name, ...rest] = argv;
  if (!name || name === "help") {
    return { ok: true, text: helpText(rest[0]), data: COMMANDS.map(({ name, summary, usage, examples, mutating }) => ({ name, summary, usage, examples, mutating: !!mutating })) };
  }
  const cmd = COMMANDS.find((c) => c.name === name);
  if (!cmd) return { ok: false, text: `Unknown command "${name}". Available: ${COMMANDS.map((c) => c.name).join(", ")}` };
  if (cmd.humanOnly && ctx.viaAgent) return { ok: false, text: `"${name}" is the wallet owner's step. Ask the user to click Sign in the chat.` };
  try {
    return await cmd.run(parseArgv(rest, cmd.bool), ctx);
  } catch (e: any) {
    return { ok: false, text: e.message ?? String(e) };
  }
}
