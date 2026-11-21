# Trading workflows

Recipes for combining `tmcli` commands. Read this with `skill references/trading-workflows.md` when a request needs more than one command.

## Buy / sell
1. `assets <SYMBOL>` — confirm the ticker is tradable (skip if the user named a very common one such as AAPL, SPY).
2. `balances` — confirm there is enough USDC when the amount is large.
3. `trade buy|sell <SYMBOL> --usd N [--chain <chain>]` (add `--chain` whenever the user named a network, e.g. `--chain base-sepolia`; run `assets <SYMBOL>` to see which chains list it) (or `--shares N`). Use `--dry-run` first only if the user asks to "check" or "simulate".
4. `trade` only produces a **quote** (Read → Check → Quote). Nothing is executed until the user clicks **Sign** in the chat. Tell the user to review the quote and sign or cancel; do not run `trade` again and never try `confirm`.
5. Settlement (sign → execute → settle) happens after the click, and the chat shows the order id, status and **explorer URL**.

## "What should I do / is X up?"
`price <SYMBOL> --days 30`, then summarise from the numbers returned. Do not give financial advice and never trade unless the user explicitly asked for a trade.

## Follow-ups
- "Did my order go through?" → `orders --limit 3`, then `order <id>` for the live status.
- "Where is my money?" → `balances`, `account`.

## Failure handling
- `exceeds the per-order limit` → tell the user the limit and ask for a smaller amount. Do not split the order to get around it.
- `not available on "<chain>"` → the reply lists the chains that do list the ticker; offer them, do not switch chain silently.
- `not tradable` → run `assets <QUERY>` and offer close matches.
- `Tx hash not published yet` → say so; suggest `order <id>` again in a few seconds. Never invent a hash.
