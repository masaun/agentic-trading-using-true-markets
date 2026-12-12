# Lending and borrowing against bStocks

Aave V4 on **Base mainnet** lists Coinbase tokenized stocks (bStocks) as collateral and USDC as the one borrowable asset.

## The three steps

Each step is its own order, quote and **Sign**.

| Step | Command | What moves | Who signs after **Sign** |
| --- | --- | --- | --- |
| 1. Move | `lend transfer SYMBOL AMOUNT\|all` | bStock: True Markets wallet → connected wallet | The server, through the Gateway |
| 2. Lend | `lend deposit SYMBOL AMOUNT\|all` | bStock: connected wallet → Aave, as collateral | The connected wallet |
| 3. Borrow | `lend borrow USDC AMOUNT` | USDC: Aave → connected wallet | The connected wallet |

`lend deposit SYMBOL all` lends the connected wallet's whole balance, read on-chain when the quote is made. Tokens still in the True Markets wallet are not included.

The True Markets Gateway signs trades and token transfers only, never a contract call. That is why step 1 exists.

## Other commands

| Command | Effect | Needs the user's Sign |
| --- | --- | --- |
| `lend markets` | bStocks Aave accepts, max LTV, APYs, and what the user holds | No |
| `lend positions` | Collateral, debt, borrowing power, health factor | No |
| `lend withdraw SYMBOL AMOUNT\|all` | Take collateral back from Aave | Yes |
| `lend repay USDC AMOUNT\|all` | Repay USDC debt (moves USDC from the True Markets wallet first if needed) | Yes |

## When the Agent asks first

It asks in the chat and waits for "yes" or "no" (5 minutes). The server reads the answer, not the model.

| Situation | The question | On "yes" |
| --- | --- | --- |
| Borrow leaves the health factor between 1.05 and the floor | Borrow this risky amount? | Quotes the borrow |
| Aave cannot simulate the borrow | Check again? | Runs the check again |
| Transfer fee over 5% of the amount | Move it anyway? | Quotes the transfer |
| True Markets wallet holds less than asked | Move all it holds instead? | Quotes that transfer |
| Connected wallet is short by 5% or less (usually the fee) | Lend what it holds instead? | Quotes that deposit |
| Connected wallet is short by more | Move the rest first? | Quotes the transfer |
| "Lend all" with nothing in the connected wallet, but tokens in True Markets | Move them there first? | Quotes the transfer |
| "Withdraw" with nothing on Aave, but tokens in True Markets | Did you mean move them? | Quotes the transfer |

## Where from, where to

"Withdraw", "deposit", "move" and "lend" do not name a place. Three places exist: the **True Markets wallet**, the **connected wallet** and **Aave V4**. The app reads both ends before the model is called, and asks when one is unclear.

| From → to | Command | Prompt that names both ends |
| --- | --- | --- |
| True Markets wallet → connected wallet (ETH, USDC, bStocks) | `lend transfer NVDAC all`, `lend transfer ETH all` | "Move all NVDAC from my True Markets wallet to my connected wallet" |
| Connected wallet → True Markets wallet (ETH, USDC) | `lend send ETH 0.01` | "Deposit 0.01 ETH from my connected wallet to my True Markets wallet" |
| Connected wallet → Aave | `lend deposit NVDAC all` | "Lend all NVDAC from my connected wallet to Aave" |
| Aave → connected wallet | `lend withdraw TSLAC all` | "Withdraw all TSLAC from Aave to my connected wallet" |
| Other tokens, other chains, ETH in or out of Aave | none | The wallet menu: **Withdraw** / **Deposit**. ETH is never lent |

Unclear (asks, one button per choice): "Withdraw funds", "Deposit funds", "Move funds to my connected wallet", "Withdraw 2 TSLAC".

## Rules the CLI enforces

1. **Base only.** Another chain in the prompt, or a stock Aave does not list, is refused. The reply names the bStocks the user holds on Base.
2. **Collateral before borrowing.** With too little collateral, `lend borrow` asks the user which bStock and how much to lend, and stops.
3. **Health factor.** Liquidation is at 1.00. Under the floor (default 1.50, `LENDING_MIN_HEALTH_FACTOR`) a borrow needs approval and a withdrawal is refused. A borrow under 1.05, or one Aave calls unsafe, is refused even with approval.
4. **Checked twice.** The health factor is read again at **Sign**. An approved risk may not have become worse by more than 0.02.
5. **Policy and link.** The wallet link on Base, the pause switch, allowed chains and tickers, and the per-order dollar limit apply.
6. **Paused reserves.** During a corporate action Aave pauses a reserve. The CLI says so.

Borrowed USDC and withdrawn bStocks arrive in the connected wallet.
