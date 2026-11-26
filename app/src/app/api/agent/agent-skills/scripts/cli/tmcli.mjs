#!/usr/bin/env node
// tmcli — command line for the agentic trading app (True Markets Gateway).
// Zero dependencies. It is a thin client: all commands are parsed and executed
// by the app server (POST /api/agent/agent-skills), the same code path the
// internal LLM agent uses. Guardrails therefore apply identically.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const CONFIG = path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"), "tmcli", "config.json");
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

async function load() {
  try {
    return JSON.parse(await fs.readFile(CONFIG, "utf8"));
  } catch {
    return {};
  }
}
async function save(cfg) {
  await fs.mkdir(path.dirname(CONFIG), { recursive: true });
  await fs.writeFile(CONFIG, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

function out(obj, text) {
  console.log(json ? JSON.stringify(obj, null, 2) : text);
}
function die(msg, code = 1) {
  if (json) console.log(JSON.stringify({ ok: false, text: msg }));
  else console.error(`error: ${msg}`);
  process.exit(code);
}

const HELP = `tmcli — trade stocks & ETFs on True Markets from the terminal

Session
  login <username>        Connect to an existing account (Simulation mode only)
  signup <username>       Create a new simulated account (Simulation mode only)
  logout                  Forget the saved session
  config                  Show server URL and login state

Commands (run on the server; same as the in-app agent)
  trade <buy|sell> SYMBOL (--usd N | --shares N) [--dry-run]
  balances | account | assets [QUERY] | price SYMBOL [--days N]
  orders [--limit N] | order <id> | skill [file] | help [command]

Global flags
  --json       machine-readable output
  --url URL    server base URL (env TMCLI_URL, default ${DEFAULT_URL})
  Env: TMCLI_COOKIE overrides the saved session cookie. With live credentials,
  sign in with your wallet in the web app and copy its cookie: tm_session=...
`;

async function main() {
  if (!cmd || cmd === "-h" || cmd === "--help") return console.log(HELP);
  const cfg = await load();
  const base = (urlFlag ?? process.env.TMCLI_URL ?? cfg.url ?? DEFAULT_URL).replace(/\/$/, "");

  if (cmd === "config") {
    return out({ url: base, loggedIn: !!cfg.cookie, username: cfg.username }, `server: ${base}\nuser:   ${cfg.username ?? "(not logged in)"}\nfile:   ${CONFIG}`);
  }
  if (cmd === "logout") {
    await save({ url: base });
    return out({ ok: true }, "Logged out.");
  }
  if (cmd === "login" || cmd === "signup") {
    const username = rest[0];
    if (!username) die(`Usage: tmcli ${cmd} <username>`);
    const res = await fetch(`${base}/api/account`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, mode: cmd === "login" ? "connect" : "create" }),
    }).catch((e) => die(`Cannot reach ${base} (${e.cause?.code ?? e.message}). Is the app running?`));
    const body = await res.json().catch(() => ({}));
    if (!res.ok) die(body.error ?? `HTTP ${res.status}`);
    const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
    if (!cookie) die("Server did not return a session cookie");
    await save({ url: base, cookie, username });
    return out({ ok: true, user: body.user, simulated: body.mock }, `Logged in as ${username}${body.mock ? " (simulation mode)" : ""}.`);
  }

  // Everything else is forwarded to the server's command registry.
  const cookie = process.env.TMCLI_COOKIE ?? cfg.cookie;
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
