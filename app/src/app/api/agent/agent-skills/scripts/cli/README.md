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
npm run dev                       # in app
npm run cli -- signup alice       # or: login alice (Simulation mode only)
npm run cli -- price AAPL --days 30
npm run cli -- trade buy AAPL --usd 50 --dry-run
npm run cli -- trade buy AAPL --usd 50 --chain base-sepolia   # pick the chain by name
npm run cli -- trade buy AAPL --usd 50 --chain 84532          # or by chain ID
npm run cli -- trade buy AAPL --usd 50 --json     # returns a quote id; nothing executes yet
npm run cli -- confirm <quote-id>                    # you sign + settle (or add --cancel)
```

`--json` prints `{ ok, text, data, steps }`; exit code is `0` on success, `1` otherwise.

Without `--chain`, the terminal and HTTP callers use the first listing. Only the in-app chat stops to ask which chain, and it takes the chain from the user's words rather than from the LLM's `--chain` (see [Chain selection](../../README.md#chain-selection)).

## True Markets APIs behind each command

`tmcli.mjs` talks only to the app server. The commands call True Markets from there, through [truemarkets/](../../../../truemarkets/), so the caller never handles API credentials or signer keys.

| Command | True Markets calls | Simulation mode |
| --- | --- | --- |
| `signup` (`tmcli.mjs` only) | None: refused with live credentials (sign in with a wallet in the web app and set `TMCLI_COOKIE`) | Simulated account |
| `login` (`tmcli.mjs` only) | None (reconnects an account stored on the server) | Same |
| `trade` | `GET /v1/gateway/assets`, then `POST /v1/gateway/orders` for the quote (`--dry-run` stops after the first) | Simulated assets and quote |
| `confirm` | `POST /v1/gateway/orders/{id}/execute`, `GET /v1/gateway/orders/{id}`, and `GET /v1/gateway/organizations/{org}/transactions` if no tx hash was found (`--cancel` calls none) | Simulated fill and fake tx hash |
| `balances` | `GET /v1/gateway/balances` | Derived from the order history and `GET /v1/defi/market/prices/candles` |
| `assets` | `GET /v1/gateway/assets` | Built-in ticker list |
| `price` | `GET /v1/defi/market/prices/candles` | Live |
| `order` | `GET /v1/gateway/orders/{id}` | Simulated status |
| `account`, `orders` | None (read from the server's user store) | Same |
| `skill` | None (reads the skill's Markdown files) | Same |

Calls that need credentials use an org token, and per-user calls add `TM-On-Behalf-Of`. See [How True Markets is used](../../../../../../../README.md#how-true-markets-is-used) for authentication and signing.

## Adding a command

Add an entry to `COMMANDS` in [commands.ts](commands.ts) (name, summary, usage, examples, `run`), then list it in the table in [../../SKILL.md](../../SKILL.md). `help` is generated from the registry, so the agent and the CLI see it immediately.
