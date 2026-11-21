# tmcli — True Markets trading CLI

One command registry, three callers:

| Caller | Path |
| --- | --- |
| Internal LLM agent (NEAR AI) | in-process: `execute(line, ctx)` from [index.ts](index.ts) |
| `tmcli` terminal / external agents | `tmcli.mjs` → `POST /api/agent/agent-skills` → `execute(argv, ctx)` |
| Anyone with a session cookie | `curl -b … -d '{"command":"price AAPL"}' …/api/agent/agent-skills` |

Because every path ends in [commands.ts](commands.ts), guardrails (`MAX_ORDER_USD`, one trade per request, input validation) apply identically.

| File | Role |
| --- | --- |
| [commands.ts](commands.ts) | Command definitions (`trade`, `confirm`, `balances`, `account`, `assets`, `price`, `orders`, `order`, `skill`), help text |
| [parse.ts](parse.ts) | Tokenizer (rejects shell metacharacters) and flag parser |
| [index.ts](index.ts) | `execute()` — never throws, returns `{ ok, text, data }` |
| [tmcli.mjs](tmcli.mjs) | Zero-dependency Node client with session handling (`~/.config/tmcli/config.json`, mode 600) |

## Use

```bash
npm run dev                       # in app/app
npm run cli -- signup alice       # or: login alice
npm run cli -- price AAPL --days 30
npm run cli -- trade buy AAPL --usd 50 --dry-run
npm run cli -- trade buy AAPL --usd 50 --chain base-sepolia   # pick the chain
npm run cli -- trade buy AAPL --usd 50 --json     # returns a quote id; nothing executes yet
npm run cli -- confirm <quote-id>                    # you sign + settle (or add --cancel)
```

`--json` prints `{ ok, text, data, steps }`; exit code is `0` on success, `1` otherwise.

## Adding a command

Add an entry to `COMMANDS` in [commands.ts](commands.ts) (name, summary, usage, examples, `run`), then list it in the table in [../../SKILL.md](../../SKILL.md). `help` is generated from the registry, so the agent and the CLI see it immediately.
