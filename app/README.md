# Agentic Trading App

Developer reference for the Next.js app: chat-driven trading of stocks and ETFs through the [True Markets Gateway API](https://docs.truemarkets.co/gateway), with an internal agent that understands orders using confidential inference on [NEAR AI Cloud](https://docs.near.ai).

> **Mainnet only, real transactions.** Every signed order, deposit and withdrawal moves real funds. There is no simulation mode and no testnet or devnet support.

For what the app does, its [architecture diagram](../README.md#architecture), supported chains and how to use it, see the [root README](../README.md).

## Table of contents

- [Run](#run)
- [Deploy on Vercel](#deploy-on-vercel)
- [Storage](#storage)
  - [Tables](#tables)
  - [Setup](#setup)
  - [Concurrency](#concurrency)
  - [What the protections cover](#what-the-protections-cover)
- [How True Markets is used](#how-true-markets-is-used)
  - [Authentication and signing](#authentication-and-signing)
  - [Which calls name the user](#which-calls-name-the-user)
  - [API key setup](#api-key-setup)
  - [Endpoints](#endpoints)
  - [One order, call by call](#one-order-call-by-call)
  - [Order sizing and venue](#order-sizing-and-venue)
  - [Swaps](#swaps)
    - [What the reply contains](#what-the-reply-contains)
    - [Listed symbols](#listed-symbols)
  - [Transaction hashes and order status](#transaction-hashes-and-order-status)
- [Chain selection](#chain-selection)
- [Trading policy](#trading-policy)
  - [Saving and reading](#saving-and-reading)
  - [Enforcement](#enforcement)
  - [Settings](#settings)
  - [Rules of enforcement](#rules-of-enforcement)
  - [How the 24-hour limits are counted](#how-the-24-hour-limits-are-counted)
  - [Policies saved before this version](#policies-saved-before-this-version)
- [Lending and borrowing](#lending-and-borrowing)
  - [Files](#files)
  - [Checks, in order](#checks-in-order)
  - [Sign step](#sign-step)
  - [Aave data](#aave-data)
- [Wallet sign-in, deposits and withdrawals](#wallet-sign-in-deposits-and-withdrawals)
  - [Sign-in](#sign-in)
  - [Which origin the message names](#which-origin-the-message-names)
  - [Wallet link on Base](#wallet-link-on-base)
    - [Where the link is checked](#where-the-link-is-checked)
    - [Chat lock](#chat-lock)
  - [One True Markets wallet per connected wallet](#one-true-markets-wallet-per-connected-wallet)
  - [Deposit and withdraw](#deposit-and-withdraw)
  - [Limits](#limits)
- [Market pages and data sources](#market-pages-and-data-sources)
  - [Header and account menu](#header-and-account-menu)
  - [Price chart](#price-chart)
  - [Select Asset](#select-asset)
  - [Logos, news & asset details](#logos-news--asset-details)
  - [Discover page](#discover-page)
  - [Portfolio page](#portfolio-page)
  - [History page](#history-page)
- [Agent skill & CLI](#agent-skill--cli)
  - [Unclear requests](#unclear-requests)
- [Code map (`app/src`)](#code-map-appsrc)
- [Security notes](#security-notes)
- [Test status](#test-status)
- [Reference](#reference)

## Run

```bash
cd app
cp .env.example .env.local   # fill in the storage settings, then the credentials
npm install
npm run db:setup             # once per database: creates the tables
npm run dev                  # http://localhost:3000
```

- **Storage settings are required** to sign in and for everything tied to an account: `SUPABASE_DATABASE_URL`, `STORE_ENCRYPTION_KEY` and `SESSION_SECRET` ([Storage](#storage)). The `db:` scripts need Node 22.18 or later.
- **True Markets credentials are required** to create accounts and trade: set `TM_ORGANIZATION_ID`, `TM_API_KEY_ID` and `TM_API_PRIVATE_KEY` (from the True Markets dashboard; see [API key setup](#api-key-setup)). Without them the header shows **Trading unavailable**; prices, Discover and sign-in (with the storage settings) still work.
- **Real funds.** There is no test mode. Start with small amounts; `MAX_ORDER_USD` caps dollar orders.
- **Wallet sign-in** needs a browser wallet that supports EIP-6963. For a hosted app, see [Deploy on Vercel](#deploy-on-vercel); on other hosts also set `APP_ORIGIN`.
- Set `NEAR_AI_API_KEY` for the LLM, and set `NEAR_AI_MODEL` to a model name or delete its line: the app falls back to a default LLM only when it is unset, and [.env.example](.env.example) holds a placeholder. Without the key, a local regex parser replaces the LLM. What is sent to the model: [How NEAR AI is used](../README.md#how-near-ai-is-used).
- All settings, with comments: [.env.example](.env.example). `npm run typecheck` checks the types; `npm run build` and `npm start` run a production build.
- **Wallet link and on-chain policies** (optional; once on, [trading needs the link](#where-the-link-is-checked), and so does saving a policy): use the [deployed contract](../contracts/README.md#deployed-contract) or [deploy your own](../contracts/README.md#deploy-to-base-mainnet), then set `WALLET_REGISTRY_ADDRESS`, `WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY` and, preferably, `BASE_RPC_URL` (a trusted endpoint: orders are checked against what it returns).

## Deploy on Vercel

| Step | Action |
| --- | --- |
| 1 | Create the tables in the Supabase project: `npm run db:setup` from your machine ([Storage](#storage)) |
| 2 | Set the project's **Root Directory** to `app` |
| 3 | Add the variables below under **Settings → Environment Variables** (Vercel does not receive your local `.env` files) |
| 4 | Redeploy |

| Variable | On Vercel | Value |
| --- | --- | --- |
| `SUPABASE_DATABASE_URL` | **Required** | The transaction pooler string (port 6543) |
| `STORE_ENCRYPTION_KEY` | **Required** | The same value used with this database anywhere else |
| `SESSION_SECRET` | **Required** | A random secret. The same on all instances; changing it signs everyone out |
| `APP_ORIGIN` | Usually empty. Required for any address [sign-in does not trust on its own](#which-origin-the-message-names), such as a second custom domain, or if system environment variables are not exposed | `https://your-domain` (one origin) |
| `TM_*`, `NEAR_AI_*`, `MAX_ORDER_USD`, `LENDING_MIN_HEALTH_FACTOR`, `WALLET_REGISTRY_*`, `BASE_RPC_URL` | As locally | See [.env.example](.env.example) |

Leave **Automatically expose System Environment Variables** on: it provides the `VERCEL_*` addresses. If `APP_ORIGIN` is set for Preview deployments too, their sign-in message names that origin instead of the preview address, so limit it to Production. Preview deployments given the production database act on real accounts.

| On Vercel | Detail |
| --- | --- |
| Accounts, trading, funds, Portfolio, History, policy | Stored in Supabase, so any instance can serve any request |
| Agent skill files | Bundled with the agent routes ([next.config.mjs](next.config.mjs)) |
| Sign-in challenge replay | Remembered per instance ([Sign-in](#sign-in)) |
| Region | Choose the same region for the functions and the database to keep queries fast |

## Storage

The server writes no files. Its state is in Supabase PostgreSQL, shared by every instance.

```mermaid
flowchart LR
  subgraph S["Next.js server (any number of instances)"]
    R["Routes, agent, CLI"] --> ST["store.ts<br/>queries, locks"]
    ST --> E["secrets.ts<br/>AES-256-GCM<br/>STORE_ENCRYPTION_KEY"]
    ST --> D["db.ts<br/>postgres.js pool"]
  end
  D -- "TLS, transaction pooler :6543" --> P
  subgraph P["Supabase PostgreSQL, schema tm_app"]
    U[("users")] --- O[("orders")]
    LN[("loans")]
    PS[("pending_signers")]
    PI[("pending_items")]
    L[("locks")]
  end
```

### Tables

| Table | One row per | Holds | Encrypted | Removed |
| --- | --- | --- | --- | --- |
| `users` | Browser wallet | Gateway user id, wallets, signer key, policy copy | Signer key | Never by the app |
| `orders` | Order | The order record | No | Never by the app (latest 100 are loaded) |
| `loans` | Lending / borrowing action | The action, asset, amount and transaction hashes | No | Never by the app (latest 100 are loaded) |
| `pending_signers` | Account being created | Reserved signer key | Yes | When the account is saved |
| `pending_items` | Quote, chain question, withdrawal review | What to execute after the user's click | Yes | When taken, or after expiry when another of its kind is saved |
| `locks` | Running critical section | Owner and expiry | No | On release |

Every table also has `true_markets_wallet_registry_contract_address`: the [registry](../contracts/README.md) on Base (`WALLET_REGISTRY_ADDRESS`) the server was configured with when it created the row. In `users`, a [wallet link](#wallet-link-on-base) read from Base updates it.

| Case | Value |
| --- | --- |
| The server reads a matching wallet link: after the link transaction confirms, on a later status check, or for a quote or signature | `users`: the registry that holds the link |
| The link is removed, records other wallets or cannot be read, or a policy is saved | `users`: unchanged |
| An order is first saved | `orders`: the address at that time |
| An order's status is refreshed | `orders`: unchanged |
| A pending item is replaced, or an expired lock is taken over | The address at that time |
| No valid address configured, a row older than the column, or one copied by `db:migrate` | Null. A `users` row is filled by the next matching link read |

When a row is created, the address is recorded as configured, without checking Base for a contract there, so a value in `users` does not by itself prove a link. Only `users` and `orders` keep their rows as history.

Definitions: [db/schema.sql](db/schema.sql). Code: [store.ts](src/app/api/truemarkets/store.ts), [db.ts](src/app/api/truemarkets/db.ts), [secrets.ts](src/app/api/truemarkets/secrets.ts).

### Setup

| Variable | Value | If missing or wrong |
| --- | --- | --- |
| `SUPABASE_DATABASE_URL` | Supabase project → **Connect** → **Transaction pooler**: `postgresql://postgres.<ref>:<password>@aws-<n>-<region>.pooler.supabase.com:6543/postgres`. Percent-encode special characters in the password | Account requests fail with a message. The `https://….supabase.co` project URL is refused |
| `STORE_ENCRYPTION_KEY` | 64 hex characters (`openssl rand -hex 32`), the same everywhere one database is used | Accounts cannot be created or read |
| `SESSION_SECRET` | A random secret (`openssl rand -hex 32`) | Sign-in fails |

| Command (in `app/`) | What it does | Safe to repeat |
| --- | --- | --- |
| `npm run db:setup` | Creates schema `tm_app` and its tables, and adds columns they lack ([setup.mjs](db/setup.mjs)); the SQL can also be run in Supabase's SQL editor. Run it again before starting a newer version of the app | Yes |
| `npm run db:migrate` | Only for accounts kept in the earlier `.data/` folder: copies the `:live` accounts, their orders and pending signer keys ([migrate.mjs](db/migrate.mjs)). Reads each key back before reporting success; aborts if the database holds a different one. Prints no key and leaves the files | Yes |

After a successful migration the app no longer reads `.data/`. Keep a secure copy until you have signed in and checked the account, then delete it: it holds unencrypted keys. Old simulated accounts are not copied.

### Concurrency

| Risk with several instances | Guard |
| --- | --- |
| Two **Create wallet** requests create two signer keys, and the wrong one is kept | Lock per wallet address; the first key written to `pending_signers` wins; an existing account is never overwritten |
| **Sign** or **Confirm withdrawal** clicked twice | Taking a held item deletes it in one statement, so only one request gets it |
| Two quotes signed together pass a 24-hour limit | Lock per user, from the policy check until the order is recorded |
| An instance stops while holding a lock | The lock expires 30 seconds after its last renewal (renewed every 10 seconds) |
| A request stalls and its lock expires | The lock is checked again just before execution; if lost, nothing is executed |
| The database fails before execution | The order is not executed |
| The database fails after execution | The result is still shown; the `pending` record is refreshed later from the Gateway |

### What the protections cover

| Someone who has | Can | Cannot |
| --- | --- | --- |
| A copy of the database | Read wallets, order history and prompts | Read signer keys or held payloads |
| Write access to the database | Delete data, edit order history (which affects 24-hour limits) or a policy kept there, break locks | Forge a signer key or a payload to sign, move an account to another wallet, or change its withdrawal address |
| The database and `STORE_ENCRYPTION_KEY` | Read every signer key | Call the Gateway without the organization API key |

| Limit | Detail |
| --- | --- |
| Key management | One key in the environment, with no rotation tool. Use a KMS/HSM in production |
| TLS | Encrypted, but the server certificate is not verified unless the URL sets `sslmode=verify-full` with a trusted certificate |
| Database role | The app connects as the table owner, which row level security does not restrict |
| Supabase Free plan | Projects can be paused after a week of low activity and have [no automatic backups](https://supabase.com/pricing). A lost signer key cannot be recovered |

## How True Markets is used

True Markets provides everything on the trading side of the app: user accounts and wallets, the asset catalog, quotes, order execution, balances, portfolio and price history. All calls that need credentials go through [client.ts](src/app/api/truemarkets/client.ts) on the server. The base URL is `TM_BASE_URL` (default `https://api.truemarkets.co`, production); [config.ts](src/app/api/truemarkets/config.ts) refuses the UAT sandbox.

### Authentication and signing

| Credential | Held by | How it is used |
| --- | --- | --- |
| Organization API key (`TM_API_KEY_ID`, `TM_API_PRIVATE_KEY`; [format](#api-key-setup)) | Server environment | Signs `{key_id}.{timestamp}` with ES256 to obtain an org token. The token is cached for 55 minutes and sent as `Authorization: Bearer` |
| `TM-On-Behalf-Of` header | Set per request | Carries the Gateway user id, so quotes, orders, balances and portfolio apply to that chat user's wallets |
| User signer key (P-256, one per user) | Database, encrypted ([Storage](#storage)) | The public key is registered when the account is created. After the user clicks **Sign**, the private key stamps each payload returned with the quote ([signing.ts](src/app/api/truemarkets/signing.ts)) |

### Which calls name the user

An org token alone does not say whose account a request is for. User calls add `TM-On-Behalf-Of: <user_id>` ([client.ts](src/app/api/truemarkets/client.ts)).

| Calls | `TM-On-Behalf-Of` | Note |
| --- | --- | --- |
| Quotes | Sent | Checked on the live API on 2026-11-27: `401 unauthorized` without the header, `200` with it. The [published spec](https://docs.truemarkets.co/openapi/gateway.yaml) does not list the header for this route |
| Orders: create, list, read, execute | Sent | |
| Transfers: create, read, execute | Sent | |
| Balances and portfolio | Sent | |
| Asset catalog | Not sent | Public, no token |
| Auth token, organization users, organization transactions | Not sent | Not made for one user |

### API key setup

This app uses the [Gateway API](https://docs.truemarkets.co/gateway/quickstart), so it needs an **organization API key** from [dashboard.truemarkets.co](https://dashboard.truemarkets.co). A [Trading API](https://docs.truemarkets.co/trading-api/) key, created at app.truemarkets.co, belongs to a personal trading account. The docs treat the two separately and say a Trading API integration creates no organization or users, so do not expect it to work here.

The key file looks like this:

```json
{
  "key_id": "<key id>",
  "private_key": { "kty": "EC", "crv": "P-256", "x": "<x>", "y": "<y>", "d": "<d>" },
  "algorithm": "ES256"
}
```

Copy its parts into `.env.local` (or `.env`):

```bash
TM_ORGANIZATION_ID=<organization id, shown on the dashboard's Overview>
TM_API_KEY_ID=<key_id, without quotes>
TM_API_PRIVATE_KEY='{
  "kty": "EC",
  "crv": "P-256",
  "x": "<x>",
  "y": "<y>",
  "d": "<d>"
}'
```

- Copy only the object after `"private_key":`, from its `{` to its `}`, without a trailing comma.
- Keep the **single quotes** around it. It may stay on several lines or be joined into one.
- `algorithm` is not needed: the app always signs with ES256.
- PEM (line breaks written as `\n`) and a 64-character hex P-256 scalar are also accepted.
- Restart the server afterwards. Treat the key like a password: keep it out of git and chat tools, and revoke it if it leaks.

### Endpoints

| API | Endpoint | Used for | Code |
| --- | --- | --- | --- |
| Auth | `POST /v1/auth/api-key/token` | Exchange the signed API key for an org token | [client.ts](src/app/api/truemarkets/client.ts) |
| Account | `POST /v1/account/organizations/{org}/users` | Create a user with Solana and EVM wallets; `503` or missing wallets are retried, up to 5 attempts | [client.ts](src/app/api/truemarkets/client.ts) |
| Account | `GET /v1/account/organizations/{org}/users?external_ref_id=` | Before creating: detect a user this server holds no signer key for | [client.ts](src/app/api/truemarkets/client.ts) |
| Gateway | `GET /v1/gateway/assets` (no key) | Tradable listings for `trade` and `assets` (test networks dropped); deposit assets; Stock/ETF names, logos, descriptions and token supply | [client.ts](src/app/api/truemarkets/client.ts), [funds.ts](src/app/api/truemarkets/funds.ts), [catalog.ts](src/app/api/truemarkets/catalog.ts), [markets.ts](src/app/api/truemarkets/markets.ts) |
| Gateway | `POST /v1/gateway/quotes` | Convert and value an order given in shares (buy or sell) or dollars (sell), on behalf of the user | [client.ts](src/app/api/truemarkets/client.ts), [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) (`sizeOrder`) |
| Gateway | `POST /v1/gateway/orders` | Create an on-chain market order (`venue: "defi"`, `qty` as a string) and receive its quote and the payloads to sign. Nothing executes yet | [client.ts](src/app/api/truemarkets/client.ts) |
| Gateway | `POST /v1/gateway/orders/{id}/execute` | Submit the signatures (`auth_type: "api_key"`). The answer carries only a status | [client.ts](src/app/api/truemarkets/client.ts) |
| Gateway | `GET /v1/gateway/orders/{id}` | Status, `tx_hash` and `explorer_url`: polled after signing, refreshed by the History page, and behind the `order` command | [orders.ts](src/app/api/truemarkets/orders.ts), [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| Gateway | `GET /v1/gateway/orders?limit=100&cursor=` | The last 24 hours of orders, for the policy's 24-hour limits and the usage shown on the Policy page | [usage.ts](src/app/api/policy/usage.ts) |
| Gateway | `GET /v1/gateway/organizations/{org}/transactions?type=order&id=` | Fallback lookup when the order carries no tx hash yet | [client.ts](src/app/api/truemarkets/client.ts) |
| Gateway | `POST /v1/gateway/transfers` | Withdrawal review: create an unsigned send to the signed-in wallet | [funds.ts](src/app/api/truemarkets/funds.ts) |
| Gateway | `POST /v1/gateway/transfers/{id}/execute`, `GET /v1/gateway/transfers/{id}` | Submit the signatures, then poll while `pending` | [funds.ts](src/app/api/truemarkets/funds.ts) |
| Gateway | `GET /v1/gateway/balances` | `balances` command; total balance, account menu, asset picker holdings; withdrawals; fallback for the Portfolio page | [balances.ts](src/app/api/truemarkets/balances.ts), [funds.ts](src/app/api/truemarkets/funds.ts) |
| Gateway | `GET /v1/gateway/portfolio` | Valued balances and profit and loss on the Portfolio page; prices for the balances above | [portfolio.ts](src/app/api/truemarkets/portfolio.ts), [balances.ts](src/app/api/truemarkets/balances.ts) |
| Market Data | `GET /v1/defi/market/prices/candles` (no key) | Price chart, `price` command and portfolio value chart | [market.ts](src/app/api/truemarkets/market.ts) |
| Market Data | `GET /v1/defi/market/prices/history/batch` (no key) | Latest price and daily change (ticker tape, asset picker, chart header, portfolio fallback); Discover prices and 7-day trend; trending order | [market.ts](src/app/api/truemarkets/market.ts) |

Calls that need credentials fail with a message naming the empty settings. Public calls work without them.

Orders use the Gateway API rather than the Trading API: the latter exposes the same order endpoints but acts on one personal account, whereas this app creates a wallet per chat user with `TM-On-Behalf-Of`. Order fields and statuses follow the published Gateway spec and have not been checked against live responses, so verify with a small order first.

### One order, call by call

| Step | Triggered by | True Markets calls |
| --- | --- | --- |
| 1 Read | The user's prompt | None (NEAR AI turns it into a `trade` command; for a [swap](#swaps) it runs `assets`, which calls `GET /v1/gateway/assets`, and only replies) |
| 2 Check | `trade` | The [wallet link](#where-the-link-is-checked) first, then the [trading policy](#trading-policy) (read from Base; `GET /v1/gateway/orders` if it has a 24-hour limit), then `GET /v1/gateway/assets` to find the listing on the chosen chain. In the chat, with no chain chosen, it asks and stops here; the answer runs step 2 again |
| 3 Quote | `trade` | `POST /v1/gateway/quotes` ([on behalf of the user](#which-calls-name-the-user)) if the order needs [sizing](#order-sizing-and-venue), then `POST /v1/gateway/orders`; the app holds the payloads for 2 minutes |
| 4 Sign | The user clicks **Sign** | The wallet link, policy and usage are read again, then payloads are stamped on the server. **Cancel** discards the quote without calling execute |
| 5 Settle | After signing | `POST .../execute`, then `GET /v1/gateway/orders/{id}` every 2 seconds (up to 20 times), plus the organization transactions list if no tx hash was found |

### Order sizing and venue

The app places on-chain spot market orders only ([commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts)).

| Rule of the [Gateway spec](https://docs.truemarkets.co/openapi/gateway.yaml) | What the app does |
| --- | --- |
| `venue` defaults to `smart`, which can pick the exchange | Sends `venue: "defi"` and the listing's `chain` |
| Exchange sells and funded exchange buys are submitted by the create call, with nothing to sign | Never selects an exchange listing. Should an order still come back submitted, it is recorded and the chat says so; it is not shown as a quote |
| `qty` is a decimal string | Sends strings |
| A market buy is sized with `qty_unit: "quote"` | A share buy is converted to the quoted dollar amount, rounded to cents |
| A DeFi sell is sized with `qty_unit: "base"` | A dollar sell is converted to the quoted token quantity |
| Spot chains: `solana`, `base`, `robinhood`, `hypercore-spot` | The Policy page offers these four |
| `asset_class` is `stock` or `crypto` | The policy uses these two. The quote card's **ETF** label comes from the listing's name |

### Swaps

The Gateway's [order request](https://docs.truemarkets.co/openapi/gateway.yaml) names one asset and no destination asset, so the app has no swap. The user sends two orders.

```mermaid
flowchart TD
  P["Chat prompt"] --> Q{"Exchange one asset<br/>for another?"}
  Q -- no --> O["Handled as usual"]
  Q -- yes --> L["assets TICKER for each side<br/>(--chain if named), never trade"]
  L --> R["Reply with the two orders:<br/>listed symbols, buy amount left open"]
  R --> S["User sends the sell, signs,<br/>waits until it is complete"]
  S --> B["User fills in the amount,<br/>sends the buy, signs"]
```

| Request | Internal agent (NEAR AI) | Local parser (no `NEAR_AI_API_KEY`) |
| --- | --- | --- |
| `Sell 2 shares of NVDAC for TSLA` | Runs no `trade`, not even for the sell. Replies with the two orders | Reads only the sell and ignores `for TSLA` |
| `Sell $25 of NVDAC for TSLA` | The same | Reads a $25 sell and ignores `for TSLA` |
| `Swap NVDAC into TSLA` | The same | Not read as an order. Replies with an example order |
| `Sell 2 shares of NVDAC for USDC` (or `for USD`) | Ordinary sell | Ordinary sell |

#### What the reply contains

The suggested messages are meant to be sent as they are, apart from the buy amount.

| Part | Rule | For `Sell $0.0003 of NVIDIA for TSLA on Base` |
| --- | --- | --- |
| Symbols | A company name becomes its ticker, then `assets` finds the listed symbol for each side. If several fit, the user chooses | `NVDAC`, `TSLAC` |
| Sell amount | A dollar amount under $0.01, or with more than 2 decimals, is not repeated. The user is asked whether they meant that number of shares | `Sell 0.0003 shares of NVDAC on Base` |
| Buy amount | Never copied from the sell: the proceeds are unknown until it completes | `Buy $AMOUNT of TSLAC on Base` |
| Chain | Kept if the user named one. None is added | Base |

#### Listed symbols

Public catalog on 2026-11-27, on-chain listings:

| Ticker | On Base | On other chains |
| --- | --- | --- |
| NVDA | `NVDAC` | `NVDA` (Robinhood), `NVDAon` and `NVDAX` (Solana) |
| TSLA | `TSLAC` | `TSLA` (Robinhood), `TSLAON` and `TSLAX` (Solana) |

A plain order is not redirected to the issuer's symbol. `Buy $20 of TSLA on Base` matches the exact symbol `TSLA`, so the chat says it is not available on Base and asks for a chain that lists it. Type `TSLAC` to buy on Base.

The swap rules are instructions to the LLM in [SKILL.md](src/app/api/agent/agent-skills/SKILL.md), not checks in the CLI. Every order still needs **Sign**, so read the quote card before signing.

### Transaction hashes and order status

- **Real hashes only.** The app shows the Gateway's `tx_hash` and nothing else. The link is its `explorer_url`, or else the chain's mainnet explorer ([explorer.ts](src/app/api/truemarkets/explorer.ts)).
- **Recorded before submission.** The order is saved as `pending` before it is executed: if that write fails, nothing is executed. Later failures to read or update it cannot lose it.
- **Unclear outcomes.** If the execute call fails and the Gateway cannot confirm what happened, the order is kept and the chat says to check **History** before ordering again.
- **Still settling.** An order that is not final after about 40 seconds is reported as pending. The History page refreshes it for up to 7 days ([orders.ts](src/app/api/truemarkets/orders.ts)).
- **CeFi.** The app places no exchange orders. One already in the history has no on-chain transaction.

## Chain selection

The chat never picks a chain for the user. Examples of what a user sees: [root README](../README.md#choosing-a-chain).

```mermaid
flowchart TD
  P["Buy / sell prompt"] --> C{"Exactly one chain name or ID,<br/>listing the ticker and<br/>allowed by the policy?"}
  C -- yes --> Q["Quote, then Sign / Cancel"]
  C -- no --> A["Ask: which chain?<br/>hold the order for 5 minutes"]
  A --> N{"Next message is just<br/>a chain name or ID?"}
  N -- "yes (no LLM call)" --> C2{"Lists the ticker<br/>and is allowed?"}
  C2 -- yes --> Q
  C2 -- no --> A
  N -- no --> D["Drop the held order,<br/>handle the message as new"]
```

- **The user decides.** `trade` reads the chain from the user's own prompt or answer ([chains.ts](src/app/api/truemarkets/chains.ts)). A `--chain` that the LLM added on its own is ignored.
- **Accepted forms.** Names and aliases (`Base`, `eth`, `arbitrum one`) and EVM chain IDs (`8453`, `chain ID 4663`). Solana has no chain ID.
- **Policy.** Only chains the user's [trading policy](#trading-policy) allows are quoted or offered.
- **Cautious matching.** In an order, a one-word name needs a marker (`on Base`, `Base network`, `chain: base`, `, base`), so `Buy $50 of Robinhood` is not read as the Robinhood chain. When unsure, the Agent asks.
- **One listing.** The Agent still asks, even if only one chain lists the ticker.
- **Held order.** One per user, kept in the database for 5 minutes ([pending.ts](src/app/api/agent/pending.ts)), so any server instance can take the answer. The order limits, ticker and policy are checked before the question.
- **Chat only.** The terminal CLI and `POST /api/agent/agent-skills` do not ask: without `--chain` they use the first listing the policy allows.

## Trading policy

**Policy** in the left menu is where a user sets the rules for orders on their account. It needs a signed-in True Markets account. With the [wallet registry](../contracts/README.md#trading-policy) deployed and configured, each policy is stored on Base under the pair **connected wallet + True Markets EVM wallet**. The [chat stays locked](#chat-lock) until the user has saved one; the defaults can be saved as they are.

### Saving and reading

```mermaid
sequenceDiagram
  participant U as Connected wallet
  participant A as Policy page
  participant S as Next.js server
  participant R as Registry (Base)
  A->>S: GET /api/policy
  S->>R: policyOf(owner, True Markets wallet), linkOf(owner)
  S-->>A: Policy in force, its source, link state, 24-hour usage
  A->>S: POST /api/policy (new policy)
  S->>S: Validate
  S->>R: Dry run of setPolicy()
  S-->>A: Call data
  A->>U: Confirm transaction
  U->>R: setPolicy(True Markets wallet, policy)
  R-->>R: Check link and values, store, emit PolicySet
  A->>S: GET /api/policy until the new record is read
```

| Setup | Policy in force | Saving |
| --- | --- | --- |
| Registry deployed, record exists | The Base record | `POST /api/policy` prepares the call; the connected wallet sends it |
| Registry deployed, no record yet | The server's saved policy if any, else the defaults. The page says **Linked**, or **Your True Markets wallet has not linked to your connected wallet yet** | Same; needs the wallet link |
| Registry deployed, wallet unlinked later | The Base record stays in force; [orders are refused](#where-the-link-is-checked) | Link again first |
| `WALLET_REGISTRY_ADDRESS` empty, or no contract there | The server's saved policy, else the defaults | `PUT /api/policy` stores it in the database |
| Base unreadable, wrong network or invalid address | None: orders are refused and the page shows the error | Not possible |

The server reads the record from the contract for every `trade`, every **Sign** and every page load. It keeps no copy of it, so editing the server's database cannot loosen a policy that is on Base.

### Enforcement

```mermaid
flowchart TD
  S[("Registry on Base<br/>(or the database)")] -.-> A
  H["Gateway order list<br/>+ this app's records"] -.-> A
  O["Order from chat, tmcli or HTTP"] --> L{"Wallet linked on Base?<br/>(registry on)"}
  L -- "yes, or no registry" --> A{"Check: on, side,<br/>order count, dollar limits"}
  L -- "no, or unreadable" --> Y["Refused<br/>nothing is executed"]
  A -- pass --> B{"Listing: ticker,<br/>asset class, chain"}
  B -- pass --> V{"Value after sizing<br/>(a Gateway quote unless<br/>it is a dollar buy)"}
  V -- within limits --> Q["Quote: Sign / Cancel"]
  A -- refuse --> X["Blocked by your trading policy<br/>nothing is executed"]
  B -- refuse --> X
  V -- over --> X
  Q -- Sign --> C{"All checks again, with the<br/>latest link, policy and history"}
  C -- pass --> E["Sign, execute, settle,<br/>record the order"]
  C -- refuse --> X
```

### Settings

| Setting | Field | Accepted values | Default | Checked against |
| --- | --- | --- | --- | --- |
| Agent trading | `enabled` | On / paused | On | Every order and signature |
| Max per order (USD) | `maxOrderUsd` | $0.01 up to `MAX_ORDER_USD`, 2 decimals, or empty | Empty | The order's [USD value](#order-sizing-and-venue), buys and sells |
| Max per 24 hours (USD) | `dailyUsd` | $0.01 to $1,000,000,000, 2 decimals, or empty | Empty | Used amount + this order |
| Max orders per 24 hours | `dailyOrders` | 1 to 100, or empty | Empty | Orders already counted |
| Sides | `sides` | `buy`, `sell` (at least one) | Both | The order's side |
| Asset classes | `assetClasses` | `stock`, `crypto` (at least one). The Policy page offers `stock` only | Both; `stock` once saved on the Policy page | The listing's `asset_class` |
| Allowed tickers | `allowedSymbols` | Up to 50 | Empty (any) | The listing symbol or its underlying (`AAPL` covers `AAPLC`) |
| Blocked tickers | `blockedSymbols` | Up to 50 | Empty | Same; wins over the allowed list |
| Chains | `chains` | `null` (any), or at least one of `solana`, `base`, `robinhood`, `hypercore-spot` | Any | The listing's chain |

### Rules of enforcement

| Aspect | Behaviour | Code |
| --- | --- | --- |
| Where | On the server, inside `trade` and Sign, so the LLM, terminal and HTTP callers are all bound | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts), [policy.ts](src/app/api/policy/policy.ts) |
| Loading | The Base record first, then the server copy. A read failure refuses the order | [source.ts](src/app/api/policy/source.ts), [onchain.ts](src/app/api/policy/onchain.ts) |
| Required by the chat | The chat screen asks for a saved policy; `trade` and Sign apply the defaults when there is none | [Chat.tsx](src/components/Chat.tsx) |
| Writing | Signed-in user, this origin only, whole policy validated, so a partial request cannot drop a rule | [route.ts](src/app/api/policy/route.ts) |
| Agent access | Read-only: the `policy` command. No command writes a policy | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| Refusal | The chat shows the reason. No further trade runs in the same request, so the LLM cannot retry with other terms | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| Changed after a quote | **Sign** applies the new policy. A refused quote is discarded and nothing is executed | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) (`settleQuote`) |
| Quotes signed together | One signature at a time per user across all server instances, from the check until the order is recorded, so they cannot jointly pass a 24-hour limit | [store.ts](src/app/api/truemarkets/store.ts) (`withLock`) |

### How the 24-hour limits are counted

The Gateway's order list is read only when a 24-hour limit is set, and to show usage on the Policy page ([usage.ts](src/app/api/policy/usage.ts)).

| Case | Behaviour |
| --- | --- |
| Window | The last 24 hours, rolling, by order creation time |
| Source | `GET /v1/gateway/orders`, including orders placed outside this app, plus orders this app submitted that the list does not show |
| Counted | Buys and sells, except `failed` orders and `canceled` ones that traded nothing. A cancelled order's filled part counts. An order with an unknown outcome counts. Unsigned quotes do not |
| Value of a filled order | Executed quantity × average price |
| Value of an unfilled order | Its quantity if given in dollars, else the value stored by this app |
| No value known | Orders are refused while a 24-hour dollar limit is set |
| More than 500 orders in 24 hours, or the list cannot be read | Orders under a 24-hour limit are refused |
| Not counted | Fees, deposits and withdrawals |

### Policies saved before this version

| Saved value | Read as |
| --- | --- |
| Asset types **Stocks** and **ETFs** both | Asset class `stock` |
| Only one of them | Neither: `stock` includes ETFs, so allowing it would widen the rule |
| **Other** | Asset class `crypto` |
| Chains such as `exchange` or `arbitrum` | Never match. If no listed chain remains, nothing can be traded until the policy is saved again |

## Lending and borrowing

bStocks (Coinbase tokenized stocks) as collateral and USDC as the loan, on Aave V4 on Base mainnet. User-facing description: [root README](../README.md#lending-and-borrowing). Plan and research: [docs/bstocks-loan-plan.md](../docs/bstocks-loan-plan.md).

### Files

| Path | Role |
| --- | --- |
| [api/lending/aave.ts](src/app/api/lending/aave.ts) | The Aave client (`@aave/client`): markets, the user's position, the health factor after an action, and the transactions of each action. Nothing here signs or sends |
| [api/lending/service.ts](src/app/api/lending/service.ts) | `lend` (the `tmcli lend` command: checks, balances, approval questions, quote), `settleLend` (the Sign step) and `overview` (the Lending page) |
| [api/agent/pending.ts](src/app/api/agent/pending.ts) | Holds the question the Agent is waiting on (`approval`, `question`) |
| [api/lending/route.ts](src/app/api/lending/route.ts) | `GET /api/lending`: position, balances in both wallets, markets |
| [api/lending/history/route.ts](src/app/api/lending/history/route.ts) | `GET /api/lending/history` and `POST` (the chat records an action): the Lending / Borrowing History tab |
| [api/lending/confirm/route.ts](src/app/api/lending/confirm/route.ts) | `POST /api/lending/confirm`: the Sign / Cancel buttons only. Streams steps, then (Aave actions) the transactions for the wallet |
| [components/Lending.tsx](src/components/Lending.tsx) | The Lending page. Its chat is the same [`Chat`](src/components/Chat.tsx), which shows a loan quote and asks the connected wallet to send each transaction |
| [agent-skills/references/lending.md](src/app/api/agent/agent-skills/references/lending.md) | The skill document the model reads for lending |

### The three flows

| Flow | Command | Quote holds | After **Sign** |
| --- | --- | --- | --- |
| 1. Move | `lend transfer SYMBOL AMOUNT\|all` (bStocks, USDC, **ETH**) | The prepared Gateway transfer | The server signs and executes it, then waits up to 60 seconds for the balance (`settleTransfer`) |
| 2. Lend | `lend deposit SYMBOL AMOUNT\|all` | Symbol and amount, or `all` for the connected wallet's whole balance | The connected wallet sends approve, then supply. Nothing is moved from the True Markets wallet |
| 3. Borrow | `lend borrow USDC AMOUNT` | Amount, and the health factor the user approved, if any | The connected wallet sends the borrow |

User-facing description and diagrams: [root README](../README.md#the-three-flows).

### Checks, in order

| # | Check | Outcome |
| --- | --- | --- |
| 1 | Chain named in the prompt, and whether the symbol is a bStock Aave lists | Base only. Another chain or a non-bStock: refused, with the bStocks held on Base |
| 2 | Wallet link on Base, trading pause, allowed chains (Base must be allowed), allowed and blocked tickers | Refused, as for orders |
| 3 | Reserve paused or frozen | Refused until it reopens |
| 4 | Asset: only USDC is borrowed or repaid, only a bStock is lent or withdrawn. A transfer moves either | Refused |
| 5 | Transfer: the True Markets wallet holds the amount, as the same token contract Aave uses | **Asks** to move what it holds, or refuses |
| 6 | Transfer: fee over 5% of the amount (`FEE_ASK_SHARE`) | **Asks** |
| 7 | Deposit: the amount is in the connected wallet | **Asks** to lend what is there, or to move the rest first |
| 8 | Borrow: collateral and borrowing power | Asks what to lend first; nothing is quoted |
| 9 | Borrow: `MAX_ORDER_USD` and the per-order limit | Refused |
| 10 | Borrow: Aave's `preview` health factor | Under 1.05 (`HARD_MIN_HEALTH_FACTOR`) or unsafe: refused. Under the floor: **asks**. No answer: **asks** to check again |
| 11 | Withdraw: health factor against the floor | Refused under the floor |
| 12 | Repay: the USDC is in the connected wallet, or the shortfall is in the True Markets wallet | Refused, naming both balances |
| 13 | One quote per request (`tradesLeft`) | Refused |

### Approval questions

| Item | Detail |
| --- | --- |
| Hold | `askApproval` stores the command that "yes" would run as an `approval` item in `tm_app.pending_items`: encrypted, one per user, 5 minutes |
| Event | An `approval` event makes the chat show **Yes** / **No** |
| Answer | [index.ts](src/app/api/agent/index.ts) matches yes or no **before** the LLM is called. Any other message drops the question |
| Run | The stored command runs again with `ctx.approved`, so every check is repeated. A command line cannot set `ctx.approved` |
| Risky borrow | The approval carries the health factor shown. If it has since fallen by more than 0.02, the Agent asks again |
| Open questions | Not yes/no: see [Unclear requests](#unclear-requests) |
| Outside the chat | The terminal CLI and `POST /api/agent/agent-skills` get the question as text and store nothing |

### Sign step

| Step | Detail |
| --- | --- |
| Hold | A quote is a `lending` item in `tm_app.pending_items`: encrypted, single use, bound to the user, 2 minutes. No new table |
| Re-check | Link, policy, paused reserve and (borrow, withdraw) the health factor, read again |
| Transfer | Flow 1, and a repayment short of USDC: the reviewed transfer from [funds.ts](src/app/api/truemarkets/funds.ts) is signed with the user's signer key and executed. The destination is always the connected wallet |
| Build | `aave.ts` returns the transactions. Each must be on chain 8453, send no ETH, and call the Aave spoke, its signature gateway or a bStock or USDC contract. Anything else aborts |
| Send | The `txs` event reaches the browser, and the connected wallet sends each one in order (`eth_sendTransaction`), waiting for each receipt |

The True Markets Gateway signs orders and transfers only. It has no endpoint for an arbitrary contract call, so the True Markets wallet cannot supply an Aave position itself.

### Aave data

| Item | Source |
| --- | --- |
| Markets, collateral factors, APYs, status | `reserves` for chain 8453 (the ["Coinbase Stocks" spoke](https://pro.aave.com/explore/market/ODQ1Mzo6MHgxNzkwNURiMGU0QTM1MTQ0Njc1Mzk5NTZjMDg0MTgwNjE2QUU3QjhE)) |
| Position | `userPositions`, `userSupplies`, `userBorrows` |
| Health factor after an action | `preview` (an error variant is a refusal) |
| Balances in the True Markets wallet | Gateway `GET /v1/gateway/balances`, and `GET /v1/gateway/assets` to confirm the token address equals Aave's |
| Balances in the connected wallet | `balanceOf` on Base through `BASE_RPC_URL` |
| Rough dollar value of a token (only in the "lend first" message) | Market Data API candles |

| Setting | Default | Meaning |
| --- | --- | --- |
| `LENDING_MIN_HEALTH_FACTOR` | `1.5` | Safety floor: a borrow below it needs approval, a withdrawal below it is refused. A value of 1 or less is ignored |

## Wallet sign-in, deposits and withdrawals

### Sign-in

| Step | What happens | Code |
| --- | --- | --- |
| Discover | Wallets announce themselves through [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963); the user picks one | [eip6963.ts](src/components/wallet/eip6963.ts), [ConnectModal.tsx](src/components/wallet/ConnectModal.tsx) |
| Challenge | `POST /api/auth/nonce` returns an [EIP-4361](https://eips.ethereum.org/EIPS/eip-4361) message bound to the [app's origin](#which-origin-the-message-names), valid for 5 minutes, and sets it as a signed, HttpOnly cookie | [challenges.ts](src/app/api/auth/challenges.ts) |
| Sign | The wallet signs it (`personal_sign`); `POST /api/auth/verify` checks the signature against the message in the cookie, clears that cookie and sets an HMAC-signed, HttpOnly session cookie (7 days) | [session.ts](src/app/session.ts) |
| Create | `POST /api/account` creates the True Markets wallet. The Gateway has no field for an external address, so it is stored in `external_ref_id` (`evm_<address>`) and in the database | [client.ts](src/app/api/truemarkets/client.ts) |

Switching accounts in the wallet, or revoking access, signs the user out.

```mermaid
sequenceDiagram
  participant W as Wallet
  participant B as Browser
  participant N as POST /api/auth/nonce
  participant V as POST /api/auth/verify
  B->>N: address, chain id
  N->>N: Pick a trusted origin
  N-->>B: nonce, message + signed challenge cookie
  B->>W: personal_sign(message)
  W-->>B: signature
  B->>V: nonce, signature (+ challenge cookie)
  V->>V: Check cookie, expiry, nonce, signature
  V-->>B: Session cookie, challenge cookie cleared
```

The two requests share no server memory, so they may reach different server instances.

| Challenge check | Behaviour |
| --- | --- |
| Cookie missing or altered, another nonce, or older than 5 minutes | Refused: "The sign-in request expired. Please try again." |
| Answered a second time on the same instance | Refused |
| Replayed on another instance within 5 minutes | Accepted. It takes both the HttpOnly cookie and the signature |
| Two tabs signing in at once | Only the latest challenge is kept; the other tab has to try again |

### Which origin the message names

The server never takes the origin from an unchecked `Host` header, so a phishing site cannot get a message that names itself.

| Order | Condition | Origin used |
| --- | --- | --- |
| 1 | `APP_ORIGIN` is set | `APP_ORIGIN`, whatever address was opened |
| 2 | The host is `localhost` or `127.0.0.1` | `http://<host>` |
| 3 | The host equals `VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_BRANCH_URL` or `VERCEL_URL` | `https://<host>` |
| 4 | Anything else | None: sign-in fails, naming the host to set in `APP_ORIGIN` |

### Wallet link on Base

Creating a True Markets wallet also asks the connected wallet to record the link on Base mainnet, in [TrueMarketsWalletRegistry](../contracts/README.md).

Set `WALLET_REGISTRY_ADDRESS` to the [deployed contract](../contracts/README.md#deployed-contract), or to your own.

| Step | What happens | Code |
| --- | --- | --- |
| Notice | Before **Create True Markets wallet**, the dialog says a Base transaction follows and that it is public | [ConnectModal.tsx](src/components/wallet/ConnectModal.tsx) |
| Approve | `POST /api/registry` takes the wallets from the server's database (never from the request), reads the registry, signs a 10-minute EIP-712 approval and dry-runs `link()` | [registry.ts](src/app/api/registry/registry.ts), [route.ts](src/app/api/registry/route.ts) |
| Send | The browser switches the wallet to Base and asks it to send `link()`; the wallet pays the fee | [useRegistryLink.ts](src/components/wallet/useRegistryLink.ts), [evm.ts](src/components/wallet/evm.ts) |
| Record | After the transaction confirms, the browser asks for the status again; the server reads the link from Base and stores the registry address on the [`users` row](#tables) | [useRegistryLink.ts](src/components/wallet/useRegistryLink.ts), [registry.ts](src/app/api/registry/registry.ts) |
| Show | The success dialog, the account menu, the Policy page and the [locked chat](#chat-lock) show the status (`GET /api/registry`), with a **Link on Base** button while **Not linked** | [RegistryLink.tsx](src/components/wallet/RegistryLink.tsx) |

| Situation | Behaviour |
| --- | --- |
| `WALLET_REGISTRY_ADDRESS` empty | Off: nothing is shown or sent. Policies stay on the server |
| `WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY` empty | No new links, and no link is required to trade. With an address set, policies are still read from Base, and already linked wallets can save them |
| No contract at `WALLET_REGISTRY_ADDRESS` on Base | Off, with a warning in the server log. Policies stay on the server |
| User rejects, or has no ETH on Base | The account is kept, but cannot trade; link later from the chat, the account menu or the Policy page |
| Account created before the registry was configured | Shows **Not linked** with the button; no automatic prompt. No order is accepted until then |
| Base records other wallets for the address | Shows **Different record**; call `unlink()` from that wallet, then link again |

Deposits and withdrawals work without the link. With the registry on, trading and saving a [trading policy](#trading-policy) on Base need it.

#### Where the link is checked

| Place | Rule | Code |
| --- | --- | --- |
| Chat screen | No prompt until linked ([Chat lock](#chat-lock)) | [Chat.tsx](src/components/Chat.tsx) |
| Quote: `trade`, including `--dry-run` | Refused before the policy is read or the Gateway is asked for a quote. No further trade runs in the same request | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) (`requireLink`) |
| Sign: the **Sign** button or `confirm` | Read again, so a link removed after the quote counts. A refused quote is discarded and nothing is executed | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) (`settleQuote`) |
| Not checked | Cancel, read commands, deposits and withdrawals | |

| Topic | Rule ([registry.ts](src/app/api/registry/registry.ts), `linkViolation`) |
| --- | --- |
| Callers | The chat, `tmcli`, `POST /api/agent`, `/api/agent/confirm` and `/api/agent/agent-skills` all end in these two commands |
| Linked means | `linkOf(connected wallet)` records the account's True Markets EVM and Solana wallets, taken from the server's database |
| Required when | `WALLET_REGISTRY_ADDRESS` and `WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY` are set and the address has a contract on Base |
| Cannot be checked (Base unreadable, wrong network, invalid setting) | The order is refused |
| Freshness | Read from the contract for every quote and signature |

#### Chat lock

The chat opens in two steps, checked in this order ([Chat.tsx](src/components/Chat.tsx)). The link comes first because a policy is saved on Base only for a linked wallet.

```mermaid
flowchart TD
  O["Chat opens (signed-in account)"] --> L{"GET /api/registry<br/>linked, or off?"}
  L -- "no, or unknown" --> X1["Locked: link message<br/>Link on Base / Retry"]
  X1 -- "link confirmed" --> P
  L -- yes --> P{"GET /api/policy?only=source<br/>base or server?"}
  P -- "default: none saved" --> X2["Locked: Set your trading policy first<br/>Go to the Policy page / Check again"]
  P -- "no answer, or error" --> X3["Locked: checking, or the error<br/>Retry"]
  X2 -- "save, then return to Trade" --> O
  P -- yes --> U["Prompt box open"]
```

**1. Wallet link** (`GET /api/registry`)

| `status` | Chat | Message above the prompt box | Below the message |
| --- | --- | --- | --- |
| No answer yet | Locked | Checking your wallet link on Base… | Nothing |
| `unlinked` | Locked | Link your connected wallet to your True Markets wallet to start trading. | **Not linked**, **Link on Base** |
| `mismatch` | Locked | Same | **Different record**, how to `unlink()` and link again |
| Request failed (Base unreadable, invalid registry settings) | Locked | Your wallet link on Base could not be checked. The chat stays locked until it can be. | The error, **Retry** |
| `linked` | Next check | None | None |
| `off` (address or attestor key empty, or no contract at the address) | Next check | None | None |

**2. Saved policy** (`GET /api/policy?only=source`, which reads the policy but not the order history)

| `source` | Meaning | Chat | Message above the prompt box | Below the message |
| --- | --- | --- | --- | --- |
| No answer yet | Being read | Locked | Checking your trading policy… | Nothing |
| `default` | Nothing saved | Locked | Set your trading policy first: save it on the Policy page to start trading. | **Go to the Policy page**, **Check again** |
| Request failed (Base or database unreadable) | Unknown | Locked | Your trading policy could not be checked. The chat stays locked until it can be. | The error, **Retry** |
| `base` | Recorded on Base | Open | None | None |
| `server` | Kept on the app server, including one saved before the registry was configured | Open | None | None |

| Topic | Behaviour |
| --- | --- |
| Example prompts | An empty **Trade** chat shows the trade examples (`Buy $50 of SPY`, …) and, below them, **Lend**, **Borrow** and **Repay** chips (`Lend 1 TSLAC`, `Borrow 50 USDC`, `Repay 50 USDC`) for Aave V4's Coinbase Stocks market on Base. A chip fills the prompt box; nothing is sent until the user sends it ([Chat.tsx](src/components/Chat.tsx)) |
| While locked | The prompt box (placeholder **Link your wallet on Base first** or **Set a trading policy first**), **Send** and chain buttons are disabled; example prompts are hidden |
| Link unlocking | The link check passes at once when the transaction confirms, wherever **Link on Base** was clicked. If the app stops waiting first, **Check again** asks the registry again |
| Policy unlocking | Read again each time the chat opens, so returning from the Policy page is enough. If a save confirms on Base after that, click **Check again** |
| Saving the defaults | Allowed: the Policy page enables its save button while nothing is saved |
| Registry on, attestor key empty | A wallet that is not linked cannot save on Base, so its chat stays locked unless a policy is already saved on the server |
| Failed re-check | The link check keeps the last answer from this page session; the policy check starts over and stays locked until it succeeds |
| Server | The server [checks the link itself](#where-the-link-is-checked) at quote and at Sign. A saved policy is required by the chat screen only: `POST /api/agent`, `/api/agent/confirm`, `/api/agent/agent-skills` and `tmcli` apply the [trading policy](#trading-policy) in force, the defaults if none is saved |

### One True Markets wallet per connected wallet

Each connected wallet address gets its own True Markets account, with one Solana and one EVM wallet. Connecting and signing in does not create it: the user clicks **Create True Markets wallet**.

| Aspect | Behaviour | Code |
| --- | --- | --- |
| Ownership | The server verifies the wallet's signature before it starts a session for that address | [verify/route.ts](src/app/api/auth/verify/route.ts) |
| Creation | The first request creates the account; later requests return the same one | [client.ts](src/app/api/truemarkets/client.ts) (`openWalletUser`) |
| Duplicates | A per-address lock in the database stops simultaneous requests, on any instance, from creating more than one account. The first signer key reserved wins | [store.ts](src/app/api/truemarkets/store.ts) (`withLock`, `reservePendingSigner`) |
| Storage key | `tm_app.users.wallet_address`, the address in lower case. Address capitalization and chain id do not matter | [store.ts](src/app/api/truemarkets/store.ts) (`getUserByWallet`) |
| Wallet switch | When the app detects another account in the browser wallet, it signs out, so the new address has to sign in itself | [WalletContext.tsx](src/components/wallet/WalletContext.tsx) |

### Deposit and withdraw

- **Deposit** is an on-chain transfer the browser wallet sends to the True Markets EVM wallet. **Review deposit** shows a quote with **Sign** and **Cancel**; the wallet opens only after **Sign**. The modal is titled **Deposit funds into True Markets wallet**. The **Asset and network** field offers the catalog's stablecoins on Base, Arbitrum and Robinhood (and Ethereum, Optimism or Polygon if the catalog lists them); native coins such as ETH on Base are not offered, switches or adds the chain, checks the balance and waits for the receipt. The wallet pays the network fee. True Markets can take a few minutes to show the balance.
- **Withdraw** creates a Gateway transfer, shows it for review, then signs and executes it on **Confirm withdrawal**. The destination is always the signed-in wallet; the server rejects a transfer that does not match the request before signing. The agent has no command for deposits or withdrawals.

### Limits

- Externally owned accounts only: smart contract wallets (ERC-1271) cannot sign in.
- EVM only: balances on Solana cannot be withdrawn to the connected wallet, and Solana deposits are not offered.
- Mainnet only: test networks are not offered anywhere.
- `MAX_ORDER_USD` limits orders given in dollars. It does not limit orders given in shares; a user's [per-order limit](#trading-policy) does.
- On-chain spot market orders only: no exchange (CeFi), limit or perpetual orders.
- If True Markets already has a user for a wallet but its signer key is lost (the database row, or `STORE_ENCRYPTION_KEY`), the account cannot be reopened.

## Market pages and data sources

### Header and account menu

| Element | Behaviour | Code |
| --- | --- | --- |
| Total balance | The USD value of the True Markets gateway wallet **plus** the connected wallet, refreshed every minute and after a deposit or withdrawal. Exchange venues and tokens without a price are excluded; hidden on narrow screens, as is the top bar's **Deposit funds** | [TotalBalance.tsx](src/components/wallet/TotalBalance.tsx), [useAccountBalances.ts](src/components/wallet/useAccountBalances.ts) |
| Account menu | Click the connected wallet (top right): **Total balance**, **Connected wallet** and **True Markets gateway wallet** in USD; a **Connected wallet** card with one sub-card per chain, each listing its tokens (the same card style as the gateway wallet's); then the gateway wallet's tokens with deposit, withdraw and copy actions, the wallet link status, navigation and sign-out | [AccountMenu.tsx](src/components/wallet/AccountMenu.tsx), [BalanceSummary.tsx](src/components/wallet/BalanceSummary.tsx), [WalletCards.tsx](src/components/wallet/WalletCards.tsx) |

The connected wallet's balances come from `GET /api/balances/connected`, which reads Base, Ethereum, Arbitrum, Optimism, Polygon and Robinhood chain on-chain with each chain's public RPC: the native coin and every token of the True Markets asset catalog on that chain (one batched call per chain). A chain whose RPC fails is left out. Prices: stablecoins $1, then the Gateway's, then public market quotes; a token without a price shows its amount only and is left out of totals. See `connectedWalletBalances` in [balances.ts](src/app/api/truemarkets/balances.ts).

### Price chart

[PriceChart.tsx](src/components/PriceChart.tsx) calls [`/api/prices`](src/app/api/prices/route.ts), which returns closes from the Market Data API (`/v1/defi/market/prices/candles`, no key) and refreshes every minute.

| Period | Resolution |
| --- | --- |
| **1h** | 1 minute |
| **24h** | 5 minutes |
| **Week** | 1 hour |
| **Month** | 4 hours |
| **Year** (default) | 1 day |

Intraday times are UTC. Tokenized listings are tried as `TICKER`, `TICKERC`, `TICKERX`. A ticker with no data in the chosen period, or none at all, shows a message instead of a line. The header's change is always against the previous daily close. The executed price comes from the Gateway quote.

### Select Asset

Clicking the asset (top left of the chart) opens [AssetPicker.tsx](src/components/AssetPicker.tsx):

| Part | Behaviour |
| --- | --- |
| Search | By ticker or name |
| Filters | Asset type (**Stock** or **ETF**) and network (those the catalog lists). They combine, and apply to holdings too |
| **Your Holdings** | The signed-in account's stocks and ETFs, largest value first |
| **Trending Equities Markets** | Every stock and ETF, ranked by token value ([`/api/trending`](src/app/api/trending/route.ts)); listed A–Z if no ranking is available |
| Rows | Logo, name, price and daily change. An **ETF** or **Stock** tag; the catalog has no ETF flag, so funds are recognised by name (`catalog.ts`, shared with Discover) |

The news panel and the **About** card follow the selected ticker (side by side below the chart, news on the left; they stack when the pane is narrow). Logos, news and company details come from live sources; ETF summaries are built into the app.

### Logos, news & asset details

**Logos.** True Markets supplies the image links; third parties host the image files.

1. [catalog.ts](src/app/api/truemarkets/catalog.ts) reads the asset catalog (`GET /v1/gateway/assets`, no API key), keeps Stocks and ETFs (one entry per symbol across chains) and picks a name and `icon` URL for each. [`/api/tickers`](src/app/api/tickers/route.ts) returns them.
2. [AssetLogo.tsx](src/components/AssetLogo.tsx) loads each image in the browser from that URL.

**News.** True Markets has no news API that we found, so headlines come from the public Yahoo Finance RSS feed.

1. [NewsPanel.tsx](src/components/NewsPanel.tsx) calls [`/api/news?symbol=AAPL`](src/app/api/news/route.ts) when a ticker is selected. Tokenized listings such as `AAPLX` are looked up by the underlying ticker.
2. [yahoo.ts](src/app/api/news/yahoo.ts) fetches `https://feeds.finance.yahoo.com/rss/2.0/headline?s=AAPL` server-side, puts stories naming the ticker or company first and keeps up to 12. Some may be general market stories.
3. Each headline shows the title, summary, article domain and age, and opens in a new tab.

**Ticker tape.** The header scrolls the logo, price and daily change of every selectable asset ([TickerTape.tsx](src/components/TickerTape.tsx)). Click one to open it. It pauses on hover or keyboard focus, and does not scroll by itself when the system asks for reduced motion. Only a window of the list is rendered; prices are fetched just ahead of it from `/api/quotes` and refreshed every minute. Tickers without a price are skipped.

**Asset details.** [`/api/profile?symbol=AAPL`](src/app/api/profile/route.ts) returns a short description and key facts, from the first of these that has them:

1. [etfs.ts](src/app/api/profile/etfs.ts): built-in summaries for SPY, QQQ, VOO, IWM and GLD (issuer, what it tracks, launch year).
2. [wikimedia.ts](src/app/api/profile/wikimedia.ts): the Wikipedia summary, plus CEO, founding year, headquarters, industry and website from Wikidata. Facts are community-maintained and may lag. Tickers other than AAPL, AMZN, ANT, GOOGL, META, MSFT, NVDA, SPCX and TSLA are looked up through the Wikidata query service, which rate-limits heavily.
3. The True Markets listing's own description, which describes the token more than the company. Without any of these the card says no description is available.

| Data | Source | Called by | What the source receives | App cache | If unavailable |
|---|---|---|---|---|---|
| Logo links and names | True Markets asset catalog (`api.truemarkets.co`) | Next.js server | A request for the asset list | 10 minutes | The list does not load |
| Logo images | Hosts named in the catalog, such as `coin-images.coingecko.com` and `api.elbstream.com` | Browser | The image request and the user's IP address (referrer suppressed) | None (browser HTTP cache only) | Letter badge |
| News headlines | Yahoo Finance RSS (`feeds.finance.yahoo.com`) | Next.js server | The ticker, the server's IP address and a generic app name | 5 minutes per ticker | "News is unavailable right now." |
| Company descriptions and facts | Wikipedia (CC BY-SA 4.0) and Wikidata | Next.js server | The ticker or article id, the server's IP address and a generic app name | 24 hours (1 to 5 minutes after a failure) | Facts are omitted, or the listing description is shown |

For production, consider serving logos through your own server and using licensed news and company-data providers. Review Yahoo's terms before any production or commercial use.

### Discover page

**Discover** in the left menu lists every Stock and ETF, like a market directory: search by name, ticker or contract address, filter by Favorites / All / Stocks / ETFs, sort by name, price, daily change or token value (the default), see each ticker's last 7 days, and page through 10, 25 or 50 rows. Selecting a row opens that ticker on **Trade**. Favorites are saved in the browser.

[Discover.tsx](src/components/Discover.tsx) calls [`/api/markets`](src/app/api/markets/route.ts), which joins the asset catalog with one week of daily closes from the Market Data API (`/v1/defi/market/prices/history/batch`, no key) in [markets.ts](src/app/api/truemarkets/markets.ts) and caches the result for one minute.

- **Price** and **Daily Change** are the latest daily close and its change from the previous one. Tickers without a series show a dash and sort last.
- **Token Value** is the priced token listing's circulating supply × price. It is not the company's market capitalisation.
- **ETFs** are identified by listing name, because the catalog has no ETF flag, so a few may be listed as stocks.

### Portfolio page

**Portfolio** in the left menu shows the account's value and 24-hour change, a value chart (1W / 1M / All), an overview of Cash / Stocks / ETFs with unrealized and realized profit and loss, and three tabs: **Balances** (both wallets; quantity, price, daily change, value, allocation, unrealized profit and loss; each row names its wallet; **Hide Dust** hides other tokens under $1; cash, stocks and ETFs are always shown; tokens that are none of these are grouped as **Crypto & other**), **Trading Order History** and **Lending / Borrowing History** ([History page](#history-page)). Selecting a stock or ETF row opens it on **Trade**.

[Portfolio.tsx](src/components/Portfolio.tsx) calls [`/api/portfolio`](src/app/api/portfolio/route.ts), built by [portfolio.ts](src/app/api/truemarkets/portfolio.ts). Balances, valuations and profit and loss of the True Markets gateway wallet come from the Gateway (`GET /v1/gateway/portfolio`), without test network balances. The connected wallet's tokens ([above](#header-and-account-menu)) are added to the holdings, the totals, the Cash / Stocks / ETFs overview and the chart. The 24-hour change and profit and loss cover the gateway wallet only. The chart values today's holdings at past daily closes, so it is not the account's actual history. If the call fails, plain balances are shown at public market prices. This path has been tested only against a stand-in Gateway.

### History page

**History** in the left menu has two tabs, which are also the last two tabs of the Portfolio page:

| Tab | Wallet | Venue | Lists | Source |
| --- | --- | --- | --- | --- |
| **Trading Order History** | True Markets gateway wallet | True Markets | Orders placed from this app: time, side, asset, amount, network, status and **transaction hash** | [`/api/orders`](src/app/api/orders/route.ts) |
| **Lending / Borrowing History** | Connected wallet | Aave V4 (Coinbase bStock market) on Base | Lend, withdraw, borrow, repay, and the move of a bStock out of the True Markets wallet: time, action, asset, amount, **platform**, network and **transaction hash** | [`/api/lending/history`](src/app/api/lending/history/route.ts), table `loans` |

Hashes are linked to the mainnet block explorer. The chat records a lending action after the connected wallet has sent its transactions (`POST /api/lending/history`: the hashes are the wallet's own report and the explorer link is built by the server, and the server sets the **Platform**, `AAVE v4` today; a record saved before the column existed shows `AAVE v4` too). The server records the move out of the True Markets wallet itself (`settleTransfer`).

[Panels.tsx](src/components/Panels.tsx) (`TradingHistory`, `LendingHistory`) loads each tab when shown and every minute. [orders.ts](src/app/api/truemarkets/orders.ts) first asks the Gateway about up to 10 recent orders that have not settled, so pending ones gain their status and hash. The latest 100 orders are listed. Deposits and withdrawals are not. Where hashes come from: [Transaction hashes and order status](#transaction-hashes-and-order-status).

## Agent skill & CLI

Each stage of an order (read → check → quote → sign → settle) is streamed under the user's message. Before any funds move, a quote card shows the action, asset, amount, chain/venue and expiry, with **Sign** and **Cancel**; the result is a table with the order id, asset, amount, status and transaction hash. Quotes are held in the database, encrypted, single use, bound to the user, and expire after 2 minutes. The LLM cannot sign: `confirm` is refused for the agent.

The internal agent reads [SKILL.md](src/app/api/agent/agent-skills/SKILL.md) and the live command list generated from [scripts/cli](src/app/api/agent/agent-skills/scripts/cli/), then replies with JSON: `{"command":"price AAPL"}` to act, `{"ask":"…","options":["…"]}` to ask the user and wait, or `{"reply":"…"}` to finish. Commands run in-process; guardrails live inside the commands, so the LLM, the terminal and HTTP callers are all bound by them.

| Limit per chat request | Value | Code |
| --- | --- | --- |
| LLM turns | Up to 6 | [index.ts](src/app/api/agent/index.ts) (`MAX_TURNS`) |
| Output tokens per turn | Up to 4,096. A reasoning model's reasoning counts against it | [llm.ts](src/app/api/agent/llm.ts) (`MAX_TOKENS`) |
| Trades, dry runs aside | 1 | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) (`tradesLeft`) |
| Time on one LLM call | The app sets no limit, so a stalled NEAR AI request leaves the step waiting | [llm.ts](src/app/api/agent/llm.ts) (`nearChat`) |
| Empty answer from the LLM | The step shows why (token budget used up, or an empty answer) and the chat asks to try again | [llm.ts](src/app/api/agent/llm.ts), [index.ts](src/app/api/agent/index.ts) |

Terminal use and commands: [CLI README](src/app/api/agent/agent-skills/scripts/cli/README.md). Skill files: [skill README](src/app/api/agent/agent-skills/README.md). Without `NEAR_AI_API_KEY` a local parser maps prompts to the same commands. Chain questions work the same way in both modes.

### Unclear requests

The Agent asks instead of guessing. An `options` event makes the chat show one button per answer; a click sends that answer as the user's next message, so it passes every usual check.

| Who asks | When | Options | Code |
| --- | --- | --- | --- |
| Server, before the LLM | Funds moving between the True Markets wallet, the connected wallet and Aave V4 with an end, the asset or the amount unclear | One button per balance that fits, up to 8. A clear order is not asked: it runs as the exact `lend` command | [clarify.ts](src/app/api/agent/clarify.ts) (`readRoute`, `planRoute`) |
| `trade` | No chain named | The chains that list the ticker (a `chains` event) | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| `trade` | The ticker is listed only under issuers' symbols | The same order with each listing, up to 8 | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| LLM | Anything else it cannot understand | Written by the model: up to 6, each up to 200 characters, shown in full on the button | [SKILL.md](src/app/api/agent/agent-skills/SKILL.md), [llm.ts](src/app/api/agent/llm.ts) (`parseOptions`) |
| Local parser (no `NEAR_AI_API_KEY`) | It understands nothing in the prompt | A fixed list: balances, orders, loan position, policy, withdraw | [index.ts](src/app/api/agent/index.ts) (`STARTERS`) |

| Detail | Behaviour |
| --- | --- |
| Memory | An open question from the server or the LLM is held as a `question` item (encrypted, one per user, 5 minutes), so a typed answer such as "from Aave" is read with the original request. The local parser reads only full orders |
| While a question is open | A clear order still runs at once. An unclear one is left to the LLM, so the model that asked reads the answer. A chain name also goes to the model unless an order is waiting for a chain |
| Routes | `readRoute` reads the verb and both ends (`from` / `to`: True Markets wallet, connected wallet, Aave V4). The verb settles an end only where one choice is left (see the [root README](../README.md#where-funds-come-from-and-where-they-go)). `planRoute` then returns `run` (the exact `lend transfer\|deposit\|withdraw`, the LLM is not called), `ask` or `explain` |
| Contradictions | `clashing()` catches a verb that does not fit an end ("withdraw … to Aave", "deposit … from my True Markets wallet", "lend … from Aave", the same place twice) and asks with the moves that exist. Nothing is implied for them |
| ETH | `ETH_MARKET` in [service.ts](src/app/api/lending/service.ts) is ETH shaped like a market, so `lend transfer ETH` reuses the Gateway transfer (the policy treats it as crypto). It is never lent: `lend deposit\|withdraw\|borrow\|repay` refuse it, and `planRoute` explains. Only ETH settles the other end by itself, because it is held in the two wallets only |
| `lend send` | Connected wallet → True Markets wallet, ETH and USDC only (the Gateway deposits stablecoins and native coins). `quoteSend` reads the connected wallet's balance on Base. After Sign, `settleSend` returns one transaction for the connected wallet: a plain ETH transfer, or an ERC-20 `transfer`, to the EVM address in the database, never one from the request. `all` ETH keeps `ETH_RESERVE` (0.0003 ETH) for the network fee |
| Other tokens, other chains | Explained, with a pointer to the wallet menu. `lend` refuses them too, naming it |
| Left to the LLM | A sentence with words the route reader does not know, such as another destination or "How do I withdraw?" |
| Nothing to offer | The Agent says it found nothing it can move, and points to the wallet menu for other assets |
| Balances unreadable | If the Aave markets cannot be loaded, the request goes on to the LLM. If only the Aave position fails, the question says so |
| Funds | Asking is read-only. A clicked option still ends in a quote that needs **Sign** |

## Code map (`app/src`)

| Path | Role |
| --- | --- |
| `app/session.ts`, `app/api/auth/` | Signed session and sign-in cookies; `challenges.ts` (trusted origin, EIP-4361 message), `nonce`, `verify` |
| `app/page.tsx`, `components/*` | UI: Sidebar, PriceChart, AssetPicker, AssetInfo, AssetLogo, AssetLabels, NewsPanel, TickerTape, Chat, ResultTable, Transaction (status and hash links), Discover, Lending, Portfolio, Panels (History), Policy, ConnectButton, `use*` data hooks, `wallet/` (EIP-6963 discovery, sign-in, total balance, account menu, deposit and withdraw dialogs, Base wallet link) |
| `app/api/*/route.ts` | HTTP routes: `account`, `registry`, `auth/*`, `balances`, `funds/*`, `agent` (NDJSON stream), `agent/confirm`, `agent/agent-skills`, `lending`, `lending/confirm`, `policy`, `orders`, `portfolio`, `prices`, `tickers`, `quotes`, `trending`, `markets`, `news`, `profile` |
| `app/api/agent/` (beside its route) | Agent: `index.ts` (LLM ⇄ CLI loop), `llm.ts` (NEAR AI, skill loading, output validation), `clarify.ts` (where funds come from and go to: questions and exact commands), `pending.ts` (held quotes, chain questions, approval questions), `types.ts` |
| `app/api/agent/agent-skills/` | [Agent Skill](https://agentskills.io): `SKILL.md`, `references/`, `route.ts` (`/api/agent/agent-skills`), `scripts/cli/` (`commands.ts`, `parse.ts`, `tmcli.mjs`) |
| `app/api/lending/` | Lending on Aave V4: `aave.ts` (client), `service.ts` (`tmcli lend`, Sign step, page data), `route.ts` (`/api/lending`), `confirm/route.ts` |
| `app/api/policy/` | `policy.ts` (rules and validation), `source.ts` (policy in force, page view), `onchain.ts` (registry reads and `setPolicy` calls), `usage.ts` (24-hour usage), `route.ts` (`/api/policy`) |
| `app/api/registry/` | `registry.ts` (Base client, registry reads, link approvals, the link check for orders), `route.ts` (`/api/registry`) |
| `app/api/truemarkets/` (library, no route) | `config.ts` (production URL, required credentials), `client.ts`, `signing.ts` (API key loading, ES256 token, P-256 payload stamps), `orders.ts` (order status and history refresh), `funds.ts` (deposits, withdrawals), `balances.ts` (valued token balances), `chains.ts` (wallet chain settings; chain names and IDs in prompts), `explorer.ts` (mainnet explorer links), `catalog.ts` (Stock/ETF names and logos), `market.ts` (prices), `markets.ts` (Discover and trending), `portfolio.ts` (Portfolio page data), `store.ts` (accounts, orders, pending items, locks), `db.ts` (database connection), `secrets.ts` (encryption) |
| `app/api/news/`, `app/api/profile/` | `yahoo.ts` (headlines); `etfs.ts` (built-in ETF summaries), `wikimedia.ts` (company details) |
| `../db/` (outside `src`) | `schema.sql`, `setup.mjs`, `migrate.mjs` |

## Security notes

- LLM output is untrusted: only a plain, length-capped CLI line is accepted (shell metacharacters rejected, unknown commands refused), orders above `MAX_ORDER_USD` are refused inside the `trade` command, at most one trade runs per request, and in the chat the chain comes from the user's words, never from the LLM. Command output is fed back to the model labelled as data.
- The trading policy is enforced by this app, not by True Markets or by the contract: it does not limit other uses of the signer key or API key.
- A policy on Base can be changed only by a transaction from the connected wallet. A session cookie, the CLI or the LLM cannot change it. A policy kept on the server (no registry) can be changed by whoever holds the cookie.
- The server trusts `BASE_RPC_URL`: a dishonest endpoint could return a looser policy or a false wallet link. Use one you trust.
- The [wallet link requirement](#where-the-link-is-checked) is enforced by this app, not by True Markets or the contract.
- A policy on Base, ticker lists and limits included, is public and permanent.
- Sessions are proven by a wallet signature only. `tmcli` and `POST /api/agent/agent-skills` use the same session cookie as the UI (`TMCLI_COOKIE="tm_session=…"`; the CLI stores nothing). Whoever holds it can trade and withdraw (to that wallet) with real funds.
- The registry attestor key (`WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY`) must be a dedicated key with no funds. It only signs link approvals, but whoever holds it can approve false links ([details](../contracts/README.md#security-and-privacy)). The server sends no transactions.
- Signer private keys are stored server-side only, encrypted in the database with `STORE_ENCRYPTION_KEY`. **Use a KMS/HSM in production.** They can sign withdrawals: keep the key and the database password secret, and back up the key and the database. See [what the protections cover](#what-the-protections-cover).
- `SESSION_SECRET` signs the sign-in and session cookies. Anyone who has it can forge a session for any wallet, so keep it secret and replace it if it leaks.
- Loans follow the same rule: the Agent only quotes (`lend`), the **Sign** button alone reaches `/api/lending/confirm`, and the connected wallet confirms each Aave transaction. The server accepts Aave transactions only for chain 8453, with no ETH, to the Aave spoke, its gateway and the bStock or USDC contracts, and refuses a withdrawal under the health-factor floor. A borrow under the floor needs the user's own "yes" in the chat, which the server matches without the LLM; under 1.05 it is refused.
- Orders need an explicit **Sign** click on the quote (human-in-the-loop). Pending quotes are single use and expire after 2 minutes ([Agent skill & CLI](#agent-skill--cli)).

## Test status

| Date | Checked against | Covered |
| --- | --- | --- |
| 2026-11-26 | A local stand-in Gateway serving the real public asset catalog | Sign-in, account creation, refusal of test networks, a completed, a failed and a slow order, the History refresh, the portfolio, a withdrawal |
| 2026-11-27 | The live API | `POST /v1/gateway/quotes` answers `401` without `TM-On-Behalf-Of` and `200` with it |
| 2026-11-27 | A stand-in Gateway enforcing the published request rules; the contract on a local chain with Base's chain ID | Sizing and venue, each policy rule, 24-hour usage and paging, saving and reading on Base through a test wallet in a browser, refusal when Base is unreadable |
| 2026-12-08 | The live Aave V4 API (read-only, a wallet with no position) | Base is listed; reserves, collateral factors and the plan for a deposit (approve, then supply) and an insufficient balance; the `preview` health-factor shape; chain detection in lending prompts. The production build compiled, and the two lending routes answer `401` without a session. The Lending page and the chat flow were not exercised in a browser |
| 2026-12-10 | A script with stand-in wallet, Gateway, Aave and database modules, running the real agent (local parser) and lending code | The three flows; each approval question for a short balance, a high fee, an ambiguous withdraw and a risky or unchecked borrow; yes, no and a stale yes; refusal under 1.05 and when Aave says unsafe. Type check passed. Not run in a browser, with NEAR AI or with live funds |
| 2026-12-12 | A script with stand-in Aave and balance modules, running the real route reader and planner | "Withdraw all ETH balance to connected wallet on Base" and the "True Market wallet" spelling run `lend transfer ETH all`; "Deposit … ETH to my True Markets wallet" runs `lend send ETH …`; "Lend ETH" and "Withdraw ETH from Aave" are explained; a range of withdraw, deposit, move and lend phrasings; each offered option reads back as a command that runs. Type check passed. `quoteSend` / `settleSend` and the new Chat wiring were **not** run: not in a browser, with a funded wallet, or with live True Markets credentials |
| 2026-11-28 | An in-memory PostgreSQL (PGlite) and a stand-in Gateway | Setup, migration, encryption, single use, locks, account creation, signing, withdrawal |

| Not yet verified | Detail |
| --- | --- |
| Live orders and transfers | None has been run with live True Markets credentials in these checks |
| Live loans | No transfer-to-lend, deposit, borrow, repay or withdraw has been sent with a funded wallet. Repay and withdraw plans, the shape of a real position, and "repay all" were not exercised against a live position |
| Hosting | No run against a Supabase project, with several server processes, or on a live Vercel deployment. The production build was checked locally |
| Contract | See [what has been tested](../contracts/README.md#what-has-been-tested) |

## Reference

| Topic | Resources |
| --- | --- |
| True Markets Gateway | [Gateway API](https://docs.truemarkets.co/gateway) · [Quickstart](https://docs.truemarkets.co/gateway/quickstart) · [OpenAPI spec](https://docs.truemarkets.co/openapi/gateway.yaml) · [Trading REST](https://docs.truemarkets.co/api/gateway/trading-rest) |
| Other True Markets APIs | [Auth](https://docs.truemarkets.co/api/auth/auth-service-api) · [Account](https://docs.truemarkets.co/api/account/true-markets-account-api) · [Market Data](https://docs.truemarkets.co/api/market-data/market-data-service-api) · [Trading API](https://docs.truemarkets.co/trading-api/) (not used by this app) |
| NEAR AI Cloud | [Documentation](https://docs.near.ai) · [OpenAI compatibility](https://docs.near.ai/cloud/guides/openai-compatibility) · [Models](https://docs.near.ai/cloud/models) · [Private inference](https://docs.near.ai/cloud/private-inference) · [Verification](https://docs.near.ai/cloud/verification) |
| Agent skill | [Agent Skills specification](https://agentskills.io/specification) |
| Framework and libraries | [Next.js](https://nextjs.org/docs) · [React](https://react.dev) · [viem](https://viem.sh) · [Lightweight Charts 4.2](https://tradingview.github.io/lightweight-charts/docs/4.2) · [Postgres.js](https://github.com/porsager/postgres) · [scure-base](https://github.com/paulmillr/scure-base) |
| Storage and hosting | [Connecting to Supabase Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres) · [Vercel system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables) |
| Wallet standards | [EIP-4361](https://eips.ethereum.org/EIPS/eip-4361) (Sign-In with Ethereum) · [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963) (wallet discovery) · [EIP-712](https://eips.ethereum.org/EIPS/eip-712) (link approvals) · [ERC-1271](https://eips.ethereum.org/EIPS/eip-1271) (smart contract wallets, not supported) |
| Company data | [Wikimedia REST API](https://www.mediawiki.org/wiki/Wikimedia_REST_API) · [Wikibase API](https://www.mediawiki.org/wiki/Wikibase/API) · [Wikidata Query Service](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
