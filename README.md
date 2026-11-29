# Agentic Trading using True Markets

## Introduction

- This is an agentic trading app on top of [True Markets Gateway API](https://docs.truemarkets.co/gateway) and AI Agent using [NEAR AI](https://docs.near.ai).

- For this agentic trading app, a dedicated AI Trading Agent has been implemented for dealing with a buy/sell order stocks and ETF based on user's prompt (in the chatbox).

- **Reducing the complexity for average users** to execute a buy/sell order of stocks and ETFs - thanks to the dedicated AI Trading Agent and True Markets's Gateway API:
   - This agentic trading app is particularly for average users (incl. Web2 users).  

   - Historically, crypto wallet based buy/sell order(transaction) process is pretty much complex for average users.
  
   - That's why the dedicated AI Trading Agent comes in. the dedicated AI Trading Agent support a buy/sell order of stocks and ETFs, which is complex process for average users, on behalf of those users at 24/7 based on what a user prompt in the chat box.

   - True Markets's Gateway API makes agentic trading smoother without frictions.

<br>

- **Keep confidentiality for user's privacy** - thanks to [NEAR AI](https://docs.near.ai):
   - User's prompt for the dedicated AI Trading Agent can be sent to a LLM via Near AI **without** revealing a user's sensitive informations (e.g., user's identity relevant informations like who is prompted, where a prompt is coming from, etc)
   
<br>

- **Policy can be applied to the dedicated AI Trading Agent** - thanks to a feature of policy setting: 
   - User can set/configure a policy for the dedicated AI Trading Agent from the `Policy` page - so that a user can control the actions of the dedicated AI Trading Agent (e.g., spending limit for a maximum order amount, daily limit, networks to be transacted on) to reduce a risk of unexpected action of the dedicated AI Trading Agent.


| Document | Contents |
| --- | --- |
| This README | What the app does and how to use it |
| [app/README.md](app/README.md) | Developer reference: setup, storage, deployment, True Markets integration, security |
| [contracts/README.md](contracts/README.md) | `TrueMarketsWalletRegistry`: contract, tests, deployment |
| [agent-skills/README.md](app/src/app/api/agent/agent-skills/README.md) | The Agent Skill and the [`tmcli`](app/src/app/api/agent/agent-skills/scripts/cli/README.md) CLI |

## How it works

**Setup, once per wallet**

| # | Step | Result |
| --- | --- | --- |
| 1 | **Connect Wallet** and sign in | A session for that wallet. No transaction |
| 2 | **Create True Markets wallet** | A Gateway user with a Solana and an EVM wallet |
| 3 | Confirm one Base transaction ([registry](contracts/README.md) configured) | The [link between the wallets](#wallets-funds-and-the-chat-lock) is recorded on Base |
| 4 | Save a [trading policy](#trading-policy) on the **Policy** page | The [chat unlocks](#wallets-funds-and-the-chat-lock) |
| 5 | **Deposit funds** | The True Markets wallet can trade |

**Every order**, each step shown live in the chat

| Step | What happens |
| --- | --- |
| 1 **Read** | NEAR AI, which has read the agent skill, turns the prompt into a `tmcli trade` command |
| 2 **Check** | Risk limits, wallet link, trading policy, catalog and chain. If the prompt names [no chain](#choosing-a-chain), the Agent asks |
| 3 **Quote** | An on-chain Gateway order, not yet executed, with **Sign** / **Cancel** |
| 4 **Sign** | The user clicks a button. The LLM cannot |
| 5 **Settle** | Link and policy are checked again, then the server signs and executes. A result table shows the transaction hash, linked to its block explorer |

## Architecture

<p align="center">
  <img src="docs/architecture.svg" alt="Architecture diagram: browser UI, Next.js server, NEAR AI Cloud, True Markets APIs, the wallet registry on Base, Supabase and public data sources" width="980">
</p>

| Layer | Role |
| --- | --- |
| Browser (Next.js UI) | **Policy**, **Trade** (price chart, news, chat), **Discover**, **Portfolio** and **History**; wallet sign-in, total balance, deposits and withdrawals |
| Next.js server | Route handlers, sign-in, the True Markets client and all policy checks. Writes no files: its state is in the database |
| Internal agent | NEAR AI reads `SKILL.md` and drives the platform with `tmcli` commands, reading each result (up to 6 turns, 4,096 output tokens each) before replying |
| Agent Skill + `tmcli` | [Agent Skill](https://agentskills.io) and CLI, also callable from a terminal or an external agent |
| NEAR AI Cloud | Confidential (TEE), OpenAI-compatible inference |
| True Markets | Accounts and wallets, assets, quotes, orders, execution, balances and market data ([details](#how-true-markets-is-used)) |
| Wallet registry (Base) | [Solidity contract](contracts/README.md) recording a connected wallet's True Markets wallets and trading policy |
| Supabase PostgreSQL | Accounts, encrypted signer keys, orders, pending quotes and locks ([details](app/README.md#storage)) |
| Public data sources | Yahoo Finance RSS (news), Wikipedia and Wikidata (company details), image hosts named in the catalog (logos) |

## Deployed contract

| Contract | Network | Chain ID | Address (BaseScan) |
| --- | --- | --- | --- |
| [`TrueMarketsWalletRegistry`](contracts/README.md) | Base mainnet | 8453 | [`0x8bbf5d5bD4E0AFEC1dDf8F5e6b4146E0Ff196083`](https://basescan.org/address/0x8bbf5d5bD4E0AFEC1dDf8F5e6b4146E0Ff196083#code) |

The app uses it once `WALLET_REGISTRY_ADDRESS` is set to this address; new wallet links also need the attestor key ([setup](contracts/README.md#deploy-to-base-mainnet), step 5).

## How True Markets is used

True Markets is the trading and market-data platform behind the app. Every True Markets call that needs credentials is made by the Next.js server, so the LLM never receives API credentials or signer keys.

| App feature | True Markets API |
| --- | --- |
| API sign-in with the organization key | Auth |
| **Create True Markets wallet** | Account |
| Asset list, logos, token supply, deposit assets | Gateway (public) |
| Order sizing, quote, sign and settle | Gateway: quotes, orders, execute, transactions |
| **Withdraw** | Gateway: transfers |
| Balances, portfolio, order history, 24-hour policy usage | Gateway |
| Price chart, ticker tape, asset picker, Discover, agent `price` command | Market Data (public) |

Without `TM_ORGANIZATION_ID`, `TM_API_KEY_ID` and `TM_API_PRIVATE_KEY`, prices, Discover and wallet sign-in still work, the header shows **Trading unavailable**, and no account can be created. The app uses the production API; the True Markets UAT sandbox is refused. The Gateway's order and transaction responses have not been verified against live credentials.

Endpoints, authentication and signing: [app/README.md](app/README.md#how-true-markets-is-used).

## Choosing a chain

Every buy or sell in the chat runs on a mainnet chain you chose:

| You type | The Agent |
| --- | --- |
| `Buy $50 of AAPLC on Base` or `… on chain ID 8453` | Quotes on that chain |
| `Buy $50 of SPY` | Asks which chain, with a button for each chain that lists the ticker and that your [policy](#trading-policy) allows. Click one, or reply with a name (`Robinhood`) or chain ID (`4663`) |
| Two chains, or one that does not list the ticker | Asks again with the chains that do |
| A chain your policy excludes | Says so and offers the allowed ones |
| A test network (`on Base Sepolia`, `on devnet`) | Refuses it and asks for a mainnet chain. It is never read as the mainnet of the same name |
| A share listed only under issuer symbols (`Buy $50 of AAPL`) | Names the listed symbols (such as `AAPLC` on Base, `AAPLX` on Solana) and waits for a new order |

Nothing is ordered until you answer, and the quote still needs **Sign**. How it works: [app/README.md](app/README.md#chain-selection).

## Order sizing and swaps

The app places **on-chain spot market orders** only. The Gateway sizes a buy in dollars and a sell in tokens, so the app converts the other two forms with a Gateway quote and shows both figures before you sign.

| You type | Gateway quote first | Sent to the Gateway | Quote card shows | Counted against dollar limits |
| --- | --- | --- | --- | --- |
| `Buy $50 of SPY` | No | $50 | `$50.00` | $50 |
| `Buy 2 shares of NVDA` | Yes | The quoted dollar amount | `$360.00 (≈ 2 shares)` | The quoted amount |
| `Sell $25 of TSLA` | Yes | The quoted number of shares | `0.0625 shares (≈ $25.00)` | $25 or the quoted amount, whichever is higher |
| `Sell 2 shares of TSLA` | Yes | 2 shares | `2 shares (≈ $800.00)` | The quoted amount |

The figures are examples. Orders are sent with `venue: "defi"`: the Gateway's default, `smart`, may route an order to its exchange, which can execute it without a signature. Exchange (CeFi) listings and perpetuals are not traded.

There are **no swaps**: every order trades one asset against dollars. Asked to `Swap NVDAC into TSLA`, the Agent places no trade and replies with the two orders to send:

| Order | Send, for example | Then |
| --- | --- | --- |
| 1 Sell | `Sell 0.0003 shares of NVDAC on Base` | **Sign** the quote, and wait until the order is complete |
| 2 Buy | `Buy $AMOUNT of TSLAC on Base` | Replace `AMOUNT` with the dollars to spend (at least $0.01), then **Sign** |

Use the listed symbol: a plain order for `TSLA` is not redirected to `TSLAC`. Reply rules and listed symbols: [app/README.md](app/README.md#swaps).

## Trading policy

**Policy** in the left menu sets the rules the Agent must follow for your orders, in the Gateway's own terms.

| Setting | What you choose | Default |
| --- | --- | --- |
| Agent trading | On, or paused (no quotes, no signing) | On |
| Max per order (USD) | An amount up to the server's `MAX_ORDER_USD` | No limit of your own |
| Max per 24 hours (USD) | Total value of orders in your True Markets history | No limit |
| Max orders per 24 hours | 1 to 100 | No limit |
| Sides | Buy, Sell | Both |
| Asset classes | Stocks (ETFs included). The page does not offer Crypto, so a policy saved there does not allow it | Stocks and crypto until you save one |
| Allowed tickers | Up to 50. `AAPL` also covers `AAPLC`, `AAPLX`, `AAPLON` | Any |
| Blocked tickers | Up to 50; wins over the allowed list | None |
| Chains | Any, or a selection of Solana, Base, Robinhood, Hypercore Spot | Any |

| Topic | Behaviour |
| --- | --- |
| Where it is saved | With the [registry](contracts/README.md): your connected wallet sends `setPolicy()` on Base, pays the fee, and the wallet must be linked. The record is **public and permanent**. Without it: in the app's database |
| When it applies | At the quote and again at **Sign**, for chat, `tmcli` and HTTP alike. If Base cannot be read, orders are refused |
| Who can change it | The Agent can read it but has no command to change it |
| Enforced by | This app. True Markets has no policy API in its published specs |

Storage, enforcement and 24-hour counting: [app/README.md](app/README.md#trading-policy).

## Wallets, funds and the chat lock

| Topic | Behaviour |
| --- | --- |
| Sign-in | Wallets that announce themselves through [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963) sign a [Sign-In with Ethereum](https://eips.ethereum.org/EIPS/eip-4361) message |
| Wallet link | One Base transaction, paid in ETH by the connected wallet. The record is public and permanent. Rejecting it keeps the account; **Link on Base** in the chat, the account menu or the Policy page does it later |
| Without the link (registry on) | No quote or signature, from the chat, `tmcli` or HTTP. Deposits, withdrawals and read-only commands still work |
| Chat lock | The prompt box opens once the wallet is linked (registry on) **and** a policy is saved. Until then the chat says what to do. The server enforces the link; the saved-policy requirement is the chat screen's only ([details](app/README.md#chat-lock)) |
| Funds | **Deposit funds** sends a stablecoin or native ETH from the browser wallet to the True Markets EVM wallet. **Withdraw** sends a balance back to it, after a review step ([limits](app/README.md#deposit-and-withdraw)) |
| Total balance | The USD value of the True Markets wallets, in the top bar and in the account menu |

## Pages

| Page | What you see |
| --- | --- |
| **Trade** | Price chart (1h, 24h, Week, Month, Year), news and an **About** card for the selected asset, and the chat. The asset name opens **Select Asset**: your holdings and all stocks and ETFs, searchable and filterable by type and network ([details](app/README.md#market-pages-and-data-sources)) |
| **Discover** | Every stock and ETF with price, daily change, token value and a 7-day trend; search, filters, favorites ([details](app/README.md#discover-page)) |
| **Portfolio** | Value and 24-hour change, a value chart, Cash / Stocks / ETFs overview with profit and loss, **Balances** and **Order History** ([details](app/README.md#portfolio-page)) |
| **History** | Orders placed from this app, with status and the Gateway's transaction hash ([details](app/README.md#history-page)) |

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

Mainnets only. **Orders** follows the Gateway's list of spot chains; the other chains are used for deposits, withdrawals and explorer links where the catalog lists them. The chains you can trade a ticker on are those the Gateway catalog lists for it, mostly Solana, Robinhood Chain and Base. A transaction link is the Gateway's `explorer_url`, or else the explorer above; without either, the hash is shown without a link.

## Quick start

```bash
cd app && cp .env.example .env.local && npm install
# fill in SUPABASE_DATABASE_URL, STORE_ENCRYPTION_KEY and SESSION_SECRET in .env.local
npm run db:setup && npm run dev      # http://localhost:3000
```

| To | Set | Details |
| --- | --- | --- |
| Create accounts and trade | `TM_ORGANIZATION_ID`, `TM_API_KEY_ID`, `TM_API_PRIVATE_KEY` (organization API key) | [API key setup](app/README.md#api-key-setup) |
| Use the LLM | `NEAR_AI_API_KEY` | [Run](app/README.md#run) |
| Link wallets and store policies on Base | `WALLET_REGISTRY_ADDRESS`, `WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY` | [Use](#deployed-contract) or [deploy](contracts/README.md#deploy-to-base-mainnet) a registry |
| Host the app | Project root directory `app` | [Deploy on Vercel](app/README.md#deploy-on-vercel) |

## Repository layout

| Path | Contents |
| --- | --- |
| [app/](app/) | Next.js project: UI, route handlers, internal agent, True Markets client |
| [app/src/app/api/agent/agent-skills/](app/src/app/api/agent/agent-skills/) | Agent Skill (`SKILL.md`, `references/`) and the `tmcli` CLI (`scripts/cli`) |
| [app/db/](app/db/) | Database tables (`schema.sql`), setup and migration scripts |
| [contracts/](contracts/) | Foundry project: the registry contract, its tests and deploy script |
| [docs/architecture.svg](docs/architecture.svg) | Architecture diagram |

## Demo video

- https://youtu.be/ZQokK7X_bIQ
