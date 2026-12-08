# Plan: bStocks-backed loans (Aave V4 on Base)

Status: **implemented** (see [README: Lending and borrowing](../README.md#lending-and-borrowing)). This file is the plan and research behind it. Where the build differs from the plan:

| Plan | Built |
| --- | --- |
| Policy fields `lendingEnabled`, `maxBorrowUsd`, `dailyBorrowUsd`, `minHealthFactor`, `collateralSymbols` | Not added. Lending uses the existing policy (pause, chains, tickers, per-order dollar limit) and `LENDING_MIN_HEALTH_FACTOR` (default 1.5) |
| A `tm_app.loans` table | Not added. The position is read from Aave; quotes use the existing `pending_items` table (kind `lending`) |
| Wallet registry changes | None |
| Open question: does Aave V4 on Base work in the TypeScript API? | Yes: `chains` lists Base (8453), and `reserves` lists eight bStocks plus USDC. Use `@aave/client` `latest`, not `@next` |
| Open question: can the Gateway sign contract calls? | No. The connected wallet signs the Aave transactions; the Gateway only moves tokens between the two wallets |
| Open question: are True Markets' tokens the same as Aave's? | Checked at run time by contract address; a mismatch refuses the move |
| `lend markets`, `positions`, `deposit`, `withdraw`, `borrow`, `repay` | Built, as `tmcli lend ...` |

## 1. Answer

**Yes, it is feasible as an additional feature, with one design constraint that shapes everything:**

The True Markets (TM) wallet is signed by a server-held signer key, and it only signs **Gateway order payloads** (`tm.signPayloads` in `commands.ts`). Nothing in this repo shows that the Gateway can sign an arbitrary contract call such as an Aave `supply`. So the Aave transactions are signed by the user's **connected browser wallet** (EOA) on **Base**, not by the TM wallet.

This fits the app's existing rule that *the LLM never signs*. The Agent prepares, previews and explains. The user clicks **Sign**.

## 2. What the sources say

| Source | Fact used by this plan | Confidence |
| --- | --- | --- |
| Aave blog, 25 Sep 2026 | Seven tokens can be collateral for **USDC** on **Aave V4 on Base** (the "Equities Hub"): AAPLc, AMZNc, GOOGLc, METAc, MSFTc, NVDAc, TSLAc | Read from the page |
| Aave blog | Only USDC is borrowable. GHO is "expected" later. No LTV or liquidation values are published | Read from the page |
| Aave blog | Eligible geographies **outside the US** only (Regulation S) | Read from the page |
| Aave blog | Chainlink 24/5 feeds hold the last price over weekends and holidays. Supply, borrow, repay and withdraw **pause during corporate actions** | Read from the page |
| Base docs | Tokens are B20 (ERC-20 extension) with a `multiplier`. Use `balanceOfUI()` for the share-equivalent balance | Read from the page |
| Base docs | `GET https://api.coinbase.com/v1/tokenized-stocks` gives address, symbol, decimals, multiplier, NAV price. Read-only, no key, **no trading API** | Read from the page |
| Base docs | Mint and redeem are for Authorized Participants only. Secondary transfers are permissionless | Read from the page |
| Aave V4 TS docs | `@aave/client` (`@next` tag): `AaveClient.create()`, `reserves`, `preview`, `supply`, `setUserSuppliesAsCollateral`. Actions **return transaction data**, signed with `sendWith(walletClient)` from `@aave/client/viem` | Read from the page |
| Aave V4 TS docs | Function names for **withdraw, borrow, repay** and a user-positions query were **not confirmed** | Verify first (step 0) |
| Aave V4 TS docs | Base is not named in the pages read. Check with the `chains` action | Verify first (step 0) |

The Base docs call these "Coinbase-issued tokenized stocks". The name "bStocks" is not used there.

## 3. Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (Next.js UI)"]
    UI["Chat + new Lending page"]
    W["Connected wallet (EOA)<br/>viem WalletClient, Base"]
  end

  subgraph Server["Next.js server (existing)"]
    AG["AI Trading Agent<br/>NEAR AI + SKILL.md"]
    CLI["tmcli (new lending commands)"]
    POL["Policy checks<br/>(extended with lending limits)"]
    LEND["lending module (new)<br/>aave.ts / bstocks.ts / risk.ts"]
    PEND["Pending actions<br/>(single use, 120 s)"]
    DB[("Supabase<br/>tm_app.loans, pending")]
  end

  subgraph External["External"]
    NEAR["NEAR AI Cloud"]
    TM["True Markets<br/>Gateway / Market Data"]
    CB["Coinbase<br/>api.coinbase.com/v1/tokenized-stocks"]
    AAVE["Aave V4 API<br/>(@aave/client)"]
  end

  subgraph Base["Base mainnet (8453)"]
    REG["WalletRegistry<br/>(existing)"]
    SPOKE["Aave V4 Equities Hub<br/>USDC reserve + spoke"]
    TOK["Coinbase tokenized stocks<br/>(B20 tokens)"]
    ORC["Chainlink NAV feeds<br/>+ Coinbase registry"]
  end

  UI --> AG
  AG <--> NEAR
  AG --> CLI --> POL
  CLI --> LEND
  LEND --> AAVE
  LEND --> CB
  LEND -->|"read prices, multiplier, pause"| ORC
  POL --> REG
  CLI --> PEND --> DB
  UI -->|"Sign"| W
  W -->|"approve / supply / borrow / repay / withdraw"| SPOKE
  SPOKE --- TOK
  TM -.->|"existing: withdraw tokens to connected wallet"| W
```

**Boundary rule:** the server builds and previews. Only the browser wallet signs and sends. The server never holds the user's Base EOA key.

## 4. Technical flow: deposit collateral and borrow

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant B as Browser
  participant S as Server (Agent + tmcli)
  participant N as NEAR AI
  participant A as Aave V4 API
  participant C as Coinbase API / Chainlink
  participant P as Aave V4 on Base

  U->>B: "Deposit 5 TSLAc and borrow 200 USDC"
  B->>S: POST /api/agent
  S->>N: SKILL.md + prompt
  N-->>S: tmcli lend deposit TSLAc 5, tmcli lend borrow USDC 200
  S->>S: Check wallet link, geo gate, lending policy
  S->>C: Token address, decimals, multiplier, NAV price, feed age
  S->>A: preview(supply), then preview(borrow)
  A-->>S: healthFactor.after, maxBorrowingPower
  S->>S: Reject if health factor is below the policy floor or the feed is stale
  S-->>B: Quote card: collateral value, borrow, health factor, APR, with Sign / Cancel
  U->>B: Click Sign
  B->>S: POST /api/lending/confirm
  S->>S: Re-check policy, link and health factor, then build transactions
  S->>A: supply(enableCollateral), borrow
  A-->>S: ordered TransactionRequest list (approve, supply, borrow)
  S-->>B: Transactions to sign
  loop each transaction
    B->>P: sendWith(walletClient)
    P-->>B: tx hash
  end
  B->>S: Report hashes
  S->>A: Read the position back and store a loan record
  S-->>B: Result table: hashes, health factor, explorer links
```

Withdraw collateral and repay follow the same shape. **Repay** is never blocked by policy. **Withdraw** is blocked if the preview health factor drops below the floor.

## 5. Where the tokens come from

```mermaid
flowchart TD
  Q{"Where are the<br/>tokenized stocks?"}
  Q -->|"In the connected wallet"| OK["Deposit to Aave directly"]
  Q -->|"In the TM wallet<br/>and TM lists the same token"| WD["Existing Withdraw flow<br/>to connected wallet, then deposit"]
  Q -->|"In the TM wallet<br/>and TM token is different"| X["Not usable as collateral.<br/>Show the reason"]
  Q -->|"Not held anywhere"| BUY["Buy on a Base DEX<br/>(out of scope for v1)"]
```

This is the largest open question. TM stock tokens may not be the same assets as the Coinbase B20 tokens. v1 only supports tokens **already in the connected wallet** and uses the TM withdraw flow only if step 0 shows the tokens match.

## 6. Components to add or change

| Area | File (new unless noted) | Purpose |
| --- | --- | --- |
| Token data | `app/src/app/api/lending/bstocks.ts` | Fetch and cache the Coinbase token list, `balanceOfUI`, NAV price and feed age, pause flag |
| Aave client | `app/src/app/api/lending/aave.ts` | `AaveClient`, reserve lookup, `preview`, build transactions |
| Risk | `app/src/app/api/lending/risk.ts` | Health factor floor, stale-feed and pause checks, geo gate |
| Pending | `app/src/app/api/agent/pending.ts` (change) | Add a `lending` kind next to `quote`, same single-use and 120 s expiry |
| Policy | `app/src/app/api/policy/policy.ts` (change) | New fields below. Same parse and enforce path |
| Registry | `contracts/src/TrueMarketsWalletRegistry.sol` (change, optional) | Store the new policy fields on Base. v1 can keep them in the database |
| CLI | `scripts/cli/commands.ts` (change) | `lend positions`, `lend deposit`, `lend borrow`, `lend repay`, `lend withdraw` |
| Skill | `agent-skills/SKILL.md`, `references/lending.md` | Teach the model the commands and the rules |
| Routes | `app/src/app/api/lending/route.ts`, `confirm/route.ts` | Read positions, confirm and record |
| UI | `components/Lending.tsx`, `Sidebar.tsx` (change) | Position card, health factor bar, Sign flow |
| Database | `db/schema.sql` (change) | `tm_app.loans` table |

### Policy additions

| Field | Meaning | Default |
| --- | --- | --- |
| `lendingEnabled` | Master switch | `false` |
| `maxBorrowUsd` | Largest single borrow | Unset, falls back to `MAX_ORDER_USD` |
| `dailyBorrowUsd` | 24-hour borrow limit | Unset |
| `minHealthFactor` | Floor after any borrow or withdraw | `1.5` |
| `collateralSymbols` | Allowed tokens | Empty (none) |

### Agent commands

| Command | Effect | Needs Sign |
| --- | --- | --- |
| `lend markets` | List supported collateral, caps, APR | No |
| `lend positions` | Collateral, debt, health factor | No |
| `lend deposit <SYMBOL> <qty>` | Supply and enable as collateral | Yes |
| `lend withdraw <SYMBOL> <qty>` | Withdraw collateral | Yes |
| `lend borrow USDC <amount>` | Borrow | Yes |
| `lend repay USDC <amount\|all>` | Repay | Yes |

## 7. Risks and guards

| Risk | Guard |
| --- | --- |
| Liquidation of a user who borrows too much | `minHealthFactor` floor on borrow and withdraw. The Agent shows the post-action health factor before Sign |
| Weekend or holiday: the feed holds the last price, so real prices can move before the feed does | Warn on borrow in that window and use a stricter floor |
| Stale Chainlink feed | Refuse to quote if `updatedAt` is older than the heartbeat |
| Corporate action: Aave pauses the reserve, the multiplier changes | Read the pause flag. Show a clear message. Never retry in a loop |
| Multiplier drift: raw balance is not the share count | Display `balanceOfUI`. Value collateral from the NAV price |
| US persons, eligible-jurisdiction rule | Explicit user attestation and a feature flag. This is a legal question the app cannot answer |
| Prompt injection makes the model request a large borrow | The model only proposes. The server re-checks policy at Sign. The LLM cannot sign |
| No LTV published | Read LTV and thresholds from the Aave API at runtime. Never hard-code them |
| `@aave/client@next` is a pre-release | Pin the exact version. Wrap it in `aave.ts` so a change touches one file |

## 8. Delivery plan

| Step | Work | Output | Estimate |
| --- | --- | --- | --- |
| 0 | **Spike**: call `chains`, `reserves`, `preview` for Base. Find the exact withdraw, borrow, repay and positions functions. Compare TM token addresses with the Coinbase list | A short findings note. Go or no-go | 0.5 day |
| 1 | `bstocks.ts` and read-only commands `lend markets`, `lend positions` | Agent can answer "what can I borrow against" | 1 day |
| 2 | `aave.ts`, `risk.ts`, policy fields, `loans` table | Previews with health factor, policy enforced | 1.5 days |
| 3 | Deposit and borrow with Sign, pending kind, confirm route | First on-chain loan from the chat | 2 days |
| 4 | Repay and withdraw, Lending page, health factor bar | Full loop | 1.5 days |
| 5 | Docs, `SKILL.md`, README section, demo script | Submission ready | 0.5 day |

Rough total: about 7 days for one developer.

## 9. Open questions

1. Is Base live in the Aave V4 TypeScript API today? (step 0)
2. Are TM's Base stock tokens the same assets as Coinbase's B20 tokens? If not, the TM wallet cannot fund collateral, and the feature starts from the connected wallet only.
3. Can the TM Gateway sign arbitrary contract calls? If yes, the whole loan can run from the TM wallet and the browser wallet step goes away.
4. Which geo and eligibility attestation does the project want to show?
5. Should the new policy fields live on Base in the registry (public, permanent, costs gas) or in the database for v1?

## 10. Out of scope for v1

Borrowing anything except USDC. Buying the tokenized stocks. Auto-rebalancing or auto-repay by the Agent. Looping (borrow, buy, redeposit). GHO.
