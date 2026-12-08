# Lending and borrowing against bStocks

Aave V4 on **Base mainnet** lists Coinbase tokenized stocks (bStocks) as collateral and USDC as the one borrowable asset.

## Commands

| Command | Effect | Needs the user's Sign |
| --- | --- | --- |
| `lend markets` | bStocks Aave accepts, max LTV, APYs, and what the user holds | No |
| `lend positions` | Collateral, debt, borrowing power, health factor | No |
| `lend deposit SYMBOL AMOUNT` | Supply a bStock and enable it as collateral | Yes |
| `lend withdraw SYMBOL AMOUNT\|all` | Take collateral back | Yes |
| `lend borrow USDC AMOUNT` | Borrow USDC | Yes |
| `lend repay USDC AMOUNT\|all` | Repay USDC debt | Yes |

## Rules the CLI enforces

1. **Base only.** Another chain in the prompt, or a stock Aave does not list, is refused. The reply names the bStocks the user holds on Base.
2. **Collateral before borrowing.** With too little collateral, `lend borrow` asks the user which bStock and how much to deposit, and stops.
3. **Health-factor floor.** A borrow or withdrawal that would leave the health factor under the floor (default 1.50, `LENDING_MIN_HEALTH_FACTOR`) is refused. Liquidation is at 1.00.
4. **Policy and link.** The wallet link on Base, the pause switch, allowed chains and tickers, and the per-order dollar limit apply.
5. **Paused reserves.** During a corporate action Aave pauses a reserve. The CLI says so.

## Who signs

The True Markets Gateway signs trades and token transfers only, never a contract call. So:

1. The user clicks **Sign**.
2. If the bStock (or USDC for a repayment) is in the True Markets wallet, the server signs a transfer to the user's connected wallet first.
3. The connected wallet confirms each Aave transaction (approve, then supply, borrow, repay or withdraw).

Borrowed USDC and withdrawn bStocks arrive in the connected wallet.
