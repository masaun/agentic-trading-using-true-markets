# Agentic Trading using True Markets

An agentic trading app for the True Markets *Call for Builders*: chat with an AI agent to buy or sell stocks and ETFs through the [True Markets Gateway](https://docs.truemarkets.co/gateway). Intent parsing runs confidentially on [NEAR AI Cloud](https://docs.near.ai).

**Flow:** connect a wallet and sign in → create the True Markets wallet → record the link on Base (one transaction, if the [registry](contracts/README.md) is configured) → save a [trading policy](#trading-policy) on the **Policy** page (on Base with the registry) → the [chat unlocks](#chat-lock) → deposit funds → prompt an order → **1 Read** (NEAR AI, which has read the agent skill, parses it) → **2 Check** (`tmcli trade`: risk guardrails, wallet link, your trading policy, catalog, chain. If the prompt names no chain or chain ID, e.g. "on Base" or "on chain ID 8453", the Agent asks which one) → **3 Quote** (an on-chain Gateway order, not yet executed, shown in the chat with **Sign** / **Cancel**) → **4 Sign** (the user clicks a button; the LLM cannot) → **5 Settle** (link and policy checked again, sign, execute, on-chain settlement) → result table with the transaction hash, linked to its block explorer. Each step is shown live in the chat.

> **Mainnet only, real transactions.** Every signed order, deposit and withdrawal moves real funds. There is no simulation mode and no testnet or devnet support: True Markets credentials are required to create accounts and trade.

## Architecture

<p align="center">
  <img src="docs/architecture.svg" alt="Architecture diagram" width="900">
</p>

Same architecture as a rendered diagram (Mermaid, shown natively on GitHub):

```mermaid
flowchart LR
  subgraph B["Browser - Next.js UI"]
    UI["Menu / Price chart / Chat + result table (locked until the wallet link on Base and a saved policy) / Connect Wallet"]
  end
  subgraph S["Next.js server"]
    S1["Wallet sign-in<br/>api/auth, session.ts<br/>trusted origin, signed challenge and session cookies"]
    R["Route handlers<br/>/api/auth, /account, /registry, /balances, /funds, /agent (NDJSON), /agent/confirm, /agent/agent-skills, /policy, /orders, /portfolio, /prices, /tickers, /quotes, /news, /profile, /markets"]
    A["Internal agent<br/>LLM loop: read SKILL.md, emit command, read result, reply<br/>swap request: symbol lookup and reply, no trade"]
    K["Agent Skill + tmcli<br/>SKILL.md, references/, scripts/cli<br/>trade --chain (chat asks if none is named), balances, account, policy, assets, price, orders, order"]
    P["Trading policy<br/>api/policy<br/>rules, Base record, 24-hour usage"]
    T["True Markets client<br/>config.ts, signing.ts, client.ts, orders.ts, chains.ts, explorer.ts"]
    U["Storage<br/>store.ts, db.ts, secrets.ts<br/>encrypts signer keys and held payloads"]
  end
  N["NEAR AI Cloud<br/>TEE-backed LLM"]
  G["True Markets Gateway API<br/>api.truemarkets.co, mainnet only<br/>quotes, orders, execution, tx_hash"]
  E["Mainnet block explorers<br/>Basescan, Solscan, Blockscout, ..."]
  M["True Markets Market Data API<br/>candles for the price chart (1h to 1 year)"]
  UI -- HTTP --> R --> A
  UI -- "chat: wallet linked? (/registry)<br/>policy saved? (/policy)" --> R
  A -- "intent, up to 4,096 output tokens a turn" --> N
  A -- command --> K --> T -- "HTTPS, user calls add TM-On-Behalf-Of" --> G
  CLI["tmcli (terminal / external agents)"] -- POST --> R
  R -- /agent/agent-skills --> K
  R -- "/policy: read, prepare a save" --> P
  K -- "check at quote and Sign" --> P
  P --- U
  P -- "24-hour usage: order list" --> T
  R -- "/auth: nonce, verify" --> S1
  R --- U
  U -- "SQL over TLS" --> DB[("Supabase PostgreSQL<br/>accounts, orders, policy copy<br/>pending signer keys and items, locks")]
  R -- /prices --> M
  R -- /tickers --> T
  R -- /quotes --> M
  R -- /news --> Y["Yahoo Finance RSS<br/>headlines per ticker"]
  R -- /profile --> W["Wikipedia + Wikidata<br/>company summaries and facts"]
  A -. "live steps, which chain?" .-> UI
  UI -- "transaction hash link" --> E
  R -- "/registry: read, sign approval" --> C["TrueMarketsWalletRegistry<br/>wallet links and trading policies<br/>Base mainnet (contracts/)"]
  UI -- "link() and setPolicy() sent by<br/>the connected wallet" --> C
  P -- "read policyOf()" --> C
  K -- "linkOf() at quote and Sign" --> C
```

| Layer | Role |
| --- | --- |
| Browser (Next.js UI) | Menu, Policy page, price chart, chat with live steps, chain buttons and result table ([locked until the wallet is linked and a policy is saved](#chat-lock)), Connect Wallet |
| Next.js server | Route handlers (`/api/auth`, `/api/account`, `/api/registry`, `/api/balances`, `/api/funds`, `/api/agent` NDJSON stream, `/api/agent/confirm` (Sign / Cancel), `/api/agent/agent-skills`, `/api/policy`, `/api/orders`, `/api/prices`, `/api/tickers`, `/api/quotes`, `/api/news`, `/api/profile`, `/api/markets`). Keeps no files: its state is in the database |
| Internal agent | NEAR AI reads `SKILL.md` and drives the platform by emitting `tmcli` commands, reading each result (up to 6 turns, 4,096 output tokens each) before replying. A [swap request](#swaps) gets a reply and no trade |
| Agent Skill + `tmcli` | [Agent Skill](https://agentskills.io) (`SKILL.md`, `references/`) and CLI (`scripts/cli`): `trade` (read → check → quote; stops for the user to pick a chain if none is named, and to sign), `confirm` (human-only: sign → settle → tx hash), `balances`, `account`, `policy`, `assets`, `price`, `orders`, `order`. Also exposed at `POST /api/agent/agent-skills` and as the standalone `tmcli.mjs` |
| Storage (Supabase PostgreSQL) | Accounts, signer keys (encrypted), orders, pending quotes and locks, shared by every server instance. See [Storage](#storage) |
| Trading policy | The user's own rules for orders, recorded in the wallet registry on Base and enforced server-side at quote and at Sign. See [Trading policy](#trading-policy) |
| True Markets client | ES256 org token, `TM-On-Behalf-Of` on user calls (quotes included), P-256 payload stamps, Gateway calls, order status and transaction hashes, mainnet explorer links |
| NEAR AI Cloud | Confidential (TEE) OpenAI-compatible inference that turns a prompt into a JSON intent |
| True Markets Gateway | Accounts and wallets, assets, quotes, orders, execution, balances, transactions |
| True Markets Market Data API | Public candles (`/v1/defi/market/prices/candles`) behind the stock and ETF price chart (1h, 24h, Week, Month, Year); no API key |
| Wallet sign-in | Sign-In with Ethereum for a trusted origin, with the challenge and the session in signed cookies. See [app/README.md](app/README.md#sign-in) |
| Wallet registry (Base mainnet) | [Solidity contract](contracts/README.md) that records which True Markets wallets belong to a connected wallet, and that wallet's trading policy. The server prepares the calls and reads the link before every quote and signature; the connected wallet sends the transactions |

## Deployed contract

| Contract | Network | Chain ID | Address (BaseScan) |
| --- | --- | --- | --- |
| [`TrueMarketsWalletRegistry`](contracts/README.md) | Base mainnet | 8453 | [`0x8bbf5d5bD4E0AFEC1dDf8F5e6b4146E0Ff196083`](https://basescan.org/address/0x8bbf5d5bD4E0AFEC1dDf8F5e6b4146E0Ff196083#code) |

The app uses it once `WALLET_REGISTRY_ADDRESS` is set to this address; new wallet links also need the attestor key ([setup](contracts/README.md#deploy-to-base-mainnet), step 5).

## Storage

The server keeps its data in [Supabase](https://supabase.com) PostgreSQL, so it runs on hosts without a writable disk, such as Vercel. It replaces the earlier `app/.data/` files.

| Data | Kept in | Protection |
| --- | --- | --- |
| Accounts, wallets, order history | Supabase | Private schema, row level security |
| User signer keys, also while an account is being created | Supabase | Encrypted with `STORE_ENCRYPTION_KEY` before writing |
| Quotes, chain questions and withdrawal reviews waiting for the user | Supabase | Encrypted, single use, expiring |
| Locks (account creation, signing) | Supabase | Expire if the holder stops |
| Trading policy and wallet link | [Registry on Base](contracts/README.md) when configured; else the policy is kept in Supabase | On-chain records are public |
| Session and sign-in state | Signed browser cookies | `SESSION_SECRET` |

| Setup step | Command or action |
| --- | --- |
| 1. Set the variables | `SUPABASE_DATABASE_URL` (the **Transaction pooler** string, `postgresql://…:6543/postgres`, not the `https://….supabase.co` URL), `STORE_ENCRYPTION_KEY` and `SESSION_SECRET` |
| 2. Create the tables | `cd app && npm run db:setup` |
| 3. Only with earlier `.data/` accounts | `npm run db:migrate` |

Back up `STORE_ENCRYPTION_KEY` and the database: without both, signer keys cannot be recovered. See [app/README.md](app/README.md#storage) for the tables, locks and limits.

## How True Markets is used

True Markets is the trading and market-data platform behind the app. The [Gateway API](https://docs.truemarkets.co/gateway) gives each chat user an account with a Solana and an EVM wallet, quotes and executes their market orders, and reports balances and portfolio. The Market Data API supplies the prices. NEAR AI only turns a prompt into a command: every True Markets call is made by the Next.js server, so the LLM never receives API credentials or signer keys.

| App feature | True Markets API | Endpoints | Access |
| --- | --- | --- | --- |
| API sign-in | Auth | `POST /v1/auth/api-key/token` | Organization API key |
| Create the True Markets wallet (after **Connect Wallet**) | Account | `GET` and `POST /v1/account/organizations/{org}/users` | Org token |
| **Deposit funds** | Gateway | `GET /v1/gateway/assets`; the deposit itself is an on-chain transfer sent by the browser wallet | Public |
| **Withdraw** | Gateway | `GET /v1/gateway/balances`, `POST /v1/gateway/transfers`, `POST /v1/gateway/transfers/{id}/execute`, `GET /v1/gateway/transfers/{id}` | Org token; execution also needs the user's signature |
| Asset list, logos, token supply | Gateway | `GET /v1/gateway/assets` | Public |
| Size and value orders ([order sizing](#order-sizing-and-venue)) | Gateway | `POST /v1/gateway/quotes` | Org token, on behalf of the user |
| Quote (step 3) | Gateway | `POST /v1/gateway/orders` with `venue: "defi"` | Org token, on behalf of the user |
| Sign and settle (steps 4-5) | Gateway | `POST /v1/gateway/orders/{id}/execute`, `GET /v1/gateway/orders/{id}`, `GET /v1/gateway/organizations/{org}/transactions` | Org token; execution also needs the user's signature |
| Order history | Gateway | `GET /v1/gateway/orders/{id}` for orders that have not settled | Org token, on behalf of the user |
| Balances and portfolio | Gateway | `GET /v1/gateway/balances`, `GET /v1/gateway/portfolio` | Org token, on behalf of the user |
| Price chart and agent `price` command | Market Data | `GET /v1/defi/market/prices/candles` | Public |
| 24-hour usage for the [trading policy](#trading-policy) | Gateway | `GET /v1/gateway/orders` | Org token, on behalf of the user |
| Ticker tape, asset picker, Discover, latest quotes | Market Data | `GET /v1/defi/market/prices/history/batch` | Public |

Without `TM_ORGANIZATION_ID`, `TM_API_KEY_ID` and `TM_API_PRIVATE_KEY`, prices, Discover and wallet sign-in still work, the header shows **Trading unavailable**, and no account can be created. The app uses the production API; the True Markets UAT sandbox is refused. The Gateway's order and transaction responses have not yet been verified against live credentials. See [app/README.md](app/README.md#how-true-markets-is-used) for authentication, signing and the code behind each endpoint.

## Choosing a chain

Every buy or sell in the chat runs on a mainnet chain you chose:

| You type | The Agent |
| --- | --- |
| `Buy $50 of AAPLC on Base` or `… on chain ID 8453` | Quotes on that chain |
| `Buy $50 of SPY` | Asks which chain and shows a button for each chain that lists the ticker and that your [policy](#trading-policy) allows. Click one, or reply with a name (`Robinhood`) or chain ID (`4663`) |
| Two chains, or one that does not list the ticker | Asks again with the chains that do |
| A chain your [policy](#trading-policy) excludes | Says so and offers the allowed ones |
| A test network (`on Base Sepolia`, `on devnet`) | Refuses it and asks for a mainnet chain. It is never read as the mainnet of the same name |
| A share listed only under issuer symbols (`Buy $50 of AAPL`) | Names the listed symbols (such as `AAPLC` on Base, `AAPLX` on Solana) and waits for a new order |

Nothing is ordered until you answer, and the quote still needs **Sign**. See [app/README.md](app/README.md#chain-selection) for how it works.

## Order sizing and venue

The app places **on-chain spot market orders** only. The Gateway sizes a buy in dollars and a sell in tokens, so the app converts the other two forms with a Gateway quote and shows both figures before you sign. Every form except a dollar buy is priced with that quote first, requested on behalf of your True Markets user ([why](app/README.md#which-calls-name-the-user)).

| You type | Gateway quote first | Sent to the Gateway | Quote card shows | Counted against dollar limits |
| --- | --- | --- | --- | --- |
| `Buy $50 of SPY` | No | $50 | `$50.00` | $50 |
| `Buy 2 shares of NVDA` | Yes | The quoted dollar amount | `$360.00 (≈ 2 shares)` | The quoted amount |
| `Sell $25 of TSLA` | Yes | The quoted number of shares | `0.0625 shares (≈ $25.00)` | $25 or the quoted amount, whichever is higher |
| `Sell 2 shares of TSLA` | Yes | 2 shares | `2 shares (≈ $800.00)` | The quoted amount |

The figures are examples. Orders are sent with `venue: "defi"`: the Gateway's default, `smart`, may route an order to its exchange, which can execute it without a signature. Exchange (CeFi) listings and perpetuals are not traded.

### Swaps

There are **no swaps**: every order trades one asset against dollars. To move from one stock to another, send two orders.

| You type | In the chat |
| --- | --- |
| `Sell 2 shares of NVDAC for TSLA`, `Swap NVDAC into TSLA` | No trade. The reply gives the two orders, using the listed symbols |
| `Sell $0.0003 of NVIDIA for TSLA on Base` | The same, and it says that $0.0003 is below the $0.01 minimum and asks whether you meant shares |
| `Sell 2 shares of NVDAC for USDC` | An ordinary sell |

| Order | Send, for example | Then |
| --- | --- | --- |
| 1 Sell | `Sell 0.0003 shares of NVDAC on Base` | **Sign** the quote, and wait until the order is complete |
| 2 Buy | `Buy $AMOUNT of TSLAC on Base` | Replace `AMOUNT` with the dollars to spend (at least $0.01), then **Sign** |

Use the listed symbol. On 2026-11-27 `TSLA` alone was the Robinhood Chain listing, and Tesla on Base was `TSLAC`. See [app/README.md](app/README.md#swaps) for the reply rules and limits.

## Trading policy

**Policy** in the left menu lets each user set the rules the Agent must follow for their orders. The terms are the Gateway's own. The [chat stays locked](#chat-lock) until a policy is saved.

| Setting | What you choose | Default |
| --- | --- | --- |
| Agent trading | On, or paused (no quotes, no signing) | On |
| Max per order (USD) | An amount up to the server's `MAX_ORDER_USD` | No limit of your own |
| Max per 24 hours (USD) | Total value of orders in your True Markets history | No limit |
| Max orders per 24 hours | 1 to 100 | No limit |
| Sides | Buy, Sell | Both |
| Asset classes | Stocks (ETFs included). The page does not offer Crypto, so a policy saved there does not allow it | Stocks |
| Allowed tickers | Up to 50. `AAPL` also covers `AAPLC`, `AAPLX`, `AAPLON` | Any |
| Blocked tickers | Up to 50; wins over the allowed list | None |
| Chains | Any, or a selection of Solana, Base, Robinhood, Hypercore Spot | Any |

### Where it is stored

| Setup | Saving | Read from | Who can change it |
| --- | --- | --- | --- |
| [Registry](contracts/README.md) deployed and configured | The connected wallet sends `setPolicy()` on Base and pays the fee. The wallet must be [linked](#wallets-deposits--withdrawals) first | The contract, for your connected wallet and True Markets wallet | Only the connected wallet |
| No registry (not configured, or no contract at the address) | Saved by the app server | Supabase (`tm_app.users`) | Anyone holding the session cookie, or with write access to the database |

An on-chain policy is **public and permanent**. Until you save one, a policy already kept on the server stays in force. If Base cannot be read, orders are refused.

### When it applies

| When | What happens |
| --- | --- |
| Before any rule | The [wallet link](#wallet-link-required-to-trade) is checked first, when the registry is on |
| **Check** and **Quote** | An order that breaks a rule is refused with the reason, and no order is created. The chain question offers only allowed chains |
| **Sign** | Read and checked again, with the latest policy and order history. A refused quote is discarded |
| Agent and CLI | The same rules apply to chat, `tmcli` and the HTTP endpoint. The Agent can read the policy (`policy` command) but has no command to change it |

The defaults add no restriction beyond the app's built-in checks, and can be saved as they are. True Markets has no policy API in its published specs, so the app enforces these rules. See [app/README.md](app/README.md#trading-policy) for how they are stored and counted.

## Wallets, deposits & withdrawals

1. **Connect Wallet** lists the browser wallets that announce themselves through [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963). The chosen wallet signs a [Sign-In with Ethereum](https://eips.ethereum.org/EIPS/eip-4361) message; no transaction is sent.
2. **Create True Markets wallet** creates a Gateway user with a Solana and an EVM wallet, linked to that address.
3. **Link on Base.** The connected wallet is then asked to confirm one Base mainnet transaction that records the link in the [wallet registry](contracts/README.md) and pays its fee in ETH. The record is public and permanent. Rejecting it keeps the account, but [no order can be placed](#wallet-link-required-to-trade); **Link on Base** in the chat, the account menu or on the Policy page does it later. A [trading policy](#trading-policy) can be saved on Base only for a linked wallet. This step is off until the app is configured with the [deployed contract](#deployed-contract).
4. **Deposit funds** sends a stablecoin or native ETH from the browser wallet to the True Markets EVM wallet. **Withdraw** sends a balance back to the browser wallet, after a review step.

See [app/README.md](app/README.md#wallet-sign-in-deposits-and-withdrawals) for details and limits.

### Wallet link required to trade

With the registry on, an order needs the link of step 3 recorded on Base. The chat screen and the server both check it.

| Action while not linked | Result |
| --- | --- |
| Type in the chat | Disabled |
| Quote (chat, `tmcli` or HTTP) | Refused with the reason; no order is created |
| **Sign** / `confirm` | Refused; the quote is discarded and nothing is executed |
| Cancel a quote, read balances, prices or orders from `tmcli` or HTTP | Allowed |
| Deposit or withdraw | Allowed |

If Base cannot be read, quotes and signatures are refused. Without a registry, no link is required.

### Chat lock

The chat takes a prompt only after these checks pass, in order.

| # | Check | Applies | Passes when |
| --- | --- | --- | --- |
| 1 | Wallet link on Base | With the registry on | The link of step 3 is recorded |
| 2 | [Trading policy](#trading-policy) | Every account | A policy is saved: on Base, or on the app server |

| State | Chat | What the user sees in the chat |
| --- | --- | --- |
| Link being checked | Locked | **Checking your wallet link on Base…** |
| Not linked, or a different record | Locked | A message asking to link the wallets, with the link status and, if not linked, **Link on Base** |
| Link could not be checked | Locked | The reason and **Retry** |
| Policy being checked | Locked | **Checking your trading policy…** |
| No policy saved | Locked | **Set your trading policy first**, with **Go to the Policy page** and **Check again** |
| Policy could not be checked | Locked | The reason and **Retry** |
| Both checks pass | Open | The prompt box |

The server also [checks the link](#wallet-link-required-to-trade) at quote and at Sign. A saved policy is required by the chat screen only: the server, `tmcli` and the HTTP endpoints apply the defaults when there is none ([details](app/README.md#where-the-link-is-checked)).

## Deploy on Vercel

Set the project's **Root Directory** to `app` and add the environment variables in the Vercel dashboard (local `.env` files are not deployed), then redeploy. Create the tables first ([Storage](#storage)).

| Variable | On Vercel |
| --- | --- |
| `SUPABASE_DATABASE_URL` | Required: the transaction pooler string (port 6543) |
| `STORE_ENCRYPTION_KEY` | Required: the same value used for this database anywhere else |
| `SESSION_SECRET` | Required (`openssl rand -hex 32`) |
| `APP_ORIGIN` | Not needed on Vercel's own production, branch and deployment addresses. Set it for any other address |
| `TM_*`, `NEAR_AI_*`, `MAX_ORDER_USD`, `WALLET_REGISTRY_*`, `BASE_RPC_URL` | As locally |

The storage has been tested locally, not yet on a live Vercel deployment or Supabase project. See [app/README.md](app/README.md#deploy-on-vercel) for details.

## Layout

| Path | Contents |
| --- | --- |
| [app/](app/) | Next.js project (UI, internal agent in `src/app/api/agent`, Gateway client); see [app/README.md](app/README.md) |
| [app/src/app/api/agent/agent-skills/](app/src/app/api/agent/agent-skills/) | Agent Skill (`SKILL.md`, `references/`) and the `tmcli` CLI (`scripts/cli`) |
| [app/db/](app/db/) | Database tables (`schema.sql`), setup and migration scripts |
| [contracts/](contracts/) | Foundry project: `TrueMarketsWalletRegistry` (wallet links and trading policies), its tests and deploy script ([contracts/README.md](contracts/README.md)) |
| [docs/architecture.svg](docs/architecture.svg) | Architecture diagram |
| `scripts/` | Reserved (currently empty) |

## Logos, news & asset details

Clicking the asset (top left of the chart) opens **Select Asset**: every Stock and ETF with logo, name, price and daily change, searchable by ticker or name. Labels at the top narrow the list by asset type (**Stock** or **ETF**) and by network (those the catalog lists, such as Base or Solana); the two filters combine and apply to your holdings too. The selected asset's label carries a **Stock** or **ETF** tag; the catalog has no ETF flag, so funds are recognised by name (in `catalog.ts`, shared with Discover). The news panel and the **About** card follow the selected ticker (side by side below the chart, news on the left; they stack when the pane is narrow). Logos, news and company details are fetched from live sources. ETF summaries are built into the app.

**Logos.** True Markets supplies the image links; third parties host the image files.

1. [catalog.ts](app/src/app/api/truemarkets/catalog.ts) reads the asset catalog (`GET /v1/gateway/assets`, no API key), keeps Stocks and ETFs (one entry per symbol across chains) and picks a name and `icon` URL for each. [`/api/tickers`](app/src/app/api/tickers/route.ts) returns them.
2. [AssetLogo.tsx](app/src/components/AssetLogo.tsx) loads each image in the browser from that URL.

**News.** True Markets has no news API that we found, so headlines come from the public Yahoo Finance RSS feed.

1. [NewsPanel.tsx](app/src/components/NewsPanel.tsx) calls [`/api/news?symbol=AAPL`](app/src/app/api/news/route.ts) when a ticker is selected. Tokenized listings such as `AAPLX` are looked up by the underlying ticker.
2. [yahoo.ts](app/src/app/api/news/yahoo.ts) fetches `https://feeds.finance.yahoo.com/rss/2.0/headline?s=AAPL` server-side, puts stories naming the ticker or company first and keeps up to 12. Some may be general market stories.
3. Each headline shows the title, summary, article domain and age, and opens in a new tab.

**Ticker tape.** The header scrolls the logo, price and daily change of every selectable asset ([TickerTape.tsx](app/src/components/TickerTape.tsx)). Click one to open it. It pauses on hover or keyboard focus, and does not scroll by itself when the system asks for reduced motion. Only a window of the list is rendered; prices are fetched just ahead of it from `/api/quotes` and refreshed every minute. Tickers without a price are skipped.

**Asset details.** [`/api/profile?symbol=AAPL`](app/src/app/api/profile/route.ts) returns a short description and key facts, from the first of these that has them:

1. [etfs.ts](app/src/app/api/profile/etfs.ts): built-in summaries for SPY, QQQ, VOO, IWM and GLD (issuer, what it tracks, launch year).
2. [wikimedia.ts](app/src/app/api/profile/wikimedia.ts): the Wikipedia summary, plus CEO, founding year, headquarters, industry and website from Wikidata. Facts are community-maintained and may lag. Tickers other than AAPL, AMZN, ANT, GOOGL, META, MSFT, NVDA, SPCX and TSLA are looked up through the Wikidata query service, which rate-limits heavily.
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

[Discover.tsx](app/src/components/Discover.tsx) calls [`/api/markets`](app/src/app/api/markets/route.ts), which joins the asset catalog with one week of daily closes from the Market Data API (`/v1/defi/market/prices/history/batch`, no key) in [markets.ts](app/src/app/api/truemarkets/markets.ts) and caches the result for one minute.

- **Price** and **Daily Change** are the latest daily close and its change from the previous one. Tickers without a series show a dash and sort last.
- **Token Value** is the priced token listing's circulating supply × price. It is not the company's market capitalisation.
- **ETFs** are identified by listing name, because the catalog has no ETF flag, so a few may be listed as stocks.

## Portfolio page

**Portfolio** in the left menu shows the account's value and 24-hour change, a value chart (1W / 1M / All), an overview of Cash / Stocks / ETFs with unrealized and realized profit and loss, and two tabs: **Balances** (quantity, price, daily change, value, allocation; **Hide Dust** hides other tokens under $1; cash, stocks and ETFs are always shown) and **Order History**. Selecting a stock or ETF row opens it on **Trade**.

[Portfolio.tsx](app/src/components/Portfolio.tsx) calls [`/api/portfolio`](app/src/app/api/portfolio/route.ts), built by [portfolio.ts](app/src/app/api/truemarkets/portfolio.ts). Balances, valuations and profit and loss come from the Gateway (`GET /v1/gateway/portfolio`), without test network balances. The chart values today's holdings at past daily closes, so it is not the account's actual history. If the call fails, plain balances are shown at public market prices. This path has been tested only against a stand-in Gateway.

## History page

**History** in the left menu (also the Portfolio page's **Order History** tab) lists the orders placed from this app: time, side, asset, amount, network, status and **transaction hash**.

- The hash is the `tx_hash` the Gateway reports for the order, and links to its `explorer_url`, or to the chain's mainnet explorer. The app never generates a hash.
- Orders that have not settled are checked again each time the page loads and every minute, for up to 7 days ([orders.ts](app/src/app/api/truemarkets/orders.ts)).
- Exchange (CeFi) orders have no on-chain transaction, and the page says so.
- The latest 100 orders are listed. Deposits and withdrawals are not.

## Supported chains & block explorers

| Chain | Family | Chain ID | Chain name | Orders | Block explorer |
|---|---|---|---|---|---|
| Base | EVM | 8453 | `base` | Yes | [basescan.org](https://basescan.org) |
| Robinhood Chain | EVM | 4663 | `robinhood` | Yes | [robinhoodchain.blockscout.com](https://robinhoodchain.blockscout.com) |
| Solana | Solana | — | `solana` | Yes | [solscan.io](https://solscan.io) |
| Hypercore Spot | Hyperliquid | — | `hypercore-spot` | Yes | The Gateway's `explorer_url` |
| Arbitrum | EVM | 42161 | `arbitrum` | No | [arbiscan.io](https://arbiscan.io) |
| Ethereum | EVM | 1 | `ethereum` | No | [etherscan.io](https://etherscan.io) |
| Optimism | EVM | 10 | `optimism` | No | [optimistic.etherscan.io](https://optimistic.etherscan.io) |
| Polygon | EVM | 137 | `polygon` | No | [polygonscan.com](https://polygonscan.com) |

Mainnets only. **Orders** follows the Gateway's list of spot chains; the other chains are used for deposits, withdrawals and explorer links where the catalog lists them. In a prompt, give a chain by name (`on Base`) or, for EVM chains, by chain ID (`on chain ID 8453`); names are matched case-insensitively. The tradable chains are those the Gateway catalog lists for the ticker, mostly Solana, Robinhood Chain and Base today. A link uses the Gateway's `explorer_url` first, which also covers chains outside this table; without one, an unlisted chain's hash is shown without a link. Each user gets a Solana and an EVM wallet.

## Quick start

```bash
cd app && cp .env.example .env.local && npm install
# fill in SUPABASE_DATABASE_URL, STORE_ENCRYPTION_KEY and SESSION_SECRET in .env.local
npm run db:setup && npm run dev
```

Set `TM_ORGANIZATION_ID`, `TM_API_KEY_ID` and `TM_API_PRIVATE_KEY` (an organization API key from the True Markets dashboard) before trading, and `NEAR_AI_API_KEY` for the LLM. The key file's `private_key` object can be pasted into `TM_API_PRIVATE_KEY` as it is, in single quotes ([API key setup](app/README.md#api-key-setup)). To store policies on Base, set the [deployed registry's address](#deployed-contract), or [deploy your own](contracts/README.md#deploy-to-base-mainnet). See [app/README.md](app/README.md) for configuration and security notes.

# DEMO Video

- https://youtu.be/ZQokK7X_bIQ

