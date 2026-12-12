# tmcli — True Markets trading CLI

One command registry, three callers:

| Caller | Path |
| --- | --- |
| Internal LLM agent (NEAR AI) | in-process: `execute(line, ctx)` from [index.ts](index.ts) |
| `tmcli` terminal / external agents | `tmcli.mjs` → `POST /api/agent/agent-skills` → `execute(argv, ctx)` |
| Anyone with a session cookie | `curl -b … -d '{"command":"price AAPL"}' …/api/agent/agent-skills` |

Because every path ends in [commands.ts](commands.ts), guardrails (the [wallet link on Base](../../../../../../../README.md#where-the-link-is-checked), the user's [trading policy](../../../../../../../README.md#trading-policy), `MAX_ORDER_USD`, one trade per request, input validation) apply identically.

| File | Role |
| --- | --- |
| [commands.ts](commands.ts) | Command definitions (`trade`, `confirm`, `balances`, `account`, `policy`, `assets`, `price`, `orders`, `order`, `skill`), help text |
| [parse.ts](parse.ts) | Tokenizer (rejects shell metacharacters) and flag parser |
| [index.ts](index.ts) | `execute()`: never throws, returns `{ ok, text, data }`; handles `help` |
| [tmcli.mjs](tmcli.mjs) | Zero-dependency Node client; takes the session cookie from `TMCLI_COOKIE` and stores nothing |

## Table of contents

- [Use](#use)
- [True Markets APIs behind each command](#true-markets-apis-behind-each-command)
- [Adding a command](#adding-a-command)
- [Reference](#reference)

## Use

Every confirmed order spends real funds on mainnet. The CLI acts as the wallet signed in to the web app: copy that browser's session cookie. With the wallet registry on, `trade` and `confirm` also need that wallet to be linked on Base (**Link on Base** in the web app).

```bash
npm run dev                       # in app
export TMCLI_COOKIE="tm_session=…"
npm run cli -- price SPY --days 30
npm run cli -- policy                                   # your rules and the last 24 hours' use
npm run cli -- trade buy SPY --usd 50 --dry-run
npm run cli -- trade buy AAPLC --usd 50 --chain base    # pick the chain by name
npm run cli -- trade buy AAPLC --usd 50 --chain 8453    # or by chain ID
npm run cli -- trade buy SPY --usd 50 --json            # returns a quote id; nothing executes yet
npm run cli -- confirm <quote-id>                       # you sign + settle (or add --cancel)
npm run cli -- orders --limit 5                         # status and explorer links
npm run cli -- lend markets                             # bStocks Aave V4 accepts on Base, and what you hold
npm run cli -- lend positions                           # collateral, debt, health factor
npm run cli -- lend transfer NVDAC 0.5                  # flow 1: True Markets -> connected wallet (quote only)
npm run cli -- lend transfer ETH all                    # ETH: True Markets -> connected wallet (quote only)
npm run cli -- lend send ETH 0.01                       # the reverse: connected wallet -> True Markets wallet
npm run cli -- lend deposit NVDAC 0.5                   # flow 2: lend it as collateral (quote only)
npm run cli -- lend borrow USDC 100                     # flow 3: a quote only, signed in the web app
```

`--json` prints `{ ok, text, data, steps }`; exit code is `0` on success, `1` otherwise. The server defaults to `http://localhost:3000` (change it with `--url` or `TMCLI_URL`); `config` shows the URL and whether a cookie is set, and `help [command]` lists usage.

Without `--chain`, the terminal and HTTP callers use the first listing the policy allows. Test networks are refused. Only the in-app chat stops to ask which chain, and it takes the chain from the user's words rather than from the LLM's `--chain` (see [Chain selection](../../../../../../../README.md#chain-selection)).

## True Markets APIs behind each command

`tmcli.mjs` talks only to the app server. The commands call True Markets from there, through [truemarkets/](../../../../truemarkets/), so the caller never handles API credentials or signer keys.

| Command | True Markets calls |
| --- | --- |
| `trade` | `GET /v1/gateway/assets`; `POST /v1/gateway/quotes` for a share buy or any sell; then `POST /v1/gateway/orders` (`venue: "defi"`) for the quote (`--dry-run` stops before it). With a 24-hour limit, also `GET /v1/gateway/orders`. An unlinked wallet is refused before any call |
| `confirm` | `POST /v1/gateway/orders/{id}/execute`, `GET /v1/gateway/orders/{id}`, and `GET /v1/gateway/organizations/{org}/transactions` if no tx hash was found; first `GET /v1/gateway/orders` if the policy has a 24-hour limit (`--cancel` calls none) |
| `lend` | `markets`, `positions`: Aave V4 reads for Base, `GET /v1/gateway/balances` and `GET /v1/gateway/assets`. `transfer`: balances, then `POST /v1/gateway/transfers` (the review). `deposit`, `withdraw`, `borrow`: Aave reads and the health-factor simulation. `repay`: also `POST /v1/gateway/transfers` when the USDC is in the True Markets wallet. Nothing executes until **Sign** in the web app ([details](../../../../../../../README.md#lending-and-borrowing)) |
| `balances` | `GET /v1/gateway/balances` |
| `assets` | `GET /v1/gateway/assets` (on-chain spot listings only are shown) |
| `price` | `GET /v1/defi/market/prices/candles` |
| `orders` | `GET /v1/gateway/orders/{id}` for recent orders that have not settled |
| `order` | `GET /v1/gateway/orders/{id}` |
| `account` | None (read from the database) |
| `policy` | `GET /v1/gateway/orders` for the usage; the policy itself comes from Base or the database |
| `skill` | None (reads the skill's Markdown files) |

Calls that need credentials use an org token, and per-user calls, quotes included, add `TM-On-Behalf-Of` ([which calls name the user](../../../../../../../README.md#which-calls-name-the-user)). See [How True Markets is used](../../../../../../../README.md#how-true-markets-is-used) for authentication and signing.

## Adding a command

Add an entry to `COMMANDS` in [commands.ts](commands.ts) (name, summary, usage, examples, `run`), then list it in the table in [../../SKILL.md](../../SKILL.md). `help` is generated from the registry, so the agent and the CLI see it immediately.

## Reference

| Resource | Relevant to |
| --- | --- |
| [True Markets Trading REST](https://docs.truemarkets.co/api/gateway/trading-rest) | The Gateway endpoints behind `trade`, `confirm`, `balances`, `assets`, `orders`, `order` and `policy` |
| [Gateway OpenAPI spec](https://docs.truemarkets.co/openapi/gateway.yaml) | Request and response fields, such as `venue`, `qty` and `qty_unit` |
| [Market Data Service API](https://docs.truemarkets.co/api/market-data/market-data-service-api) | The price history behind `price` |
| [Auth Service API](https://docs.truemarkets.co/api/auth/auth-service-api) | The org token used by calls that need credentials |
