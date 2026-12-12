# Agentic Stock Trading & Borrowing/Lending dApp

## Introduction

- This is an agentic trading app on top of True Markets's APIs (incl. [Gateway API](https://docs.truemarkets.co/gateway) and [Market Data API](https://docs.truemarkets.co/market-data/overview)) and AI Agent using [NEAR AI](https://docs.near.ai).

- For this agentic trading app, a dedicated AI Trading Agent has been implemented for dealing with a buy/sell order stocks and ETF based on user's prompt (in the chatbox).

- **Reducing the complexity for average users** to execute a buy/sell order of stocks and ETFs - thanks to the dedicated AI Trading Agent and True Markets's Gateway API:
   - This agentic trading app is particularly for average users (incl. Web2 users).  

   - Historically, crypto wallet based buy/sell order(transaction) process is pretty much complex for average users.
  
   - That's why the dedicated AI Trading Agent comes in. the dedicated AI Trading Agent support a buy/sell order of stocks and ETFs, which is complex process for average users, on behalf of those users at 24/7 based on what a user prompt in the chat box.

   - True Markets's [Gateway API](https://docs.truemarkets.co/gateway/) makes agentic trading smoother via the single API without frictions.

   - True Markets's [Market Data API](https://docs.truemarkets.co/market-data/overview) helps various asset class of stock & ETF token informations (e.g., Price, ticker, etc) via the single API without frictions.

<br>

- **Keep confidentiality for user's privacy** - thanks to [NEAR AI](https://docs.near.ai):
   - User's prompt for the dedicated AI Trading Agent can be sent to a LLM via Near AI **without** revealing a user's sensitive informations (e.g., user's identity relevant informations like who is prompted, where a prompt is coming from, etc)
   
<br>

- **Policy can be applied to the dedicated AI Trading Agent** - thanks to a feature of policy setting: 
   - User can set/configure a policy for the dedicated AI Trading Agent from the `Policy` page - so that a user can control the actions of the dedicated AI Trading Agent (e.g., spending limit for a maximum order amount, daily limit, networks to be transacted on) to reduce a risk of unexpected action of the dedicated AI Trading Agent.

<br>

- **The Agent asks instead of guessing** - when it cannot understand a prompt:
   - It asks in the chat box, with [options to click](#when-your-request-is-unclear) where it can. For example, "Withdraw funds" does not say whether the money is in the True Markets wallet or on Aave, so the Agent asks which.

<br>

- **Lend and borrow against bStocks** - thanks to [Aave V4](https://aave.com/docs/aave-v4/getting-started/typescript) and [Coinbase Tokenized Stocks](https://docs.base.org/sdks/tokenized-stocks/overview) (bStocks):
   - From the `Lending` page, the AI Trading Agent puts a bStock to work in **three flows**, each started by its own prompt in the chat box: **(1) move** it from the True Markets wallet to the connected wallet, **(2) lend** it to Aave V4 as collateral, **(3) borrow** USDC against it. It also repays USDC and withdraws collateral.
   - **The Agent asks before it takes a risk**: a borrow that comes close to liquidation, or anything it is unsure about, waits for your "yes" in the chat box.
   - **Base mainnet only**, because Aave V4 lists bStocks there only. A request on another chain, or for a stock that is not a bStock, is refused, and the Agent points to the bStocks the user holds on Base.
   - **Collateral first**: if a borrow has no (or too little) collateral behind it, the Agent asks the user what to deposit before it borrows anything.

<br>

## Table of contents

- [Introduction](#introduction)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Deployed contract](#deployed-contract)
- [How True Markets's API is used](#how-true-marketss-api-is-used)
- [How NEAR AI is used](#how-near-ai-is-used)
- [Choosing a chain](#choosing-a-chain)
- [When your request is unclear](#when-your-request-is-unclear)
- [Order sizing and swaps](#order-sizing-and-swaps)
- [Trading policy](#trading-policy)
- [Lending and borrowing](#lending-and-borrowing)
- [Wallets, funds and the chat lock](#wallets-funds-and-the-chat-lock)
- [Pages](#pages)
- [Supported chains & block explorers](#supported-chains--block-explorers)
- [Quick start](#quick-start)
- [Repository layout](#repository-layout)
- [Demo video](#demo-video)
  - [Agentic Stock Trading (using True Markets's gateway API)](https://youtu.be/ZQokK7X_bIQ)
  - [Agentic Stock-backed loan on AAVE v4's Coinbase Stock Market](https://youtu.be/oZddszWmubk)
- [Detailed docs of this project](#detailed-docs-of-this-project)
- [Reference](#reference)

<br>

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
| 1 **Read** | NEAR AI, which has read the agent skill, turns the prompt into a `tmcli trade` command. If the prompt is [unclear](#when-your-request-is-unclear), the AI Trading Agent asks |
| 2 **Check** | Risk limits, wallet link, trading policy, catalog and chain. If the prompt names [no chain](#choosing-a-chain), the AI Trading Agent asks |
| 3 **Quote** | An on-chain Gateway order, not yet executed, with **Sign** / **Cancel** |
| 4 **Sign** | The user clicks a button. The LLM cannot |
| 5 **Settle** | Link and policy are checked again, then the server signs and executes. A result table shows the transaction hash, linked to its block explorer |

## Architecture

<p align="center">
  <img src="docs/architecture.svg" alt="Architecture diagram: browser UI, Next.js server, NEAR AI Cloud, True Markets APIs, the wallet registry on Base, Aave V4 lending on Base, Supabase and public data sources" width="980">
</p>

| Layer | Role |
| --- | --- |
| Browser (Next.js UI) | **Policy**, **Trade** (price chart, news, chat), **Discover**, **Lending** (Aave V4 position and chat), **Portfolio** and **History**; wallet sign-in, total balance, deposits and withdrawals. The connected wallet sends the Aave transactions |
| Next.js server | Route handlers, sign-in, the True Markets client and all policy checks. Writes no files: its state is in the database |
| Internal AI Trading Agent | NEAR AI reads `SKILL.md` and drives the platform with `tmcli` commands, reading each result (up to 6 turns, 4,096 output tokens each) before replying. [Asks](#when-your-request-is-unclear), with options, when a request is unclear |
| Agent Skill + `tmcli` | [Agent Skill](https://agentskills.io) and CLI, also callable from a terminal or an external agent |
| NEAR AI Cloud | Confidential (TEE), OpenAI-compatible inference ([details](#how-near-ai-is-used)) |
| True Markets | Accounts and wallets, assets, quotes, orders, execution, balances and market data ([details](#how-true-marketss-api-is-used)) |
| Lending module | [`app/api/lending`](app/src/app/api/lending/): the `tmcli lend` command (move, lend, borrow, repay, withdraw), health-factor and Base-only checks, approval questions, and the Aave V4 client ([details](#lending-and-borrowing)) |
| Aave V4 (Base) | The ["Coinbase Stocks" market](https://pro.aave.com/explore/market/ODQ1Mzo6MHgxNzkwNURiMGU0QTM1MTQ0Njc1Mzk5NTZjMDg0MTgwNjE2QUU3QjhE): bStocks as collateral, USDC borrowed, through [`@aave/client`](https://aave.com/docs/aave-v4/getting-started/typescript) |
| Wallet registry (Base) | [Solidity contract](contracts/README.md) recording a connected wallet's True Markets wallets and trading policy |
| Supabase PostgreSQL | Accounts, encrypted signer keys, orders, lending history, pending quotes and locks ([details](app/README.md#storage)) |
| Public data sources | Yahoo Finance RSS (news), Wikipedia and Wikidata (company details), image hosts named in the catalog (logos) |

### User flow

From connecting a wallet to a settled order, with the wallet registry and NEAR AI configured:

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant B as Browser<br/>(UI + wallet)
  participant S as Next.js server<br/>(agent + tmcli)
  participant N as NEAR AI Cloud
  participant T as True Markets APIs
  participant R as Wallet registry<br/>(Base)

  Note over U,R: Setup, once per wallet

  U->>B: Connect Wallet
  B->>S: Request a sign-in message
  S-->>B: Sign-In with Ethereum message
  U->>B: Sign the message in the wallet
  B->>S: Signature
  S-->>B: Session cookie
  U->>B: Create True Markets wallet
  B->>S: POST /api/account
  S->>T: Create user, register signer public key
  T-->>S: Solana and EVM wallets
  S-->>B: Account
  B->>S: POST /api/registry
  S-->>B: link() transaction to send
  U->>B: Confirm in the wallet
  B->>R: link(), fee paid in ETH
  U->>B: Save a trading policy
  B->>S: POST /api/policy
  S-->>B: setPolicy() transaction to send
  U->>B: Confirm in the wallet
  B->>R: setPolicy(), fee paid in ETH
  B->>S: Check the link and the policy
  S->>R: Read the link and the policy
  S-->>B: Chat unlocked
  U->>B: Deposit funds
  B->>B: Send an on-chain transfer to the True Markets EVM wallet

  Note over U,R: Every order

  U->>B: Prompt, e.g. "Buy $50 of AAPLC on Base"
  B->>S: POST /api/agent
  S->>N: SKILL.md, command list and prompt
  N-->>S: tmcli trade command
  S->>R: Check the wallet link, read the policy
  S->>T: Read the order history (24-hour limits only)
  S->>T: Look up the asset in the catalog
  alt No single usable chain in the prompt
    S-->>B: Which chain?
    U->>B: Pick a chain
    B->>S: POST /api/agent with the chain (no LLM call)
    Note over S: Checks run again for that chain
  end
  opt Sell in dollars, or buy in shares
    S->>T: POST /v1/gateway/quotes
  end
  S->>T: POST /v1/gateway/orders
  T-->>S: Order and payloads to sign
  S-->>B: Quote with Sign / Cancel (expires in 2 minutes)

  alt Sign
    U->>B: Click Sign
    B->>S: POST /api/agent/confirm
    S->>R: Check the link and the policy again
    S->>S: Sign payloads with the user's signer key
    S->>T: POST /v1/gateway/orders/{id}/execute
    loop Until settled, up to 20 reads
      S->>T: GET /v1/gateway/orders/{id}
      T-->>S: Status and transaction hash
    end
    S-->>B: Result with block explorer link
  else Cancel
    U->>B: Click Cancel
    B->>S: POST /api/agent/confirm
    S-->>B: Nothing was executed
  end
```

A refused check stops the order, and the chat gets the reason. Not shown: after a `trade` command, NEAR AI reads its result and writes the chat reply, except when the app asked which chain.

## Deployed contract

| Contract | Purpose | Network | Chain ID | Address (BaseScan) |
| --- | --- | --- | --- | --- |
| [`TrueMarketsWalletRegistry`](contracts/README.md) | Records which True Markets wallets belong to a connected wallet, and the [trading policy](#trading-policy) that wallet sets for them. It holds no funds | Base mainnet | 8453 | [`0x8bbf5d5bD4E0AFEC1dDf8F5e6b4146E0Ff196083`](https://basescan.org/address/0x8bbf5d5bD4E0AFEC1dDf8F5e6b4146E0Ff196083#code) |

The app uses it once `WALLET_REGISTRY_ADDRESS` is set to this address; new wallet links also need the attestor key ([setup](contracts/README.md#deploy-to-base-mainnet), step 5).

## How True Markets's API is used

True Markets is the trading and market-data platform behind the app ([official docs](https://docs.truemarkets.co)). Every True Markets call that needs credentials is made by the Next.js server, so the LLM never receives API credentials or signer keys.

**APIs used**

| API | Purpose in this app | Organization API key | Reference |
| --- | --- | --- | --- |
| Auth | Turns the organization API key into an access token | Used to sign in | [Auth Service API](https://docs.truemarkets.co/api/auth/auth-service-api) |
| Account | Creates a True Markets user, with its wallets, for each connected wallet | Needed | [Account API](https://docs.truemarkets.co/api/account/true-markets-account-api) |
| Gateway | Asset catalog, quotes, orders, withdrawals, balances and portfolio | Needed, except for the asset catalog | [Trading REST](https://docs.truemarkets.co/api/gateway/trading-rest) |
| Market Data | Price history | Not needed | [Market Data Service API](https://docs.truemarkets.co/api/market-data/market-data-service-api) |

**Endpoints and where they are applied**

| API | Endpoint | Purpose | Applied in | Code |
| --- | --- | --- | --- | --- |
| Auth | `POST /v1/auth/api-key/token` | Exchange the signed API key for an access token | Every call that needs the key | [client.ts](app/src/app/api/truemarkets/client.ts) |
| Account | `GET /v1/account/organizations/{org}/users` | Check whether a user already exists for the wallet | **Create True Markets wallet** | [client.ts](app/src/app/api/truemarkets/client.ts) |
| Account | `POST /v1/account/organizations/{org}/users` | Create a user with a Solana and an EVM wallet, and register its signer public key | **Create True Markets wallet** | [client.ts](app/src/app/api/truemarkets/client.ts) |
| Gateway | `GET /v1/gateway/assets` | List assets with their chains, names, logos, descriptions and token supply | Chat orders, `assets` command, ticker tape, **Select Asset**, news, **About** card, **Discover**, **Portfolio**, **Deposit funds** | [client.ts](app/src/app/api/truemarkets/client.ts), [catalog.ts](app/src/app/api/truemarkets/catalog.ts), [markets.ts](app/src/app/api/truemarkets/markets.ts), [funds.ts](app/src/app/api/truemarkets/funds.ts) |
| Gateway | `POST /v1/gateway/quotes` | Convert between dollars and tokens, and value the order | Every [order](#order-sizing-and-swaps) except a buy in dollars | [commands.ts](app/src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| Gateway | `POST /v1/gateway/orders` | Create an on-chain market order and receive the payloads to sign | The quote in the chat, `trade` command | [commands.ts](app/src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| Gateway | `POST /v1/gateway/orders/{id}/execute` | Submit the signed order | **Sign** button, `confirm` command | [commands.ts](app/src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| Gateway | `GET /v1/gateway/orders/{id}` | Read an order's status and transaction hash | After **Sign**, **History**, `orders` and `order` commands | [commands.ts](app/src/app/api/agent/agent-skills/scripts/cli/commands.ts), [orders.ts](app/src/app/api/truemarkets/orders.ts) |
| Gateway | `GET /v1/gateway/orders` | List recent orders to count 24-hour usage | **Policy** page, 24-hour limits at the quote and at **Sign** | [usage.ts](app/src/app/api/policy/usage.ts) |
| Gateway | `GET /v1/gateway/organizations/{org}/transactions` | Find a transaction hash the order does not carry yet | After **Sign** (fallback) | [commands.ts](app/src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| Gateway | `POST /v1/gateway/transfers` | Create an unsigned send to the signed-in wallet | **Withdraw**: review step | [funds.ts](app/src/app/api/truemarkets/funds.ts) |
| Gateway | `POST /v1/gateway/transfers/{id}/execute` | Submit the signed send | **Withdraw**: confirm step | [funds.ts](app/src/app/api/truemarkets/funds.ts) |
| Gateway | `GET /v1/gateway/transfers/{id}` | Read the send's status | **Withdraw**: after confirming | [funds.ts](app/src/app/api/truemarkets/funds.ts) |
| Gateway | `GET /v1/gateway/balances` | Read token balances | Total balance, account menu, **Select Asset** holdings, withdrawals, `balances` command, **Portfolio** (fallback) | [balances.ts](app/src/app/api/truemarkets/balances.ts), [funds.ts](app/src/app/api/truemarkets/funds.ts), [portfolio.ts](app/src/app/api/truemarkets/portfolio.ts), [commands.ts](app/src/app/api/agent/agent-skills/scripts/cli/commands.ts) |
| Gateway | `GET /v1/gateway/portfolio` | Read USD values and profit and loss | **Portfolio**, total balance, account menu, **Select Asset** holdings | [portfolio.ts](app/src/app/api/truemarkets/portfolio.ts), [balances.ts](app/src/app/api/truemarkets/balances.ts) |
| Market Data | `GET /v1/defi/market/prices/candles` | Price history of one symbol | Price chart, **Portfolio** value chart, `price` command | [market.ts](app/src/app/api/truemarkets/market.ts) |
| Market Data | `GET /v1/defi/market/prices/history/batch` | Daily closes of many symbols: price, daily change and 7-day trend | Ticker tape, **Select Asset** (including **Trending**), chart header, **Discover**, **Portfolio** (fallback) | [market.ts](app/src/app/api/truemarkets/market.ts) |

Without `TM_ORGANIZATION_ID`, `TM_API_KEY_ID` and `TM_API_PRIVATE_KEY`, prices, Discover and wallet sign-in still work, the header shows **Trading unavailable**, and no account can be created. The app uses the production API; the True Markets UAT sandbox is refused. The Gateway's order and transaction responses have not been verified against live credentials.

Authentication, signing and the order of calls: [app/README.md](app/README.md#how-true-markets-is-used).

## How NEAR AI is used

[NEAR AI Cloud](https://docs.near.ai) runs the language model behind the chat on the **Trade** page. It turns what you type into [`tmcli`](app/src/app/api/agent/agent-skills/scripts/cli/README.md) commands and writes the replies. It cannot sign an order.

**Purpose and where it is applied**

| Purpose | Applied in | Code |
| --- | --- | --- |
| Understand the request: turn a chat message into a `tmcli` command | A message typed in the chat | [index.ts](app/src/app/api/agent/index.ts), [llm.ts](app/src/app/api/agent/llm.ts) (`nearChat`) |
| Follow the app's rules: read [`SKILL.md`](app/src/app/api/agent/agent-skills/SKILL.md) and the live command list | The system prompt of every model call | [llm.ts](app/src/app/api/agent/llm.ts) (`loadSkillPrompt`) |
| Read each command result, then run another command or reply (up to 6 turns) | Chat replies, such as prices, balances or the two orders for a [swap](#order-sizing-and-swaps) | [index.ts](app/src/app/api/agent/index.ts) |

NEAR AI is not called for **Sign** / **Cancel**, for your answer to ["which chain?"](#choosing-a-chain), for commands sent from a terminal or an external agent, or by other pages. Without `NEAR_AI_API_KEY`, a local parser maps prompts to commands instead.

**Connection**

| Item | Value |
| --- | --- |
| Endpoint | `POST /chat/completions` on `NEAR_AI_BASE_URL` (default `https://cloud-api.near.ai/v1`), [OpenAI-compatible](https://docs.near.ai/cloud/guides/openai-compatibility) |
| Authentication | `NEAR_AI_API_KEY`, held by the server only |
| Model | LLM, set by `NEAR_AI_MODEL`. If unset, the app uses a default LLM. [.env.example](app/.env.example) holds a placeholder: replace it or delete the line |
| Request settings | Temperature 0, up to 4,096 output tokens per call |

**What is sent to NEAR AI**

| Data | Sent |
| --- | --- |
| `SKILL.md` and the command list | Yes |
| Your chat message (up to 500 characters) | Yes |
| Results of the commands the model runs (first 4,000 characters of each) | Yes. They can include your connected wallet address, True Markets user ID and wallet addresses, balances, order history and policy |
| True Markets API credentials, signer keys, your session cookie | No |
| Your browser's IP address and request headers | Not forwarded: the server makes the call |

**Confidentiality.** NEAR AI states that for [private inference](https://docs.near.ai/cloud/private-inference) in a Trusted Execution Environment (TEE), neither the cloud provider, the model provider nor NEAR AI can access your data. This depends on the model: [some in its catalog](https://docs.near.ai/cloud/models), such as OpenAI, Anthropic and Gemini models, run outside a TEE. This app does not [verify](https://docs.near.ai/cloud/verification) attestations or response signatures, so it relies on NEAR AI for that guarantee.

## Choosing a chain

Every buy or sell in the chat runs on a mainnet chain you chose:

| You type | The AI Trading Agent |
| --- | --- |
| `Buy $50 of AAPLC on Base` or `… on chain ID 8453` | Quotes on that chain |
| `Buy $50 of SPY` | Asks which chain, with a button for each chain that lists the ticker and that your [policy](#trading-policy) allows. Click one, or reply with a name (`Robinhood`) or chain ID (`4663`) |
| Two chains, or one that does not list the ticker | Asks again with the chains that do |
| A chain your policy excludes | Says so and offers the allowed ones |
| A test network (`on Base Sepolia`, `on devnet`) | Refuses it and asks for a mainnet chain. It is never read as the mainnet of the same name |
| A share listed only under issuer symbols (`Buy $50 of AAPL`) | Names the listed symbols (such as `AAPLC` on Base, `AAPLX` on Solana) and waits for a new order |

Nothing is ordered until you answer, and the quote still needs **Sign**. How it works: [app/README.md](app/README.md#chain-selection).

## When your request is unclear

The AI Trading Agent does not guess. It asks in the chat box, shows the possible answers as buttons where it can, and moves nothing until you answer. You can also type your own answer.

### Where funds come from, and where they go

Funds move between three places. "Withdraw", "deposit", "move" and "lend" name none of them on their own, so the Agent makes both ends clear **before** it quotes anything.

| Place | What it is |
| --- | --- |
| **True Markets wallet** | The gateway wallet that holds what you buy and deposit |
| **Connected wallet** | Your browser wallet |
| **Aave V4** | The [Coinbase Stocks market](https://pro.aave.com/explore/market/ODQ1Mzo6MHgxNzkwNURiMGU0QTM1MTQ0Njc1Mzk5NTZjMDg0MTgwNjE2QUU3QjhE) on Base: bStocks as collateral, USDC borrowed |

| From → to | What the Agent does | Command |
| --- | --- | --- |
| True Markets wallet → connected wallet | **ETH**, USDC and bStocks | `lend transfer` |
| Connected wallet → True Markets wallet | **ETH** and USDC. Your wallet sends it | `lend send` |
| Connected wallet → Aave V4 | bStocks, as collateral | `lend deposit` |
| Aave V4 → connected wallet | bStock collateral | `lend withdraw` |
| Any other token, or another chain | Not by chat. Says so, and points to **Withdraw** / **Deposit** in the wallet menu | none |
| ETH into or out of Aave ("Lend ETH") | Explains: Aave's Coinbase Stocks market takes bStocks as collateral only | none |
| True Markets wallet ⇄ Aave V4 directly | Explains the two orders through the connected wallet, and offers the first | none |

The verb settles an end only where there is no other choice:

| Prompt | Read as |
| --- | --- |
| "Lend / supply …" | connected wallet → Aave V4 |
| "… ETH" with one end named | The other end is the other wallet: ETH is never in Aave |
| "Deposit … to my True Markets wallet" | connected wallet → True Markets wallet |
| "… into Aave", "Deposit … into Aave" | from the connected wallet |
| "Withdraw …" | paid to the connected wallet |
| "… from Aave", "… my NVDAC collateral" | from Aave V4, to the connected wallet |
| "… from my True Markets wallet" | from the True Markets wallet, to the connected wallet |
| "Withdraw funds", "Deposit funds", "Move funds", "Move funds to my connected wallet", "Withdraw 2 TSLAC" | **Unclear: asks** |

A verb that contradicts an end is never guessed. The Agent asks, offering the moves that do exist:

| Prompt | Why it is asked |
| --- | --- |
| "Withdraw 2 NVDAC to Aave" | "Withdraw" pays out to the connected wallet. Putting funds into Aave is "lend" |
| "Withdraw … from my connected wallet" | "Withdraw" takes funds out of the True Markets wallet or Aave |
| "Deposit … from my True Markets wallet" | Funds go to the connected wallet first. Aave takes them only from there |
| "Deposit … into my connected wallet" | "Deposit" puts funds into Aave or the True Markets wallet |
| "Lend … from Aave", "Lend … from my True Markets wallet" | Lending takes funds from the connected wallet |
| Both ends the same place | Which two places were meant |

"Put", "add … as collateral" and "stake" are read as deposit or lend, and "take … out of" as withdraw.

### What it asks

| You say | What is unclear | The options offered |
| --- | --- | --- |
| "Withdraw funds" / "Move funds to connected wallet" | Where from, which asset, how much | One per balance: each bStock or USDC in your True Markets wallet, and each bStock you can withdraw from Aave |
| "Deposit funds" | Where to | Each bStock in your connected wallet to lend, and ETH or USDC to deposit into the True Markets wallet |
| "Withdraw 2 TSLAC" | Where from | "2 TSLAC" from the True Markets wallet or from Aave, whichever hold it |
| "Withdraw all ETH balance to my connected wallet on Base" | Nothing. ETH is held only in the two wallets, so the source is the True Markets wallet | None. It quotes `lend transfer ETH all` |
| "Move ETH" | Which direction | ETH from the True Markets wallet to the connected wallet, or the other way |
| "Buy $50 of SPY" | [Which chain](#choosing-a-chain) | Each chain that lists the ticker |
| "Buy $50 of AAPL", listed only as `AAPLC`, `AAPLX`, … | Which token | The same order with each listed symbol |
| Anything else the AI model cannot understand | Whatever is missing | Options written by the model, when the possible answers are known; otherwise an open question |

```mermaid
flowchart TD
  P["Your prompt"] --> M{"Moves funds between the<br/>True Markets wallet, connected<br/>wallet and Aave V4?"}
  M -- yes --> E{"Both ends, the asset<br/>and the amount clear?"}
  E -- yes --> S{"Can the Agent make<br/>that move?"}
  S -- yes --> C["Runs the exact lend command<br/>(Sign is still needed)"]
  S -- no --> X["Explains, and points to the<br/>wallet menu or the two orders"]
  E -- no --> B["Reads your balances"] --> O["Question + one button per choice"]
  M -- no --> L{"Does the AI model<br/>understand it?"}
  L -- yes --> C2["Runs the command"]
  L -- no --> Q["Question + buttons<br/>where the answers are known"]
  O -- "click or type" --> P
  Q -- "click or type" --> P
```

A clear order is run by the server as the exact command, not left to the AI model, so it cannot be misread. Each button sends a full order that names both ends, which is why it needs no second question.

## Order sizing and swaps

The app places **on-chain spot market orders** only. The Gateway sizes a buy in dollars and a sell in tokens, so the app converts the other two forms with a Gateway quote and shows both figures before you sign.

| You type | Gateway quote first | Sent to the Gateway | Quote card shows | Counted against dollar limits |
| --- | --- | --- | --- | --- |
| `Buy $50 of SPY` | No | $50 | `$50.00` | $50 |
| `Buy 2 shares of NVDA` | Yes | The quoted dollar amount | `$360.00 (≈ 2 shares)` | The quoted amount |
| `Sell $25 of TSLA` | Yes | The quoted number of shares | `0.0625 shares (≈ $25.00)` | $25 or the quoted amount, whichever is higher |
| `Sell 2 shares of TSLA` | Yes | 2 shares | `2 shares (≈ $800.00)` | The quoted amount |

The figures are examples. Orders are sent with `venue: "defi"`: the Gateway's default, `smart`, may route an order to its exchange, which can execute it without a signature. Exchange (CeFi) listings and perpetuals are not traded.

There are **no swaps**: every order trades one asset against dollars. Asked to `Swap NVDAC into TSLA`, the AI Trading Agent places no trade and replies with the two orders to send:

| Order | Send, for example | Then |
| --- | --- | --- |
| 1 Sell | `Sell 0.0003 shares of NVDAC on Base` | **Sign** the quote, and wait until the order is complete |
| 2 Buy | `Buy $AMOUNT of TSLAC on Base` | Replace `AMOUNT` with the dollars to spend (at least $0.01), then **Sign** |

Use the listed symbol: a plain order for `TSLA` is not redirected to `TSLAC`. Reply rules and listed symbols: [app/README.md](app/README.md#swaps).

## Trading policy

**Policy** in the left menu sets the rules the AI Trading Agent must follow for your orders, in the Gateway's own terms.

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
| Who can change it | The AI Trading Agent can read it but has no command to change it |
| Enforced by | This app. True Markets has no policy API in its published specs |

Storage, enforcement and 24-hour counting: [app/README.md](app/README.md#trading-policy).

## Lending and borrowing

The **Lending** page (left menu) shows the user's [Aave V4](https://aave.com/docs/aave-v4/getting-started/typescript) position on Base, and its chat lets the AI Trading Agent lend and borrow on the user's behalf. The market is the [Coinbase Stocks market on Aave](https://pro.aave.com/explore/market/ODQ1Mzo6MHgxNzkwNURiMGU0QTM1MTQ0Njc1Mzk5NTZjMDg0MTgwNjE2QUU3QjhE). Collateral is a **bStock**: a [Coinbase tokenized stock](https://docs.base.org/sdks/tokenized-stocks/overview) (`AAPLC`, `AMZNC`, `GOOGLC`, `METAC`, `MSFTC`, `NVDAC`, `SPCXC`, `TSLAC`, as Aave lists them today). The only borrowable asset is **USDC**.

### The three flows

The True Markets (gateway) wallet cannot sign an Aave transaction: the Gateway signs trades and token transfers only. So a bStock held there reaches Aave in three flows, each with its own prompt, quote and **Sign**.

| Flow | You say | The Agent runs | What moves | Who signs after **Sign** |
| --- | --- | --- | --- | --- |
| **1. Move** | "Move 0.5 NVDAC from my True Markets wallet to my connected wallet" | `lend transfer NVDAC 0.5` | True Markets wallet → connected wallet | The server, through the Gateway |
| **2. Lend** | "Lend 0.5 NVDAC" | `lend deposit NVDAC 0.5` | Connected wallet → Aave V4, as collateral | The connected wallet |
| **3. Borrow** | "Borrow 50 USDC" | `lend borrow USDC 50` | USDC: Aave V4 → connected wallet | The connected wallet |

```mermaid
flowchart LR
  TM["True Markets wallet<br/>(holds the bStock)"] -- "1. Move<br/>Gateway transfer" --> CW["Connected wallet"]
  CW -- "2. Lend<br/>approve + supply" --> A["Aave V4 on Base<br/>bStock = collateral"]
  A -- "3. Borrow USDC" --> CW
```

The Agent runs one flow per prompt and never starts the next one by itself. After flows 1 and 2 it tells you what to send next.

**Other prompts**

| You say | The Agent runs | Result |
| --- | --- | --- |
| "Repay 50 USDC" / "Repay all" | `lend repay USDC 50` | Quote, then **Sign**. Moves USDC from the True Markets wallet first if needed |
| "Withdraw 1 TSLAC from Aave" | `lend withdraw TSLAC 1` | Quote, then **Sign** |
| "What can I borrow?" / "Show my loan" | `lend markets` / `lend positions` | A reply, no signature |

### When the Agent asks you first

The Agent asks in the chat box and waits (5 minutes) for **Yes** or **No**. Nothing is quoted or moved until you answer. Any other message drops the question.

| Situation | The Agent asks | If you say yes |
| --- | --- | --- |
| **Flow 3:** the borrow leaves a health factor between 1.05 and the floor (1.50) | "Borrowing 60 USDC is risky … you would be liquidated if your collateral fell about 16.67%. Do you still want to?" | Quotes the borrow, marked as below the floor |
| **Flow 3:** Aave cannot simulate the borrow | Should I check again? | Runs the check again |
| **Flow 1:** the transfer fee is over 5% of the amount | Move it anyway? | Quotes the transfer |
| **Flow 1:** the True Markets wallet holds less than you asked | Move all it holds instead? | Quotes that transfer |
| **Flow 2:** the connected wallet is short by 5% or less (usually the transfer fee) | Lend what it holds instead? | Quotes that deposit |
| **Flow 2:** the connected wallet is short by more | First move the rest (flow 1)? | Quotes the transfer |
| "Withdraw", with nothing on Aave but tokens in the True Markets wallet | Did you mean move them to your connected wallet? | Quotes the transfer |
| The request is [unclear](#when-your-request-is-unclear) (for example "Withdraw 1 TSLAC": from the True Markets wallet or from Aave?) | A question with options, instead of Yes / No | Click an option or type your answer |

The server matches your yes or no itself. The AI model cannot approve anything.

```mermaid
flowchart TD
  B["Borrow N USDC"] --> C{"Enough collateral?"}
  C -- no --> D["Asks what to lend first"]
  C -- yes --> H{"Health factor<br/>after the borrow"}
  H -- "1.50 or more" --> Q["Quote: Sign / Cancel"]
  H -- "1.05 to 1.50" --> W{"Asks: borrow anyway?"}
  H -- "under 1.05, or Aave<br/>says unsafe" --> R["Refused"]
  H -- "cannot be checked" --> X["Asks: check again?"]
  W -- yes --> Q
  W -- no --> S["Stops"]
  X -- yes --> H
  X -- no --> S
```

### What the Agent refuses

| Case | What happens |
| --- | --- |
| A chain other than Base in the prompt ("... on Robinhood") | Refused. The reply lists the bStocks held on Base and suggests a prompt. With none, it suggests buying one on Base first |
| A stock that Aave does not list as a bStock (for example `SPY`) | Refused, with the same pointer |
| A borrow with no collateral, or more than the collateral allows | Nothing is borrowed. The Agent asks which bStock, and how much, to lend first |
| Anything but USDC borrowed, or USDC lent as collateral | Refused |
| A borrow under a health factor of 1.05, or one Aave calls unsafe (liquidation is at 1.00) | Refused, even with approval |
| A withdrawal that would leave the health factor under the floor | Refused |
| The wallet link, trading pause, allowed chains and tickers, per-order dollar limit | Checked at the quote and again at Sign, as for orders |
| A paused or frozen Aave reserve (for example a corporate action) | Refused until it reopens |

### How a request runs

**Who signs.** The **Sign** button is the only path to a transaction. The LLM signs and approves nothing.

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant B as Browser (chat + connected wallet)
  participant S as Next.js server (Agent + tmcli)
  participant T as True Markets Gateway
  participant A as Aave V4 API
  participant P as Aave V4 on Base

  Note over U,P: Flow 1 - Move
  U->>B: "Move 0.5 NVDAC from my True Markets wallet to my connected wallet"
  B->>S: POST /api/agent
  S->>T: Read balances, prepare the transfer
  S-->>B: Quote (amount, fee, you receive)
  U->>B: Click Sign
  B->>S: POST /api/lending/confirm
  S->>T: Sign and execute the transfer
  S-->>B: Arrived. Next: "Lend 0.5 NVDAC"

  Note over U,P: Flow 2 - Lend
  U->>B: "Lend 0.5 NVDAC"
  B->>S: POST /api/agent
  S->>S: Is it in the connected wallet?
  S-->>B: Quote
  U->>B: Click Sign
  B->>S: POST /api/lending/confirm
  S->>A: Build approve + supply
  S-->>B: Transactions
  B->>P: The connected wallet signs and sends each one

  Note over U,P: Flow 3 - Borrow
  U->>B: "Borrow 60 USDC"
  B->>S: POST /api/agent
  S->>A: Simulate the health factor
  opt Under the safety floor
    S-->>B: "This is risky. Do you still want to?"
    U->>B: "yes"
    B->>S: POST /api/agent (matched without the LLM)
  end
  S-->>B: Quote
  U->>B: Click Sign
  B->>S: POST /api/lending/confirm
  S->>A: Simulate again, build borrow
  S-->>B: Transactions
  B->>P: The connected wallet signs and sends
```

Not shown: NEAR AI turns each prompt into the `tmcli lend` command. The server accepts only Aave transactions on chain 8453 that send no ETH and call the Aave spoke, its gateway or the bStock or USDC contracts. Borrowed USDC and withdrawn bStocks arrive in the connected wallet; **Deposit funds** moves them back to the True Markets wallet.

**How Aave is used** ([`aave.ts`](app/src/app/api/lending/aave.ts))

| Aave call (`@aave/client`) | Used for |
| --- | --- |
| `reserves` | The Base markets: bStocks, USDC, collateral factors, APYs, paused or frozen status, spoke and token addresses |
| `userPositions`, `userSupplies`, `userBorrows` | The user's collateral, debt, borrowing power and health factor |
| `preview` | Health factor after a borrow or withdrawal, before a quote is offered and again at Sign |
| `supply` (with collateral on), `borrow`, `repay`, `withdraw` | The transactions for the connected wallet: approvals first, then the action |

| Setting | Default | Meaning |
| --- | --- | --- |
| `LENDING_MIN_HEALTH_FACTOR` | `1.5` | The safety floor. A borrow below it needs your approval; a withdrawal below it is refused |
| `MAX_ORDER_USD` | `1000` | Also caps a single borrow, with the user's own per-order limit |

**Limits to know.** Aave's tokens are for eligible persons outside the United States (Regulation S). Chainlink's 24/5 price feeds hold the last price over weekends and holidays, so a position can be riskier than its health factor shows. A **repay all** repays the debt read at the quote, so a few cents of interest can remain. Loan quotes are signed in the web app only: `tmcli confirm` signs trades, and a loan needs the browser wallet. Loans are not recorded in the database or counted against the 24-hour limits: the position is read from Aave. Plan and research: [docs/bstocks-loan-plan.md](docs/bstocks-loan-plan.md).

## Wallets, funds and the chat lock

| Topic | Behaviour |
| --- | --- |
| Sign-in | Wallets that announce themselves through [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963) sign a [Sign-In with Ethereum](https://eips.ethereum.org/EIPS/eip-4361) message |
| Wallet link | One Base transaction, paid in ETH by the connected wallet. The record is public and permanent. Rejecting it keeps the account; **Link on Base** in the chat, the account menu or the Policy page does it later |
| Without the link (registry on) | No quote or signature, from the chat, `tmcli` or HTTP. Deposits, withdrawals and read-only commands still work |
| Chat lock | The prompt box opens once the wallet is linked (registry on) **and** a policy is saved. Until then the chat says what to do. The server enforces the link; the saved-policy requirement is the chat screen's only ([details](app/README.md#chat-lock)) |
| Funds | **Deposit funds** sends a stablecoin or native ETH from the browser wallet to the True Markets EVM wallet. **Withdraw** sends a balance back to it, after a review step ([limits](app/README.md#deposit-and-withdraw)) |
| Balances | In the top bar and the account menu: the **total** USD value of the True Markets gateway wallet plus the connected wallet, and each wallet's own value. The account menu shows the connected wallet as a card with one sub-card per chain |

## Pages

| Page | What you see |
| --- | --- |
| **Trade** | Price chart (1h, 24h, Week, Month, Year), news and an **About** card for the selected asset, and the chat, whose empty state offers example prompts for trading and for **Lend**, **Borrow** and **Repay**. The asset name opens **Select Asset**: your holdings and all stocks and ETFs, searchable and filterable by type and network ([details](app/README.md#market-pages-and-data-sources)) |
| **Discover** | Every stock and ETF with price, daily change, token value and a 7-day trend; search, filters, favorites ([details](app/README.md#discover-page)) |
| **Lending** | Aave V4 position on Base (collateral, debt, borrowing power, health factor), the bStocks held in each wallet with their collateral factor and APY, and a chat where the AI Trading Agent moves, lends, borrows, repays and withdraws on a prompt ([details](#lending-and-borrowing)) |
| **Portfolio** | Value and 24-hour change, a value chart and a Cash / Stocks / ETFs overview over **both** the True Markets gateway wallet and the connected wallet; tabs **Balances**, **Trading Order History** and **Lending / Borrowing History** ([details](app/README.md#portfolio-page)) |
| **History** | Two tabs: **Trading Order History** (via True Markets, gateway wallet: status and the Gateway's transaction hash) and **Lending / Borrowing History** (Aave V4 bStock market on Base, connected wallet: time, action, asset, amount, platform, network and transaction hash) ([details](app/README.md#history-page)) |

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

Mainnets only. **Lending** runs on Base only. **Orders** follows the Gateway's list of spot chains; the other chains are used for deposits, withdrawals and explorer links where the catalog lists them. The chains you can trade a ticker on are those the Gateway catalog lists for it, mostly Solana, Robinhood Chain and Base. A transaction link is the Gateway's `explorer_url`, or else the explorer above; without either, the hash is shown without a link.

## Quick start

```bash
cd app && cp .env.example .env.local && npm install
# fill in SUPABASE_DATABASE_URL, STORE_ENCRYPTION_KEY and SESSION_SECRET in .env.local
npm run db:setup && npm run dev      # http://localhost:3000
```

| To | Set | Details |
| --- | --- | --- |
| Create accounts and trade | `TM_ORGANIZATION_ID`, `TM_API_KEY_ID`, `TM_API_PRIVATE_KEY` (organization API key) | [API key setup](app/README.md#api-key-setup) |
| Use the LLM | `NEAR_AI_API_KEY`, `NEAR_AI_MODEL` | [How NEAR AI is used](#how-near-ai-is-used) |
| Change the lending safety floor | `LENDING_MIN_HEALTH_FACTOR` (default `1.5`) | [Lending and borrowing](#lending-and-borrowing) |
| Link wallets and store policies on Base | `WALLET_REGISTRY_ADDRESS`, `WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY` | [Use](#deployed-contract) or [deploy](contracts/README.md#deploy-to-base-mainnet) a registry |
| Host the app | Project root directory `app` | [Deploy on Vercel](app/README.md#deploy-on-vercel) |

## Repository layout

| Path | Contents |
| --- | --- |
| [app/](app/) | Next.js project: UI, route handlers, internal AI Trading Agent, True Markets client |
| [app/src/app/api/agent/agent-skills/](app/src/app/api/agent/agent-skills/) | Agent Skill (`SKILL.md`, `references/`) and the `tmcli` CLI (`scripts/cli`) |
| [app/src/app/api/lending/](app/src/app/api/lending/) | Lending: `aave.ts` (Aave V4 client), `service.ts` (`tmcli lend`, Sign step, Lending page data), routes `/api/lending` and `/api/lending/confirm` |
| [app/db/](app/db/) | Database tables (`schema.sql`), setup and migration scripts |
| [contracts/](contracts/) | Foundry project: the registry contract, its tests and deploy script |
| [docs/architecture.svg](docs/architecture.svg) | Architecture diagram |
| [docs/bstocks-loan-plan.md](docs/bstocks-loan-plan.md) | Plan and research behind the lending feature |

## Demo video

There are 2 demo videos that is done the following each user flow: 
- Agentic Stock Trading (using True Markets's gateway API): https://youtu.be/ZQokK7X_bIQ

- Agentic Stock-backed loan on AAVE v4's Coinbase Stock Market: https://youtu.be/oZddszWmubk


## Detailed docs of this project

| Document | Contents |
| --- | --- |
| This README | What the app does and how to use it |
| [app/README.md](app/README.md) | Developer reference: setup, storage, deployment, True Markets integration, security |
| [contracts/README.md](contracts/README.md) | `TrueMarketsWalletRegistry`: contract, tests, deployment |
| [agent-skills/README.md](app/src/app/api/agent/agent-skills/README.md) | The Agent Skill and the [`tmcli`](app/src/app/api/agent/agent-skills/scripts/cli/README.md) CLI |

## Reference

| Resource | Relevant to |
| --- | --- |
| [True Markets documentation](https://docs.truemarkets.co) | The trading and market-data platform behind the app |
| [True Markets Gateway API](https://docs.truemarkets.co/gateway) | Accounts and wallets for each user, quotes, orders, balances and portfolio |
| [Aave V4 TypeScript client](https://aave.com/docs/aave-v4/getting-started/typescript) | Reading markets and positions and building the lending transactions |
| [Coinbase Tokenized Stocks](https://docs.base.org/sdks/tokenized-stocks/overview) · [Aave announcement](https://aave.com/blog/coinbase-tokenized-stocks) | The bStocks used as collateral on Base |
| [NEAR AI documentation](https://docs.near.ai) | The language model behind the chat |
| [NEAR AI private inference](https://docs.near.ai/cloud/private-inference) | Confidential inference in a Trusted Execution Environment (TEE) |
| [Agent Skills](https://agentskills.io) | The format of the skill that teaches the AI Trading Agent how to operate the app |
| [EIP-4361: Sign-In with Ethereum](https://eips.ethereum.org/EIPS/eip-4361) | Wallet sign-in |
| [EIP-6963: Multi Injected Provider Discovery](https://eips.ethereum.org/EIPS/eip-6963) | Browser wallet discovery |
| [Base documentation](https://docs.base.org) | The network of the wallet registry contract |
