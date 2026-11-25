# Agentic Trading App

Chat-driven trading of stocks and ETFs through the [True Markets Gateway API](https://docs.truemarkets.co/gateway), with an internal agent that understands orders using confidential inference on [NEAR AI Cloud](https://docs.near.ai).

## Architecture

<p align="center">
  <img src="../docs/architecture.svg" alt="Architecture diagram" width="900">
</p>

Same architecture as a rendered diagram (Mermaid, shown natively on GitHub):

```mermaid
flowchart LR
  subgraph B["Browser - Next.js UI"]
    UI["Menu / Price chart / Chat + result table / Connect Wallet"]
  end
  subgraph S["Next.js server"]
    R["Route handlers<br/>/api/auth, /account, /balances, /funds, /agent (NDJSON), /agent/confirm, /agent/agent-skills, /orders, /prices, /tickers, /quotes, /news, /profile, /markets"]
    A["Internal agent<br/>LLM loop: read SKILL.md, emit command, read result, reply"]
    K["Agent Skill + tmcli<br/>SKILL.md, references/, scripts/cli<br/>trade --chain (chat asks if none is named), balances, account, assets, price, orders, order"]
    T["True Markets client<br/>signing.ts, client.ts, chains.ts, explorer.ts, mock.ts"]
    U[("User store<br/>.data/users.json")]
  end
  N["NEAR AI Cloud<br/>TEE-backed LLM"]
  G["True Markets Gateway API<br/>api.truemarkets.co (orders, execution)"]
  M["True Markets Market Data API<br/>candles for the price chart (1h to 1 year)"]
  UI -- HTTP --> R --> A
  A -- intent --> N
  A -- command --> K --> T -- HTTPS --> G
  CLI["tmcli (terminal / external agents)"] -- POST --> R
  R -- /agent/agent-skills --> K
  R --- U
  R -- /prices --> M
  R -- /tickers --> T
  R -- /quotes --> M
  R -- /news --> Y["Yahoo Finance RSS<br/>headlines per ticker"]
  R -- /profile --> W["Wikipedia + Wikidata<br/>company summaries and facts"]
  A -. "live steps, which chain?" .-> UI
```

| Layer | Role |
| --- | --- |
| Browser (Next.js UI) | Menu, price chart, chat with live steps and result table, Connect Wallet |
| Next.js server | Route handlers (`/api/auth`, `/api/account`, `/api/balances`, `/api/funds`, `/api/agent` NDJSON stream, `/api/agent/agent-skills`, `/api/orders`, `/api/prices`, `/api/tickers`, `/api/quotes`, `/api/news`, `/api/profile`, `/api/markets`) and a server-side user store |
| Internal agent | NEAR AI reads `SKILL.md` and drives the platform by emitting `tmcli` commands, reading each result (up to 6 turns) before replying |
| Agent Skill + `tmcli` | [Agent Skill](https://agentskills.io) (`SKILL.md`, `references/`) and CLI (`scripts/cli`): `trade` (read → check → quote; stops for the user), `confirm` (human-only: sign → settle → tx hash), `balances`, `account`, `assets`, `price`, `orders`, `order`. Also exposed at `POST /api/agent/agent-skills` and as the standalone `tmcli.mjs` |
| True Markets client | ES256 org token, P-256 payload stamps, Gateway calls, explorer lookup, offline simulator |
| NEAR AI Cloud | Confidential (TEE) OpenAI-compatible inference that turns a prompt into a JSON intent |
| True Markets Gateway | Accounts and wallets, assets, orders, execution, balances, transactions |
| True Markets Market Data API | Public candles (`/v1/defi/market/prices/candles`) behind the stock and ETF price chart (1h, 24h, Week, Month, Year); no API key |

## How True Markets is used

True Markets provides everything on the trading side of the app: user accounts and wallets, the asset catalog, quotes, order execution, balances, portfolio and price history. All calls that need credentials go through [client.ts](src/app/api/truemarkets/client.ts) on the server. The base URL is `TM_BASE_URL` (default `https://api.truemarkets.co`).

### Authentication and signing

| Credential | Held by | How it is used |
| --- | --- | --- |
| Organization API key (`TM_API_KEY_ID`, `TM_API_PRIVATE_KEY`) | Server environment | Signs `{key_id}.{timestamp}` with ES256 to obtain an org token. The token is cached for 55 minutes and sent as `Authorization: Bearer` |
| `TM-On-Behalf-Of` header | Set per request | Carries the Gateway user id, so orders, balances and portfolio apply to that chat user's wallets |
| User signer key (P-256, one per user) | Server user store (`.data/users.json`) | The public key is registered when the account is created. After the user clicks **Sign**, the private key stamps each payload returned with the quote ([signing.ts](src/app/api/truemarkets/signing.ts)) |

### Endpoints

| API | Endpoint | Used for | Code | Simulation mode |
| --- | --- | --- | --- | --- |
| Auth | `POST /v1/auth/api-key/token` | Exchange the signed API key for an org token | [client.ts](src/app/api/truemarkets/client.ts) | Not called |
| Account | `POST /v1/account/organizations/{org}/users` | Create a user with Solana and EVM wallets; `503` or missing wallets are retried, up to 5 attempts | [client.ts](src/app/api/truemarkets/client.ts) | Random user id and wallet addresses |
| Account | `GET /v1/account/organizations/{org}/users?external_ref_id=` | Before creating: detect a user this server holds no signer key for | [client.ts](src/app/api/truemarkets/client.ts) | Not called |
| Gateway | `GET /v1/gateway/assets` (no key) | Depositable stablecoins and native coins per EVM chain | [funds.ts](src/app/api/truemarkets/funds.ts) | Not called |
| Gateway | `POST /v1/gateway/transfers` | Withdrawal review: create an unsigned send to the signed-in wallet | [funds.ts](src/app/api/truemarkets/funds.ts) | Simulated |
| Gateway | `POST /v1/gateway/transfers/{id}/execute`, `GET /v1/gateway/transfers/{id}` | Submit the signatures, then poll while `pending` | [funds.ts](src/app/api/truemarkets/funds.ts) | Fake tx hash |
| Gateway | `GET /v1/gateway/assets` (no key) | Tradable listings per chain for `trade` and `assets` | [client.ts](src/app/api/truemarkets/client.ts) | Built-in ticker list on every known chain |
| Gateway | `GET /v1/gateway/assets` (no key) | Stock/ETF names, logos, listing descriptions and circulating token supply | [catalog.ts](src/app/api/truemarkets/catalog.ts), [markets.ts](src/app/api/truemarkets/markets.ts) | Live |
| Gateway | `POST /v1/gateway/orders` | Create a market order and receive its quote and the payloads to sign. Nothing executes yet | [client.ts](src/app/api/truemarkets/client.ts) | Simulated quote |
| Gateway | `POST /v1/gateway/orders/{id}/execute` | Submit the signatures (`auth_type: "api_key"`) | [client.ts](src/app/api/truemarkets/client.ts) | Immediate fill with a fake tx hash |
| Gateway | `GET /v1/gateway/orders/{id}` | Poll every 2 seconds (up to 20 times) until `complete`, `canceled` or `failed`; also the `order` command | [client.ts](src/app/api/truemarkets/client.ts), [commands.ts](src/app/api/agent/agent-skills/scripts/cli/commands.ts) | Simulated status |
| Gateway | `GET /v1/gateway/organizations/{org}/transactions?type=order` | Fallback lookup when the order responses carry no tx hash | [client.ts](src/app/api/truemarkets/client.ts) | Not called |
| Gateway | `GET /v1/gateway/balances` | `balances` command; wallet menu; withdrawals; fallback for the Portfolio page | [client.ts](src/app/api/truemarkets/client.ts) | [ledger.ts](src/app/api/truemarkets/ledger.ts) derives them from the order history |
| Gateway | `GET /v1/gateway/portfolio` | Valued balances and profit and loss on the Portfolio page; prices in the account menu | [portfolio.ts](src/app/api/truemarkets/portfolio.ts) | [ledger.ts](src/app/api/truemarkets/ledger.ts) |
| Market Data | `GET /v1/defi/market/prices/candles` (no key) | Price chart, `price` command, portfolio value history and simulated fill prices | [market.ts](src/app/api/truemarkets/market.ts) | Live |
| Market Data | `GET /v1/defi/market/prices/history/batch` (no key) | Latest price and daily change for the ticker tape, asset picker, chart header and portfolio; Discover page prices and weekly trend | [market.ts](src/app/api/truemarkets/market.ts) | Live |

*Simulation mode* applies when `TM_MOCK=1` or any of `TM_ORGANIZATION_ID`, `TM_API_KEY_ID` and `TM_API_PRIVATE_KEY` is empty. An account created in Simulation mode stays simulated for orders, balances and portfolio. "Live" means the public endpoint is still called.

### One order, call by call

| Step | Triggered by | True Markets calls |
| --- | --- | --- |
| 1 Read | The user's prompt | None (NEAR AI turns it into a `trade` command) |
| 2 Check | `trade` | `GET /v1/gateway/assets` to find the listing on the chosen chain. In the chat, with no chain chosen, it asks and stops here; the answer runs step 2 again |
| 3 Quote | `trade` | `POST /v1/gateway/orders`; the app holds the payloads for 2 minutes |
| 4 Sign | The user clicks **Sign** | None (payloads are stamped on the server). **Cancel** discards the quote without calling execute |
| 5 Settle | After signing | `POST .../execute`, then `GET /v1/gateway/orders/{id}`, plus the organization transactions list if no tx hash was found |

## Features

| Area | What it does |
| --- | --- |
| Layout | Left menu bar (Trade / Discover / Portfolio / History) · price chart on the left · chat on the right · **Connect Wallet** top right |
| Account | The user signs in with a browser wallet (EIP-6963 + EIP-4361), then creates a Gateway account linked to it. The Gateway provisions a Solana + EVM wallet. A per-user P-256 signer key is generated server-side |
| Funds | **Deposit funds** and **Withdraw** move assets between the browser wallet and the True Markets EVM wallet |
| Account menu | Clicking the connected wallet (top right) shows each True Markets wallet's USD value and tokens, with deposit, withdraw, copy, navigation and sign-out actions ([AccountMenu.tsx](src/components/wallet/AccountMenu.tsx), [WalletCards.tsx](src/components/wallet/WalletCards.tsx)) |
| Trading | Prompts such as `Buy $50 of AAPL` or `Sell 2 shares of SPY` are sent to the internal agent (`src/app/api/agent`), which runs the `trade` CLI command up to a **quote**; the user then clicks **Sign** or **Cancel** in the chat before anything executes. Name a chain or chain ID in the prompt (`Buy $20 of SPY on Base Sepolia`, `… on chain ID 84532`) and the order is placed on that chain's listing. Without one, the Agent asks. See [Chain selection](#chain-selection) |
| Agent skill + CLI | The agent learns the platform from `agent-skills/SKILL.md` and acts through `tmcli` (`trade`, `balances`, `account`, `assets`, `price`, `orders`, `order`). Read-only questions like “How is TSLA doing?” or “What is my balance?” work too |
| Confidential LLM | The agent calls NEAR AI Cloud (OpenAI-compatible, TEE-backed) to turn the prompt into a validated JSON intent |
| Chain question | When no chain is chosen, the chat shows a button (name and chain ID) for each chain that lists the ticker. Only the latest question is clickable |
| Live status | Each stage (read → check → quote → sign → settle: execute, on-chain settlement, tx hash) is streamed under the user's message |
| Quote | Before any funds move, the chat shows a quote card (action, asset, amount, chain/venue, expiry) with **Sign** and **Cancel** buttons. Quotes are held server-side, single-use, bound to the user and expire after 2 minutes. The LLM cannot sign: `confirm` is refused for the agent |
| Result | A table with order id, asset, amount, status, **transaction hash and block-explorer link** |

## Chain selection

The chat never picks a chain for the user.

```mermaid
flowchart TD
  P["Buy / sell prompt"] --> C{"Exactly one chain name or ID,<br/>listing the ticker?"}
  C -- yes --> Q["Quote, then Sign / Cancel"]
  C -- no --> A["Ask: which chain?<br/>hold the order for 5 minutes"]
  A --> N{"Next message is just<br/>a chain name or ID?"}
  N -- "yes (no LLM call)" --> C2{"Lists the ticker?"}
  C2 -- yes --> Q
  C2 -- no --> A
  N -- no --> D["Drop the held order,<br/>handle the message as new"]
```

- **The user decides.** `trade` reads the chain from the user's own prompt or answer ([chains.ts](src/app/api/truemarkets/chains.ts)). A `--chain` that the LLM added on its own is ignored.
- **Accepted forms.** Names and aliases (`Base`, `base-sepolia`, `eth`) and EVM chain IDs (`8453`, `chain ID 84532`). Solana networks have no chain ID.
- **Cautious matching.** In an order, a one-word name needs a marker (`on Base`, `Base network`, `chain: base`, `, base`), so `Buy $50 of Robinhood` is not read as the Robinhood chain. When unsure, the Agent asks.
- **One listing.** The Agent still asks, even if only one chain lists the ticker.
- **Held order.** One per user, kept in server memory ([pending.ts](src/app/api/agent/pending.ts)), so a restart drops it. The order limit and ticker are checked before the question.
- **Chat only.** The terminal CLI and `POST /api/agent/agent-skills` do not ask: without `--chain` they use the first listing.

## Wallet sign-in, deposits and withdrawals

### Sign-in

| Step | What happens | Code |
| --- | --- | --- |
| Discover | Wallets announce themselves through [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963); the user picks one | [eip6963.ts](src/components/wallet/eip6963.ts), [ConnectModal.tsx](src/components/wallet/ConnectModal.tsx) |
| Challenge | `POST /api/auth/nonce` returns a single-use [EIP-4361](https://eips.ethereum.org/EIPS/eip-4361) message bound to the app's origin, valid for 5 minutes | [challenges.ts](src/app/api/auth/challenges.ts) |
| Sign | The wallet signs it (`personal_sign`); `POST /api/auth/verify` checks the signature and sets an HMAC-signed, HttpOnly session cookie (7 days) | [session.ts](src/app/session.ts) |
| Create | `POST /api/account` creates the True Markets wallet. The Gateway has no field for an external address, so it is stored in `external_ref_id` (`evm_<address>`) and in the user store | [client.ts](src/app/api/truemarkets/client.ts) |

Switching accounts in the wallet, or revoking access, signs the user out. Accounts are stored separately for Simulation and live mode.

### One True Markets wallet per connected wallet

Each connected wallet address gets its own True Markets account, with one Solana and one EVM wallet. Connecting and signing in does not create it: the user clicks **Create True Markets wallet**.

| Aspect | Behaviour | Code |
| --- | --- | --- |
| Ownership | The server verifies the wallet's signature before it starts a session for that address | [verify/route.ts](src/app/api/auth/verify/route.ts) |
| Creation | The first request creates the account; later requests return the same one | [client.ts](src/app/api/truemarkets/client.ts) (`openWalletUser`) |
| Duplicates | A per-address lock stops simultaneous requests from creating more than one account (single server process) | [store.ts](src/app/api/truemarkets/store.ts) (`withLock`) |
| Storage key | `wallet:<address>:sim` or `wallet:<address>:live` in `.data/users.json`. Address capitalization and chain id do not matter | [store.ts](src/app/api/truemarkets/store.ts) (`walletKey`) |
| Wallet switch | When the app detects another account in the browser wallet, it signs out, so the new address has to sign in itself | [WalletContext.tsx](src/components/wallet/WalletContext.tsx) |

Checked on 2026-11-25 in Simulation mode, with two newly generated wallets (A and B). Live mode was not tested.

| Check | Result |
| --- | --- |
| First sign-in | No account yet |
| 5 simultaneous create requests for wallet A | 1 account |
| Wallet A compared with wallet B | Different user ids and EVM addresses |
| Wallet A signs in again with another chain id | Same account |
| Create request without a session | Rejected (`401`) |
| Stored records after the checks | 2, one per wallet |

In Simulation mode the True Markets wallet addresses are random and fake: do not send funds to them.

### Deposit and withdraw

- **Deposit** is an on-chain transfer the browser wallet sends to the True Markets EVM wallet. The app offers the catalog's stablecoins and native coins on Base, Arbitrum and Robinhood (and Ethereum, Optimism or Polygon if the catalog lists them), switches or adds the chain, checks the balance and waits for the receipt. The wallet pays the network fee. True Markets can take a few minutes to show the balance.
- **Withdraw** creates a Gateway transfer, shows it for review, then signs and executes it on **Confirm withdrawal**. The destination is always the signed-in wallet; the server rejects a transfer that does not match the request before signing. The agent has no command for deposits or withdrawals.
- **Simulation mode** never sends a transaction and never shows a deposit address: deposits and withdrawals only change the simulated USDC balance.

### Limits

- Externally owned accounts only: smart contract wallets (ERC-1271) cannot sign in.
- EVM only: balances on Solana cannot be withdrawn to the connected wallet, and Solana deposits are not offered.
- Testnets are not offered for deposits or withdrawals.
- If True Markets already has a user for a wallet but this server has lost its signer key (`.data/`), the account cannot be reopened.

## Logos, news & asset details

Clicking the asset (top left of the chart) opens **Select Asset**: every Stock and ETF with logo, name, price and daily change, searchable by ticker or name. The selected asset's label carries a **Stock** or **ETF** tag; the catalog has no ETF flag, so funds are recognised by name (in `catalog.ts`, shared with Discover). The news panel and the **About** card follow the selected ticker (side by side below the chart, news on the left; they stack when the pane is narrow). Logos, news and company details are fetched from live sources, in Simulation mode too; none of them is mocked. ETF summaries are built into the app.

**Logos.** True Markets supplies the image links; third parties host the image files.

1. [catalog.ts](src/app/api/truemarkets/catalog.ts) reads the asset catalog (`GET /v1/gateway/assets`, no API key), keeps Stocks and ETFs (one entry per symbol across chains) and picks a name and `icon` URL for each. [`/api/tickers`](src/app/api/tickers/route.ts) returns them.
2. In Simulation mode the simulator only knows plain tickers (`AAPL`), so the first valid name and icon among the catalog listings `AAPL`, `AAPLC`, `AAPLX` and `AAPLON` are used. Token addresses are shown only with credentials.
3. [AssetLogo.tsx](src/components/AssetLogo.tsx) loads each image in the browser from that URL.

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
| Logo links and names | True Markets asset catalog (`api.truemarkets.co`) | Next.js server | A request for the asset list | 10 minutes | Simulation mode: tickers without name and logo. With credentials: the list does not load |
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

**Portfolio** in the left menu shows the account's value, a value chart (1W / 1M / All), an overview of Cash / Stocks / ETFs with unrealized and realized profit and loss, and two tabs: **Balances** (quantity, price, daily change, value, allocation; **Hide Dust** hides holdings under $1) and **Order History**. Selecting a stock or ETF row opens it on **Trade**.

[Portfolio.tsx](src/components/Portfolio.tsx) calls [`/api/portfolio`](src/app/api/portfolio/route.ts), built by [portfolio.ts](src/app/api/truemarkets/portfolio.ts):

- **With credentials**, balances, valuations and profit and loss come from the Gateway (`GET /v1/gateway/portfolio`). The chart values today's holdings at past daily closes, so it is not the account's actual history. If the call fails, plain balances are shown at public market prices. This path has been tested only against a faked Gateway response.
- **In Simulation mode**, [ledger.ts](src/app/api/truemarkets/ledger.ts) derives everything from the order history: $10,000 of starting cash, each order filled at that day's close, FIFO cost basis. Orders that sell more than is held or spend more than the cash left are not counted, and the page says how many. The agent's `balances` command reads the same figures. Only the latest 100 orders are stored, so older ones drop out.

## Run

```bash
cd app
cp .env.example .env.local   # fill in credentials (optional)
npm install
npm run dev                  # http://localhost:3000
```

- **Wallet sign-in** needs a browser wallet that supports EIP-6963. On any host other than localhost, set `APP_ORIGIN`. `SESSION_SECRET` is optional.
- **Without credentials** the app runs in *Simulation mode* (badge in the header): accounts, orders and tx hashes are simulated, and the explorer links will not resolve. Without `NEAR_AI_API_KEY`, a local regex parser replaces the LLM.
- **With credentials**, set `TM_ORGANIZATION_ID`, `TM_API_KEY_ID`, `TM_API_PRIVATE_KEY` (from the True Markets dashboard) and `NEAR_AI_API_KEY`.

## Code map (`app/src`)

| Path | Role |
| --- | --- |
| `app/page.tsx`, `components/*` | UI: Sidebar, PriceChart, Discover, Portfolio, TickerTape, AssetPicker, AssetInfo, AssetLogo, NewsPanel, Chat, ConnectButton, ResultTable, Panels, `wallet/` (EIP-6963 discovery, sign-in, deposit and withdraw dialogs) |
| `app/api/*/route.ts` | HTTP routes: `account`, `auth/*`, `balances`, `funds/*`, `agent` (NDJSON stream), `orders`, `portfolio`, `prices`, `tickers`, `quotes`, `news`, `profile`, `markets` |
| `app/api/agent/` (beside its route) | Agent: `index.ts` (LLM ⇄ CLI loop), `llm.ts` (NEAR AI, skill loading, output validation), `pending.ts` (held quotes and chain questions), `types.ts` |
| `app/api/agent/agent-skills/` | [Agent Skill](https://agentskills.io): `SKILL.md`, `references/`, `route.ts` (`/api/agent/agent-skills`), `scripts/cli/` (`commands.ts`, `parse.ts`, `tmcli.mjs`) |
| `app/api/truemarkets/` (library, no route) | `client.ts`, `funds.ts` (deposits, withdrawals), `chains.ts` (wallet chain settings; chain names and IDs in prompts), `catalog.ts` (Stock/ETF names and logos), `market.ts`, `markets.ts` (Discover page data), `portfolio.ts` (Portfolio page data), `ledger.ts` (simulated holdings), `signing.ts` (ES256 token, P-256 payload stamps), `explorer.ts`, `store.ts`, `mock.ts` |

## Agent skill & CLI

The internal agent reads [SKILL.md](app/src/app/api/agent/agent-skills/SKILL.md) and the live command list generated from [scripts/cli](app/src/app/api/agent/agent-skills/scripts/cli/), then replies with JSON: `{"command":"price AAPL"}` to act or `{"reply":"…"}` to finish. Commands run in-process; guardrails live inside the commands, so the LLM, the terminal and HTTP callers are all bound by them.

```bash
cd app
npm run cli -- signup alice      # Simulation mode only
npm run cli -- price AAPL --days 30
npm run cli -- trade buy AAPL --usd 50 --dry-run
npm run cli -- trade buy AAPL --usd 50 --chain base-sepolia
npm run cli -- trade buy AAPL --usd 50 --chain 84532   # same chain, by ID
npm run cli -- balances --json
```

See the [CLI README](app/src/app/api/agent/agent-skills/scripts/cli/README.md) and [skill README](app/src/app/api/agent/agent-skills/README.md). Without `NEAR_AI_API_KEY` a local parser maps prompts to the same commands. Chain questions work the same way in both modes.

## Supported chains & block explorers

`explorerUrl()` in `explorer.ts` builds the transaction link from the order's chain:

| Chain | Family | Network | Chain ID | Matched chain names | Block explorer |
|---|---|---|---|---|---|
| Ethereum | EVM | Mainnet | 1 | `ethereum`, `evm` | [etherscan.io](https://etherscan.io) |
| Ethereum | EVM | Testnet (Sepolia) | 11155111 | `ethereum-sepolia`, `sepolia` | [sepolia.etherscan.io](https://sepolia.etherscan.io) |
| Base | EVM | Mainnet | 8453 | `base` | [basescan.org](https://basescan.org) |
| Base | EVM | Testnet (Base Sepolia) | 84532 | `base-sepolia` | [sepolia.basescan.org](https://sepolia.basescan.org) |
| Arbitrum | EVM | Mainnet | 42161 | `arbitrum` | [arbiscan.io](https://arbiscan.io) |
| Arbitrum | EVM | Testnet (Arbitrum Sepolia) | 421614 | `arbitrum-sepolia` | [sepolia.arbiscan.io](https://sepolia.arbiscan.io) |
| Optimism | EVM | Mainnet | 10 | `optimism` | [optimistic.etherscan.io](https://optimistic.etherscan.io) |
| Optimism | EVM | Testnet (OP Sepolia) | 11155420 | `optimism-sepolia` | [sepolia-optimism.etherscan.io](https://sepolia-optimism.etherscan.io) |
| Polygon | EVM | Mainnet | 137 | `polygon` | [polygonscan.com](https://polygonscan.com) |
| Polygon | EVM | Testnet (Amoy) | 80002 | `polygon-amoy`, `amoy` | [amoy.polygonscan.com](https://amoy.polygonscan.com) |
| Robinhood Chain | EVM | Mainnet | 4663 | `robinhood` | [robinhoodchain.blockscout.com](https://robinhoodchain.blockscout.com) |
| Solana | Solana | Mainnet | — | `solana` | [solscan.io](https://solscan.io) |
| Solana | Solana | Devnet | — | `solana-devnet`, `devnet` | solscan.io `?cluster=devnet` |
| Solana | Solana | Testnet | — | `solana-testnet` | solscan.io `?cluster=testnet` |

In a prompt, give a chain by name (`on Base Sepolia`) or, for EVM chains, by chain ID (`on chain ID 84532`). Names are matched case-insensitively (testnets first); `_` works in place of `-`. Unknown chains fall back to Etherscan (`0x…` hashes) or Solscan. Each user gets a Solana and an EVM wallet.

## Security notes

- LLM output is untrusted: only a plain, length-capped CLI line is accepted (shell metacharacters rejected, unknown commands refused), orders above `MAX_ORDER_USD` are refused inside the `trade` command, at most one trade runs per request, and in the chat the chain comes from the user's words, never from the LLM. Command output is fed back to the model labelled as data.
- Sessions are proven by a wallet signature. Username login (CLI) works in Simulation mode only and cannot deposit or withdraw. With live credentials, give the CLI the browser's session cookie: `TMCLI_COOKIE="tm_session=…"`.
- `POST /api/agent/agent-skills` uses the same cookie session as the UI; `tmcli` stores that cookie in `~/.config/tmcli/config.json` (mode 600).
- Signer private keys are stored server-side only (`.data/users.json`, git-ignored, mode 600). **Use a KMS/HSM in production.** They can sign withdrawals, so back up `.data/` securely. The JSON store, pending quotes and sign-in challenges assume a single server process.
- The price chart uses real closes from the True Markets Market Data API (`/v1/defi/market/prices/candles`, no key). The buttons at its top right pick the period: **1h** (1-minute), **24h** (5-minute), **Week** (hourly), **Month** (4-hour) and **Year** (daily, the default); intraday times are UTC. Tokenized listings are tried as `TICKER`, `TICKERC`, `TICKERX`. A ticker with data but none in the chosen period shows a message; a ticker with no data at all falls back to an *indicative simulated series*, and the chart says so. The header's change is always against the previous daily close. The executed price comes from the Gateway quote.
- Orders stay on the Gateway API: the Trading API exposes the same order endpoints but acts on one personal account, whereas this app creates a wallet per chat user with `TM-On-Behalf-Of`.
- The Gateway order/transaction response schemas are only partly documented. Transaction hashes are discovered defensively (`explorer.ts`) and the explorer is chosen from the asset's chain, testnets included (see "Supported chains & block explorers"). Verify against live responses before relying on them.
- Orders need an explicit **Sign** click on the quote (human-in-the-loop). Pending quotes and chain questions live in server memory, so they are lost on restart; use a shared store if you run several instances.
