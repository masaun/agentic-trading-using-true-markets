#!/usr/bin/env node
// tmcli — command line for the agentic trading app (True Markets Gateway).
// Zero dependencies. It is a thin client: all commands are parsed and executed
// by the app server (POST /api/agent/agent-skills), the same code path the
// internal LLM agent uses. Guardrails therefore apply identically.
const DEFAULT_URL = "http://localhost:3000";

const argv = process.argv.slice(2);
const json = take("--json");
const urlFlag = takeValue("--url");
const [cmd, ...rest] = argv;

function take(flag) {
  const i = argv.indexOf(flag);
  if (i < 0) return false;
  argv.splice(i, 1);
  return true;
}
function takeValue(flag) {
  const i = argv.indexOf(flag);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
}

function out(obj, text) {
  console.log(json ? JSON.stringify(obj, null, 2) : text);
}
function die(msg, code = 1) {
  if (json) console.log(JSON.stringify({ ok: false, text: msg }));
  else console.error(`error: ${msg}`);
  process.exit(code);
}

const HELP = `tmcli — trade stocks & ETFs on True Markets (mainnet, real funds) from the terminal

Session
  Sign in with your wallet in the web app, then set TMCLI_COOKIE to its session cookie: tm_session=...
  config                  Show server URL and whether a cookie is set

Commands (run on the server; same as the in-app agent)
  trade <buy|sell> SYMBOL (--usd N | --shares N) [--chain NAME|ID] [--dry-run]
  confirm <quote-id> [--cancel]
  balances | account | policy | assets [QUERY] | price SYMBOL [--days N]
  orders [--limit N] | order <id> | skill [file] | help [command]

Global flags
  --json       machine-readable output
  --url URL    server base URL (env TMCLI_URL, default ${DEFAULT_URL})
`;

async function main() {
  if (!cmd || cmd === "-h" || cmd === "--help") return console.log(HELP);
  const base = (urlFlag ?? process.env.TMCLI_URL ?? DEFAULT_URL).replace(/\/$/, "");
  const cookie = process.env.TMCLI_COOKIE;

  if (cmd === "config") {
    return out({ url: base, cookieSet: !!cookie }, `server: ${base}\ncookie: ${cookie ? "set (TMCLI_COOKIE)" : "not set"}`);
  }

  // Everything else is forwarded to the server's command registry.
  const res = await fetch(`${base}/api/agent/agent-skills`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({ argv: [cmd, ...rest] }),
  }).catch((e) => die(`Cannot reach ${base} (${e.cause?.code ?? e.message}). Is the app running?`));
  const body = await res.json().catch(() => ({ ok: false, text: `HTTP ${res.status}` }));
  if (!json) for (const s of body.steps ?? []) console.error(`  ${s.status === "done" ? "✓" : s.status === "error" ? "✗" : "…"} ${s.label}${s.detail ? " — " + s.detail : ""}`);
  out(body, body.text);
  process.exit(body.ok ? 0 : 1);
}

main().catch((e) => die(e.message));
