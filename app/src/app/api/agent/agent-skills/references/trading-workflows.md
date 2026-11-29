# Trading workflows

Recipes for combining `tmcli` commands. Read this with `skill references/trading-workflows.md` when a request needs more than one command.

## Buy / sell
1. `assets <SYMBOL>` — confirm the ticker is tradable (skip if the user named one listed under that exact symbol, such as SPY).
2. `balances` — confirm there is enough USDC when the amount is large.
3. `trade buy|sell <SYMBOL> --usd N [--chain <chain>]` (or `--shares N`). Add `--chain` only when the user named a network or chain ID, e.g. `--chain base` or `--chain 8453`; run `assets <SYMBOL>` to see which chains list it. With no chain, run `trade` without it: it asks the user, and the app resumes the order when they answer. Use `--dry-run` first only if the user asks to "check" or "simulate".
4. `trade` only produces a **quote** (Read → Check → Quote). Nothing is executed until the user clicks **Sign** in the chat. Tell the user to review the quote and sign or cancel; do not run `trade` again and never try `confirm`.
5. Settlement (sign → execute → settle) happens after the click, and the chat shows the order id, status and **explorer URL**.

## "What should I do / is X up?"
`price <SYMBOL> --days 30`, then summarise from the numbers returned. Do not give financial advice and never trade unless the user explicitly asked for a trade.

## Follow-ups
- "Did my order go through?" → `orders --limit 3`, then `order <id>` for the live status.
- "Where is my money?" → `balances`, `account`.

## Failure handling
- `not linked to your True Markets wallet` or `records other True Markets wallets` → pass on the instruction in the reply: only the user can link, in the web app. Do not retry.
- `wallet link on Base could not be read` → nothing can be ordered until it can: say so and stop.
- `Blocked by your trading policy` → tell the user the reason; they can change the rule on the **Policy** page. If it says something `could not be read`, nothing can be ordered until it can: say so and stop. Do not retry with other terms.
- `no on-chain spot listing` → say the app cannot trade it.
- `submitted order … without asking for your signature` → say so plainly and tell the user to check Order History. Never order again.
- `could not price this order` → suggest a larger amount.
- `exceeds the per-order limit` → tell the user the limit and ask for a smaller amount. Do not split the order to get around it.
- `not available on <chain>` → in the chat, `trade` asks the user to pick a chain that lists the ticker. Elsewhere the reply lists those chains; offer them. Never switch chain silently.
- `not tradable` → run `assets <QUERY>` and offer close matches.
- `not listed under that symbol` → give the user the listed symbols and let them choose. Do not pick one.
- `is a test network` → say the app trades on mainnet only and ask for a mainnet chain.
- `has not published a hash yet` or a status other than `complete` → say so; suggest `order <id>` again shortly. Never invent a hash and never order again to retry.
