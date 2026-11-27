# Agentic Trading App

Chat-driven trading of stocks and ETFs through the [True Markets Gateway API](https://docs.truemarkets.co/gateway), with an internal agent that understands orders using confidential inference on [NEAR AI Cloud](https://docs.near.ai).

> **Mainnet only, real transactions.** Every signed order, deposit and withdrawal moves real funds. There is no simulation mode and no testnet or devnet support.

## Architecture

<p align="center">
  <img src="../docs/architecture.svg" alt="Architecture diagram" width="900">
</p>

Same architecture as a rendered diagram (Mermaid, shown natively on GitHub):

```mermaid
flowchart LR
  subgraph B["Browser - Next.js UI"]
    UI["Menu / Price chart / Chat + result table / Policy page / Connect Wallet"]
  end
  subgraph S["Next.js server"]
    R["Route handlers<br/>/api/auth, /account, /registry, /balances, /funds, /agent (NDJSON), /agent/confirm, /agent/agent-skills, /policy, /orders, /portfolio, /prices, /tickers, /quotes, /news, /profile, /markets"]
    A["Internal agent<br/>LLM loop: read SKILL.md, emit command, read result, reply"]
    K["Agent Skill + tmcli<br/>SKILL.md, references/, scripts/cli<br/>trade --chain (chat asks if none is named), balances, account, policy, assets, price, orders, order"]
    P["Trading policy<br/>api/policy<br/>pause, sides, asset types, tickers,<br/>chains, USD and order limits"]
    T["True Markets client<br/>config.ts, signing.ts, client.ts, orders.ts, chains.ts, explorer.ts"]
    U[("User store<br/>.data/users.json<br/>accounts, policies, orders, tx hashes")]
  end
  N["NEAR AI Cloud<br/>TEE-backed LLM"]
  G["True Markets Gateway API<br/>api.truemarkets.co, mainnet only<br/>orders, execution, tx_hash"]
  E["Mainnet block explorers<br/>Basescan, Solscan, Blockscout, ..."]
  M["True Markets Market Data API<br/>candles for the price chart (1h to 1 year)"]
  UI -- HTTP --> R --> A
  A -- intent --> N
  A -- command --> K --> T -- HTTPS --> G
  CLI["tmcli (terminal / external agents)"] -- POST --> R
  R -- /agent/agent-skills --> K
  R -- "/policy: read, save" --> P
  K -- "check at quote and Sign" --> P
  P --- U
  P -- "price of a share order" --> M
  R --- U
  R -- /prices --> M
  R -- /tickers --> T
  R -- /quotes --> M
  R -- /news --> Y["Yahoo Finance RSS<br/>headlines per ticker"]
  R -- /profile --> W["Wikipedia + Wikidata<br/>company summaries and facts"]
  A -. "live steps, which chain?" .-> UI
  UI -- "transaction hash link" --> E
  R -- "/registry: read, sign approval" --> C["TrueMarketsWalletRegistry<br/>Base mainnet (contracts/)"]
  UI -- "link() sent by the connected wallet" --> C
```

| Layer | Role |
| --- | --- |
| Browser (Next.js UI) | Menu, price chart, chat with live steps and result table, Policy page, Connect Wallet |
| Next.js server | Route handlers (`/api/auth`, `/api/account`, `/api/registry`, `/api/balances`, `/api/funds`, `/api/agent` NDJSON stream, `/api/agent/confirm`, `/api/agent/agent-skills`, `/api/policy`, `/api/orders`, `/api/portfolio`, `/api/prices`, `/api/tickers`, `/api/quotes`, `/api/news`, `/api/profile`, `/api/markets`) and a server-side user store |
| Internal agent | NEAR AI reads `SKILL.md` and drives the platform by emitting `tmcli` commands, reading each result (up to 6 turns) before replying |
| Agent Skill + `tmcli` | [Agent Skill](https://agentskills.io) (`SKILL.md`, `references/`) and CLI (`scripts/cli`): `trade` (read → check → quote; stops for the user), `confirm` (human-only: sign → settle → tx hash), `balances`, `account`, `policy`, `assets`, `price`, `orders`, `order`. Also exposed at `POST /api/agent/agent-skills` and as the standalone `tmcli.mjs` |
| Trading policy | Per-user rules for orders, stored with the user and enforced at quote and at Sign. See [Trading policy](#trading-policy) |
| True Markets client | ES256 org token, P-256 payload stamps, Gateway calls, order status and transaction hashes, mainnet explorer links |
| NEAR AI Cloud | Confidential (TEE) OpenAI-compatible inference that turns a prompt into a JSON intent |
| True Markets Gateway | Accounts and wallets, assets, orders, execution, balances, transactions |
| True Markets Market Data API | Public candles (`/v1/defi/market/prices/candles`) behind the stock and ETF price chart (1h, 24h, Week, Month, Year); no API key |
| Wallet registry (Base mainnet) | [Solidity contract](../contracts/README.md) linking a connected wallet to its True Markets wallets. See [Wallet link on Base](#wallet-link-on-base) |

## How True Markets is used

True Markets provides everything on the trading side of the app: user accounts and wallets, the asset catalog, quotes, order execution, balances, portfolio and price history. All calls that need credentials go through [client.ts](src/app/api/truemarkets/client.ts) on the server. The base URL is `TM_BASE_URL` (default `https://api.truemarkets.co`, production); [config.ts](src/app/api/truemarkets/config.ts) refuses the UAT sandbox.

### Authentication and signing

| Credential | Held by | How it is used |
| --- | --- | --- |
| Organization API key (`TM_API_KEY_ID`, `TM_API_PRIVATE_KEY`; [format](#api-key-setup)) | Server environment | Signs `{key_id}.{timestamp}` with ES256 to obtain an org token. The token is cached for 55 minutes and sent as `Authorization: Bearer` |
| `TM-On-Behalf-Of` header | Set per request | Carries the Gateway user id, so orders, balances and portfolio apply to that chat user's wallets |
| User signer key (P-256, one per user) | Server user store (`.data/users.json`) | The public key is registered when the account is created. After the user clicks **Sign**, the private key stamps each payload returned with the quote ([signing.ts](src/app/api/truemarkets/signing.ts)) |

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
| Gateway | `GET /v1/gateway/assets` (no key) | Depositable stablecoins and native coins per EVM chain | [funds.ts](src/app/api/truemarkets/funds.ts) |
| Gateway | `POST /v1/gateway/transfers` | Withdrawal review: create an unsigned send to the signed-in wallet | [funds.ts](src/app/api/truemarkets/funds.ts) |
| Gateway | `POST /v1/gateway/transfers/{id}/execute`, `GET /v1/gateway/transfers/{id}` | Submit the signatures, then poll while `pending` | [funds.ts](src/app/api/truemarkets/funds.ts) |
| Gateway | `GET /v1/gateway/assets` (no key) | Tradable listings per chain for `trade` and `assets`; test network listings are dropped | [client.ts](src/app/api/truemarkets/client.ts) |
| Gateway | `GET /v1/gateway/assets` (no key) | Stock/ETF names, logos, listing descriptions and circulating token supply | [catalog.ts](src/app/api/truemarkets/catalog.ts), [markets.ts](src/app/api/truemarkets/markets.ts) |
| Gateway | `POST /v1/gateway/orders` | Create a market order and receive its quote and the payloads to sign. Nothing executes yet | [client.ts](src/app/api/truemarkets/client.ts) |
| Gateway | `POST /v1/gateway/orders/{id}/execute` | Submit the signatures (`auth_type: "api_key"`). The answer carries only a status | [client.ts](src/app/api/truemarkets/client.ts) |
| Gateway | `GET /v1/gateway/orders/{id}` | Status, `tx_hash` and `explorer_url`: polled after signing, refreshed by the History page, and behind the `order` command | [orders.ts](src/app/api/truemarkets/orders.ts), [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| Gateway | `GET /v1/gateway/organizations/{org}/transactions?type=order&id=` | Fallback lookup when the order carries no tx hash yet | [client.ts](src/app/api/truemarkets/client.ts) |
| Gateway | `GET /v1/gateway/balances` | `balances` command; wallet menu; withdrawals; fallback for the Portfolio page | [client.ts](src/app/api/truemarkets/client.ts) |
| Gateway | `GET /v1/gateway/portfolio` | Valued balances and profit and loss on the Portfolio page; prices in the account menu | [portfolio.ts](src/app/api/truemarkets/portfolio.ts) |
| Market Data | `GET /v1/defi/market/prices/candles` (no key) | Price chart, `price` command and portfolio value chart | [market.ts](src/app/api/truemarkets/market.ts) |
| Market Data | `GET /v1/defi/market/prices/history/batch` (no key) | Latest price and daily change for the ticker tape, asset picker, chart header and portfolio fallback; Discover page prices and weekly trend; USD estimate of share orders for the [trading policy](#trading-policy) | [market.ts](src/app/api/truemarkets/market.ts) |

Calls that need credentials fail with a message naming the empty settings. Public calls work without them.

### One order, call by call

| Step | Triggered by | True Markets calls |
| --- | --- | --- |
| 1 Read | The user's prompt | None (NEAR AI turns it into a `trade` command) |
| 2 Check | `trade` | The [trading policy](#trading-policy) first (an order in shares reads `/v1/defi/market/prices/history/batch` for its value), then `GET /v1/gateway/assets` to find the listing on the chosen chain. In the chat, with no chain chosen, it asks and stops here; the answer runs step 2 again |
| 3 Quote | `trade` | `POST /v1/gateway/orders`; the app holds the payloads for 2 minutes |
| 4 Sign | The user clicks **Sign** | None (the policy is checked again, then payloads are stamped on the server). **Cancel** discards the quote without calling execute |
| 5 Settle | After signing | `POST .../execute`, then `GET /v1/gateway/orders/{id}` every 2 seconds (up to 20 times), plus the organization transactions list if no tx hash was found |

### Transaction hashes and order status

- **Real hashes only.** The app shows the Gateway's `tx_hash` and nothing else. The link is its `explorer_url`, or else the chain's mainnet explorer ([explorer.ts](src/app/api/truemarkets/explorer.ts)).
- **Recorded at submission.** The order is saved to the history as soon as it is executed, before settlement, so a later failure to read it cannot lose it.
- **Unclear outcomes.** If the execute call fails and the Gateway cannot confirm what happened, the order is kept and the chat says to check **History** before ordering again.
- **Still settling.** An order that is not final after about 40 seconds is reported as pending. The History page refreshes it for up to 7 days ([orders.ts](src/app/api/truemarkets/orders.ts)).
- **CeFi.** Exchange orders have no on-chain transaction.

## Features

| Area | What it does |
| --- | --- |
| Layout | Left menu bar (Trade / Discover / Portfolio / History / Policy) · price chart on the left · chat on the right · **Connect Wallet** top right |
| Account | The user signs in with a browser wallet (EIP-6963 + EIP-4361), then creates a Gateway account linked to it. The Gateway provisions a Solana + EVM wallet. A per-user P-256 signer key is generated server-side. The link can then be [recorded on Base](#wallet-link-on-base) |
| Total balance | Left of **Deposit funds** (top right): the USD value of the True Markets wallets, refreshed every minute and after a deposit or withdrawal. Exchange venues and tokens without a price are excluded; hidden on narrow screens ([TotalBalance.tsx](src/components/wallet/TotalBalance.tsx)) |
| Funds | **Deposit funds** and **Withdraw** move assets between the browser wallet and the True Markets EVM wallet |
| Account menu | Clicking the connected wallet (top right) shows each True Markets wallet's USD value and tokens, with deposit, withdraw, copy, navigation and sign-out actions ([AccountMenu.tsx](src/components/wallet/AccountMenu.tsx), [WalletCards.tsx](src/components/wallet/WalletCards.tsx)) |
| Trading | Prompts such as `Buy $50 of SPY` or `Sell 2 shares of TSLA` are sent to the internal agent (`src/app/api/agent`), which runs the `trade` CLI command up to a **quote**; the user then clicks **Sign** or **Cancel** in the chat before anything executes. Name a chain or chain ID in the prompt (`Buy $20 of SPY on Robinhood`, `… on chain ID 4663`) and the order is placed on that chain's listing. Without one, the Agent asks. See [Chain selection](#chain-selection) |
| Agent skill + CLI | The agent learns the platform from `agent-skills/SKILL.md` and acts through `tmcli` (`trade`, `balances`, `account`, `policy`, `assets`, `price`, `orders`, `order`). Read-only questions like “How is TSLA doing?” or “What is my balance?” work too |
| Confidential LLM | The agent calls NEAR AI Cloud (OpenAI-compatible, TEE-backed) to turn the prompt into a validated JSON intent |
| Chain question | When no chain is chosen, the chat shows a button (name and chain ID) for each chain that lists the ticker. Only the latest question is clickable |
| Live status | Each stage (read → check → quote → sign → settle: execute, on-chain settlement, tx hash) is streamed under the user's message |
| Quote | Before any funds move, the chat shows a quote card (action, asset, amount, chain/venue, expiry) with **Sign** and **Cancel** buttons. Quotes are held server-side, single-use, bound to the user and expire after 2 minutes. The LLM cannot sign: `confirm` is refused for the agent |
| Trading policy | Each user sets pause, sides, asset types, tickers, chains and limits for the Agent's orders. See [Trading policy](#trading-policy) |
| Result | A table with order id, asset, amount, status and the **transaction hash**, linked to its block explorer |
| History | Orders with network, status and transaction hash link. See [History page](#history-page) |

## Chain selection

The chat never picks a chain for the user.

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
- **Mainnet only.** A test network (`Base Sepolia`, `devnet`, `base testnet`) is refused and the Agent asks again. It is never read as the mainnet of the same name.
- **Exact symbols.** A share listed only under issuer symbols (`AAPL`: `AAPLC`, `AAPLX`, `AAPLON`) is not substituted: the Agent names the symbols and the user sends a new order.
- **Cautious matching.** In an order, a one-word name needs a marker (`on Base`, `Base network`, `chain: base`, `, base`), so `Buy $50 of Robinhood` is not read as the Robinhood chain. When unsure, the Agent asks.
- **One listing.** The Agent still asks, even if only one chain lists the ticker.
- **Held order.** One per user, kept in server memory ([pending.ts](src/app/api/agent/pending.ts)), so a restart drops it. The order limits, ticker and policy are checked before the question.
- **Chat only.** The terminal CLI and `POST /api/agent/agent-skills` do not ask: without `--chain` they use the first on-chain listing the policy allows.

## Trading policy

**Policy** in the left menu is where a user sets the rules for orders on their account. It needs a signed-in True Markets account. Each user has one policy, stored with the user in `.data/users.json`.

```mermaid
flowchart TD
  U["Policy page"] -- "PUT /api/policy" --> S[("User store<br/>policy, orders")]
  O["Order from chat, tmcli or HTTP"] --> A{"Check: on, side,<br/>per-order and 24-hour limits"}
  A -- pass --> B{"Listing: ticker, asset type,<br/>chain"}
  B -- pass --> Q["Quote: Sign / Cancel"]
  A -- refuse --> X["Blocked by your trading policy<br/>nothing is executed"]
  B -- refuse --> X
  Q -- Sign --> C{"All checks again, with the<br/>latest policy and history"}
  C -- pass --> E["Sign, execute, settle,<br/>record the order and its USD value"]
  C -- refuse --> X
  S -.-> A
  S -.-> B
  S -.-> C
```

### Settings

| Setting | Field | Accepted values | Default | Checked against |
| --- | --- | --- | --- | --- |
| Agent trading | `enabled` | On / paused | On | Every order and signature |
| Max per order (USD) | `maxOrderUsd` | $0.01 up to `MAX_ORDER_USD`, 2 decimals, or empty | Empty | The order's USD value, buys and sells |
| Max per 24 hours (USD) | `dailyUsd` | $0.01 to $1,000,000,000, 2 decimals, or empty | Empty | Used amount + this order |
| Max orders per 24 hours | `dailyOrders` | 1 to 100, or empty | Empty | Orders already counted |
| Sides | `sides` | `buy`, `sell` (at least one) | Both | The order's side |
| Asset types | `assetKinds` | `stock`, `etf`, `other` (at least one) | All | The catalog listing; ETFs are recognised as on the [Discover page](#discover-page) |
| Allowed tickers | `allowedSymbols` | Up to 100 | Empty (any) | The listing symbol or its underlying (`AAPL` covers `AAPLC`) |
| Blocked tickers | `blockedSymbols` | Up to 100 | Empty | Same; wins over the allowed list |
| Chains | `chains` | `null` (any), or at least one of the [supported chains](#supported-chains--block-explorers) and `exchange` | Any | The listing's chain. With a selection, chains outside this list are refused |

### Enforcement

| Aspect | Behaviour | Code |
| --- | --- | --- |
| Where | On the server, inside `trade` and Sign, so the LLM, terminal and HTTP callers are all bound | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts), [policy.ts](src/app/api/policy/policy.ts) |
| Saving | `GET` / `PUT /api/policy`, session cookie, cross-origin requests refused. The whole policy is validated, so a partial request cannot drop a rule | [route.ts](src/app/api/policy/route.ts) |
| Agent access | Read-only: the `policy` command. No command writes a policy | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| Refusal | The chat shows the reason. No further trade runs in the same request, so the LLM cannot retry with other terms | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| Changed after a quote | **Sign** applies the new policy. A refused quote is discarded and nothing is executed | [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) (`settleQuote`) |
| Quotes signed together | One signature at a time per user, from the check until the order is recorded, so they cannot jointly pass a 24-hour limit | [store.ts](src/app/api/truemarkets/store.ts) (`withLock`) |

### How limits are counted

| Case | Behaviour |
| --- | --- |
| Window | The last 24 hours, rolling |
| Counted | Signed orders placed from this app, buys and sells, except `failed` and `canceled`. An order with an unknown outcome counts. Unsigned quotes do not |
| Not counted | Deposits, withdrawals and anything done outside this app |
| Order in dollars | Its amount |
| Order in shares | Shares × latest daily close from the Market Data API, taken when quoted. An estimate: the fill can differ |
| No market price | A share order is refused while a dollar limit is set |
| Share order without a stored value (placed before this feature, or with no price) | Blocks orders under a 24-hour USD limit until it is 24 hours old |
| More than 100 orders in 24 hours | Orders under a 24-hour limit are refused, because only 100 are stored |

Checked on 2026-11-27 against a local stand-in Gateway: saving and validation, each rule at quote and at Sign, the chain question, two quotes signed together, and a refused order retried by a stand-in LLM. **Not run with live True Markets credentials.**

## Wallet sign-in, deposits and withdrawals

### Sign-in

| Step | What happens | Code |
| --- | --- | --- |
| Discover | Wallets announce themselves through [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963); the user picks one | [eip6963.ts](src/components/wallet/eip6963.ts), [ConnectModal.tsx](src/components/wallet/ConnectModal.tsx) |
| Challenge | `POST /api/auth/nonce` returns a single-use [EIP-4361](https://eips.ethereum.org/EIPS/eip-4361) message bound to the app's origin, valid for 5 minutes | [challenges.ts](src/app/api/auth/challenges.ts) |
| Sign | The wallet signs it (`personal_sign`); `POST /api/auth/verify` checks the signature and sets an HMAC-signed, HttpOnly session cookie (7 days) | [session.ts](src/app/session.ts) |
| Create | `POST /api/account` creates the True Markets wallet. The Gateway has no field for an external address, so it is stored in `external_ref_id` (`evm_<address>`) and in the user store | [client.ts](src/app/api/truemarkets/client.ts) |

Switching accounts in the wallet, or revoking access, signs the user out. Simulated accounts saved by earlier versions stay in `.data/users.json` and are never read.

### Wallet link on Base

Creating a True Markets wallet also asks the connected wallet to record the link on Base mainnet, in [TrueMarketsWalletRegistry](../contracts/README.md).

| Step | What happens | Code |
| --- | --- | --- |
| Notice | Before **Create True Markets wallet**, the dialog says a Base transaction follows and that it is public | [ConnectModal.tsx](src/components/wallet/ConnectModal.tsx) |
| Approve | `POST /api/registry` takes the wallets from the server's user store (never from the request), reads the registry, signs a 10-minute EIP-712 approval and dry-runs `link()` | [registry.ts](src/app/api/registry/registry.ts), [route.ts](src/app/api/registry/route.ts) |
| Send | The browser switches the wallet to Base and asks it to send `link()`; the wallet pays the fee | [useRegistryLink.ts](src/components/wallet/useRegistryLink.ts), [evm.ts](src/components/wallet/evm.ts) |
| Show | The success dialog and the account menu show **Linked** or **Not linked** (`GET /api/registry`), with a **Link on Base** button to retry | [RegistryLink.tsx](src/components/wallet/RegistryLink.tsx) |

| Situation | Behaviour |
| --- | --- |
| `WALLET_REGISTRY_ADDRESS` or `WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY` empty | Off: nothing is shown or sent |
| No contract at `WALLET_REGISTRY_ADDRESS` on Base | Off, with a warning in the server log |
| User rejects, or has no ETH on Base | The account still works; link later from the account menu |
| Account created before the registry was configured | Shows **Not linked** with the button; no automatic prompt |
| Base records other wallets for the address | Shows **Different record**; call `unlink()` from that wallet, then link again |

The app does not depend on the record: trading, deposits and withdrawals work without it.

### One True Markets wallet per connected wallet

Each connected wallet address gets its own True Markets account, with one Solana and one EVM wallet. Connecting and signing in does not create it: the user clicks **Create True Markets wallet**.

| Aspect | Behaviour | Code |
| --- | --- | --- |
| Ownership | The server verifies the wallet's signature before it starts a session for that address | [verify/route.ts](src/app/api/auth/verify/route.ts) |
| Creation | The first request creates the account; later requests return the same one | [client.ts](src/app/api/truemarkets/client.ts) (`openWalletUser`) |
| Duplicates | A per-address lock stops simultaneous requests from creating more than one account (single server process) | [store.ts](src/app/api/truemarkets/store.ts) (`withLock`) |
| Storage key | `wallet:<address>:live` in `.data/users.json`. Address capitalization and chain id do not matter | [store.ts](src/app/api/truemarkets/store.ts) (`walletKey`) |
| Wallet switch | When the app detects another account in the browser wallet, it signs out, so the new address has to sign in itself | [WalletContext.tsx](src/components/wallet/WalletContext.tsx) |

Checked on 2026-11-26 against a local stand-in Gateway (serving the real public asset catalog): sign-in, account creation, refusal of test networks, a completed, a failed and a slow order, the History refresh, the portfolio and a withdrawal. **No order or transfer has been run with live True Markets credentials.**

### Deposit and withdraw

- **Deposit** is an on-chain transfer the browser wallet sends to the True Markets EVM wallet. The app offers the catalog's stablecoins and native coins on Base, Arbitrum and Robinhood (and Ethereum, Optimism or Polygon if the catalog lists them), switches or adds the chain, checks the balance and waits for the receipt. The wallet pays the network fee. True Markets can take a few minutes to show the balance.
- **Withdraw** creates a Gateway transfer, shows it for review, then signs and executes it on **Confirm withdrawal**. The destination is always the signed-in wallet; the server rejects a transfer that does not match the request before signing. The agent has no command for deposits or withdrawals.

### Limits

- Externally owned accounts only: smart contract wallets (ERC-1271) cannot sign in.
- EVM only: balances on Solana cannot be withdrawn to the connected wallet, and Solana deposits are not offered.
- Mainnet only: test networks are not offered anywhere.
- `MAX_ORDER_USD` limits orders given in dollars. It does not limit orders given in shares; a user's [per-order limit](#trading-policy) does, at an estimated value.
- If True Markets already has a user for a wallet but this server has lost its signer key (`.data/`), the account cannot be reopened.

## Logos, news & asset details

Clicking the asset (top left of the chart) opens **Select Asset**: every Stock and ETF with logo, name, price and daily change, searchable by ticker or name. Labels at the top narrow the list by asset type (**Stock** or **ETF**) and by network (those the catalog lists, such as Base or Solana); the two filters combine and apply to your holdings too. The selected asset's label carries a **Stock** or **ETF** tag; the catalog has no ETF flag, so funds are recognised by name (in `catalog.ts`, shared with Discover). The news panel and the **About** card follow the selected ticker (side by side below the chart, news on the left; they stack when the pane is narrow). Logos, news and company details are fetched from live sources. ETF summaries are built into the app.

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

## Discover page

**Discover** in the left menu lists every Stock and ETF, like a market directory: search by name, ticker or contract address, filter by Favorites / All / Stocks / ETFs, sort by name, price, daily change or token value, and page through 10, 25 or 50 rows. Selecting a row opens that ticker on **Trade**. Favorites are saved in the browser.

[Discover.tsx](src/components/Discover.tsx) calls [`/api/markets`](src/app/api/markets/route.ts), which joins the asset catalog with one week of daily closes from the Market Data API (`/v1/defi/market/prices/history/batch`, no key) in [markets.ts](src/app/api/truemarkets/markets.ts) and caches the result for one minute.

- **Price** and **Daily Change** are the latest daily close and its change from the previous one. Tickers without a series show a dash and sort last.
- **Token Value** is the priced token listing's circulating supply × price. It is not the company's market capitalisation.
- **ETFs** are identified by listing name, because the catalog has no ETF flag, so a few may be listed as stocks.

## Portfolio page

**Portfolio** in the left menu shows the account's value and 24-hour change, a value chart (1W / 1M / All), an overview of Cash / Stocks / ETFs with unrealized and realized profit and loss, and two tabs: **Balances** (quantity, price, daily change, value, allocation; **Hide Dust** hides holdings under $1) and **Order History**. Selecting a stock or ETF row opens it on **Trade**.

[Portfolio.tsx](src/components/Portfolio.tsx) calls [`/api/portfolio`](src/app/api/portfolio/route.ts), built by [portfolio.ts](src/app/api/truemarkets/portfolio.ts). Balances, valuations and profit and loss come from the Gateway (`GET /v1/gateway/portfolio`), without test network balances. The chart values today's holdings at past daily closes, so it is not the account's actual history. If the call fails, plain balances are shown at public market prices. This path has been tested only against a stand-in Gateway.

## History page

**History** in the left menu (also the Portfolio page's **Order History** tab) lists the orders placed from this app: time, side, asset, amount, network, status and **transaction hash**, linked to its mainnet block explorer.

[Panels.tsx](src/components/Panels.tsx) calls [`/api/orders`](src/app/api/orders/route.ts) when shown and every minute. [orders.ts](src/app/api/truemarkets/orders.ts) first asks the Gateway about up to 10 recent orders that have not settled, so pending ones gain their status and hash. Only the latest 100 orders are stored. Deposits and withdrawals are not listed.

## Run

```bash
cd app
cp .env.example .env.local   # fill in credentials (optional)
npm install
npm run dev                  # http://localhost:3000
```

- **True Markets credentials are required** to create accounts and trade: set `TM_ORGANIZATION_ID`, `TM_API_KEY_ID` and `TM_API_PRIVATE_KEY` (from the True Markets dashboard; see [API key setup](#api-key-setup)). Without them the header shows **Trading unavailable**; prices, Discover and sign-in still work.
- **Real funds.** There is no test mode. Start with small amounts; `MAX_ORDER_USD` caps dollar orders.
- **Wallet sign-in** needs a browser wallet that supports EIP-6963. On any host other than localhost, set `APP_ORIGIN`. `SESSION_SECRET` is optional.
- Set `NEAR_AI_API_KEY` for the LLM. Without it, a local regex parser replaces it.
- **Wallet link on Base** (optional): [deploy the contract](../contracts/README.md#deploy-to-base-mainnet), then set `WALLET_REGISTRY_ADDRESS`, `WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY` and, preferably, `BASE_RPC_URL`.

## Code map (`app/src`)

| Path | Role |
| --- | --- |
| `app/page.tsx`, `components/*` | UI: Sidebar, PriceChart, Discover, Portfolio, Policy, TickerTape, AssetPicker, AssetInfo, AssetLogo, NewsPanel, Chat, ConnectButton, ResultTable, Panels (History), Transaction (status and hash links), `wallet/` (EIP-6963 discovery, sign-in, deposit and withdraw dialogs, Base wallet link) |
| `app/api/*/route.ts` | HTTP routes: `account`, `registry`, `auth/*`, `balances`, `funds/*`, `agent` (NDJSON stream), `policy`, `orders`, `portfolio`, `prices`, `tickers`, `quotes`, `news`, `profile`, `markets` |
| `app/api/agent/` (beside its route) | Agent: `index.ts` (LLM ⇄ CLI loop), `llm.ts` (NEAR AI, skill loading, output validation), `pending.ts` (held quotes and chain questions), `types.ts` |
| `app/api/agent/agent-skills/` | [Agent Skill](https://agentskills.io): `SKILL.md`, `references/`, `route.ts` (`/api/agent/agent-skills`), `scripts/cli/` (`commands.ts`, `parse.ts`, `tmcli.mjs`) |
| `app/api/policy/` | `policy.ts` (rules, validation, 24-hour usage, checks), `route.ts` (`/api/policy`) |
| `app/api/registry/` | `registry.ts` (reads the Base registry, signs link approvals), `route.ts` (`/api/registry`) |
| `app/api/truemarkets/` (library, no route) | `config.ts` (production URL, required credentials), `client.ts`, `orders.ts` (order status and history refresh), `funds.ts` (deposits, withdrawals), `chains.ts` (wallet chain settings; chain names and IDs in prompts), `catalog.ts` (Stock/ETF names and logos), `market.ts`, `markets.ts` (Discover page data), `portfolio.ts` (Portfolio page data), `signing.ts` (API key loading, ES256 token, P-256 payload stamps), `explorer.ts` (mainnet explorer links), `store.ts` |

## Agent skill & CLI

The internal agent reads [SKILL.md](src/app/api/agent/agent-skills/SKILL.md) and the live command list generated from [scripts/cli](src/app/api/agent/agent-skills/scripts/cli/), then replies with JSON: `{"command":"price AAPL"}` to act or `{"reply":"…"}` to finish. Commands run in-process; guardrails live inside the commands, so the LLM, the terminal and HTTP callers are all bound by them.

```bash
cd app
export TMCLI_COOKIE="tm_session=…"   # from the browser, after signing in to the web app
npm run cli -- price SPY --days 30
npm run cli -- policy
npm run cli -- trade buy SPY --usd 50 --dry-run
npm run cli -- trade buy AAPLC --usd 50 --chain base
npm run cli -- trade buy AAPLC --usd 50 --chain 8453   # same chain, by ID
npm run cli -- balances --json
```

See the [CLI README](src/app/api/agent/agent-skills/scripts/cli/README.md) and [skill README](src/app/api/agent/agent-skills/README.md). Without `NEAR_AI_API_KEY` a local parser maps prompts to the same commands. Chain questions work the same way in both modes.

## Supported chains & block explorers

The transaction link is the Gateway's `explorer_url`; without one, `explorer.ts` builds it from the order's chain:

| Chain | Family | Chain ID | Chain name | Block explorer |
|---|---|---|---|---|
| Base | EVM | 8453 | `base` | [basescan.org](https://basescan.org) |
| Robinhood Chain | EVM | 4663 | `robinhood` | [robinhoodchain.blockscout.com](https://robinhoodchain.blockscout.com) |
| Solana | Solana | — | `solana` | [solscan.io](https://solscan.io) |
| Arbitrum | EVM | 42161 | `arbitrum` | [arbiscan.io](https://arbiscan.io) |
| Ethereum | EVM | 1 | `ethereum` | [etherscan.io](https://etherscan.io) |
| Optimism | EVM | 10 | `optimism` | [optimistic.etherscan.io](https://optimistic.etherscan.io) |
| Polygon | EVM | 137 | `polygon` | [polygonscan.com](https://polygonscan.com) |

Mainnets only. Chain names match exactly (`_` or a space works in place of `-`), and an unlisted chain's hash is shown without a link rather than with a guessed one. The tradable chains are those the Gateway catalog lists for the ticker, mostly Solana, Robinhood Chain and Base today. Each user gets a Solana and an EVM wallet.

## Security notes

- LLM output is untrusted: only a plain, length-capped CLI line is accepted (shell metacharacters rejected, unknown commands refused), orders above `MAX_ORDER_USD` are refused inside the `trade` command, at most one trade runs per request, and in the chat the chain comes from the user's words, never from the LLM. Command output is fed back to the model labelled as data.
- The trading policy is enforced by this app, not by True Markets: it does not limit other uses of the signer key or API key. Whoever holds the session cookie can change it through `PUT /api/policy`. Do not give the cookie to an external agent you want the policy to restrain.
- Sessions are proven by a wallet signature only. Give the CLI the browser's session cookie: `TMCLI_COOKIE="tm_session=…"`. Whoever holds it can trade and withdraw (to that wallet) with real funds.
- The registry attestor key (`WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY`) must be a dedicated key with no funds. It only signs link approvals, but whoever holds it can approve false links ([details](../contracts/README.md#security-and-privacy)). The server sends no transactions.
- `POST /api/agent/agent-skills` uses the same cookie session as the UI. `tmcli` reads the cookie from the environment and stores nothing; a `~/.config/tmcli/config.json` left by an earlier version is unused and can be deleted.
- Signer private keys are stored server-side only (`.data/users.json`, git-ignored, mode 600). **Use a KMS/HSM in production.** They can sign withdrawals, so back up `.data/` securely. The JSON store, pending quotes and sign-in challenges assume a single server process.
- The price chart uses real closes from the True Markets Market Data API (`/v1/defi/market/prices/candles`, no key). The buttons at its top right pick the period: **1h** (1-minute), **24h** (5-minute), **Week** (hourly), **Month** (4-hour) and **Year** (daily, the default); intraday times are UTC. Tokenized listings are tried as `TICKER`, `TICKERC`, `TICKERX`. A ticker with no data in the chosen period, or none at all, shows a message instead of a line. The header's change is always against the previous daily close. The executed price comes from the Gateway quote.
- Orders stay on the Gateway API: the Trading API exposes the same order endpoints but acts on one personal account, whereas this app creates a wallet per chat user with `TM-On-Behalf-Of`.
- Order fields and statuses follow the published Gateway spec but have not been checked against live responses. Verify with a small order first.
- Orders need an explicit **Sign** click on the quote (human-in-the-loop). Pending quotes and chain questions live in server memory, so they are lost on restart; use a shared store if you run several instances.
