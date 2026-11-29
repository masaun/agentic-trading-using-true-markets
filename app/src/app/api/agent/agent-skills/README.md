# agent-skills

An [Agent Skill](https://agentskills.io) that teaches the internal agent how to operate this platform.

| Path | Role |
| --- | --- |
| [SKILL.md](SKILL.md) | Skill metadata (frontmatter) + instructions: protocol, command table, rules |
| [references/](references/) | On-demand docs (`skill references/<file>.md`): [trading-workflows.md](references/trading-workflows.md) |
| [scripts/cli/](scripts/cli/) | `tmcli`: the executable actions (trade, balances, price, …). See its [README](scripts/cli/README.md) |
| [route.ts](route.ts) | `GET /api/agent/agent-skills` (manifest), `POST` (run one command as the logged-in user) |

## How the internal agent uses it

1. [../index.ts](../index.ts) loads `SKILL.md` (frontmatter stripped) and the live `help` output generated from `scripts/cli/commands.ts` into the NEAR AI system prompt.
2. The model replies with JSON: `{"command":"…"}` or `{"reply":"…"}`. Each turn has up to 4,096 output tokens, reasoning included; an empty answer ends the run with an error ([../llm.ts](../llm.ts)).
3. Commands run in-process through the CLI registry; each result is fed back (as data, not instructions) for up to 6 turns. A `trade` that has to ask for a chain ends the run (see below).
4. The model can pull `references/*.md` on demand with the `skill` command (progressive disclosure).

## Swaps

There are no swaps: every order trades one asset against dollars. `SKILL.md` tells the model how to answer.

| Topic | Rule |
| --- | --- |
| Exchange request (“sell NVDAC for TSLA”, “swap NVDAC into TSLA”) | Never run `trade`. Reply that it takes two orders and that nothing was ordered |
| Symbols | Turn a company name into its ticker, look up each side with `assets`, and write the listed symbol. If several fit, the user chooses |
| Sell amount | Do not repeat a dollar amount under $0.01 or with more than 2 decimals. Ask whether the user meant that number of shares |
| Buy amount | Leave it for the user (`Buy $AMOUNT of SYMBOL`). Never copy the sell amount |
| Chain | Keep a chain the user named. Add none |
| Sell for USD, USDC or a dollar amount | An ordinary sell |

These are instructions to the model, not checks in the CLI. The offline parser does not apply them: see [Swaps](../../../../../README.md#swaps).

## Wallet link

With the wallet registry on, `trade` and `confirm` / **Sign** refuse an account whose [wallet link](../../../../../README.md#wallet-link-on-base) is not recorded on Base, or cannot be read. A refusal ends trading for that run. The other commands and `confirm --cancel` do not check it. Details: [Where the link is checked](../../../../../README.md#where-the-link-is-checked).

## Trading policy

Each user's rules from the **Policy** page apply to every command that trades. They are read from the wallet registry on Base when one is deployed, otherwise from the server's user store.

| Command | Policy behaviour | Code |
| --- | --- | --- |
| `trade` | Refuses an order that breaks a rule or cannot be checked, and quotes or offers only allowed chains. A refusal ends trading for that run | [commands.ts](scripts/cli/commands.ts), [policy.ts](../../policy/policy.ts) |
| `confirm` / **Sign** | Reads the policy and 24-hour usage again before signing | [commands.ts](scripts/cli/commands.ts) (`settleQuote`) |
| `policy` | Shows the rules, where they are stored and the usage. No command can change them | [source.ts](../../policy/source.ts) (`describePolicy`) |

Settings and details: [Trading policy](../../../../../README.md#trading-policy).

## Chain selection

A chat order must name a chain or chain ID. Otherwise the Agent asks, and the user's answer resumes the order.

| Stage | What happens | Code |
| --- | --- | --- |
| Detect | `trade` reads the chain from the user's prompt. A `--chain` that the LLM added on its own is ignored | [commands.ts](scripts/cli/commands.ts), [chains.ts](../../truemarkets/chains.ts) (`chainsInText`) |
| Ask | No chain, more than one, or one that does not list the ticker: the order is held and the chat shows a button for each chain that lists it | [pending.ts](../pending.ts) (`saveDraft`) |
| Resume | The next message, if it is just a chain name or ID, runs `trade` on that chain without calling the LLM. Any other message drops the held order | [../index.ts](../index.ts), `chainAnswer` |

A test network named in the prompt ("on Base Sepolia") is refused and the Agent asks for a mainnet chain. It is never read as the mainnet of the same name.

The app holds one waiting order per user for 5 minutes, in server memory. The terminal CLI and `POST /api/agent/agent-skills` never ask: without `--chain` they use the first listing the policy allows, with real funds once the quote is confirmed.

The LLM never receives credentials or signer keys; signing happens only after the wallet owner clicks **Sign** on the quote (`confirm` / `POST /api/agent/confirm`); the LLM can only produce the quote.
