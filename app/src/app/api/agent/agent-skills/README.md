# agent-skills

An [Agent Skill](https://agentskills.io) that teaches the internal agent how to operate this platform.

| Path | Role |
| --- | --- |
| [SKILL.md](SKILL.md) | Skill metadata (frontmatter) + instructions: protocol, command table, rules |
| [references/](references/) | On-demand docs (`skill references/<file>.md`): [trading-workflows.md](references/trading-workflows.md), [lending.md](references/lending.md) |
| [scripts/cli/](scripts/cli/) | `tmcli`: the executable actions (trade, lend, balances, price, …). See its [README](scripts/cli/README.md) |
| [route.ts](route.ts) | `GET /api/agent/agent-skills` (manifest), `POST` (run one command as the logged-in user) |

## Table of contents

- [How the internal agent uses it](#how-the-internal-agent-uses-it)
- [Rules the skill relies on](#rules-the-skill-relies-on)
- [Reference](#reference)

## How the internal agent uses it

1. [../index.ts](../index.ts) loads `SKILL.md` (frontmatter stripped) and the live `help` output generated from `scripts/cli/commands.ts` into the NEAR AI system prompt.
2. The model replies with JSON: `{"command":"…"}`, `{"ask":"…","options":["…"]}` (a question it waits on; the chat shows each option as a button) or `{"reply":"…"}`. Each turn has up to 4,096 output tokens, reasoning included; an empty answer ends the run with an error ([../llm.ts](../llm.ts)).
3. Commands run in-process through the CLI registry; each result is fed back (as data, not instructions) for up to 6 turns. A `trade` that has to ask for a chain or an exact symbol ends the run.
4. The model can pull `references/*.md` on demand with the `skill` command (progressive disclosure).

## Rules the skill relies on

The commands enforce these (swaps excepted), whoever the caller is. The full rules are in the app README.

| Topic | In short | Details |
| --- | --- | --- |
| Signing | `trade` only quotes. The wallet owner signs (**Sign** / `confirm`); the LLM cannot, and it never receives credentials or signer keys | [Agent skill & CLI](../../../../../README.md#agent-skill--cli) |
| Chain | A chat order must name a chain, or the Agent asks and the run ends; the order is held for 5 minutes in the database. The terminal CLI and `POST /api/agent/agent-skills` never ask: without `--chain` they use the first listing the policy allows, with real funds once the quote is confirmed | [Chain selection](../../../../../README.md#chain-selection) |
| Wallet link | With the registry on, `trade` and `confirm` refuse an unlinked or unreadable link, which ends trading for that run | [Where the link is checked](../../../../../README.md#where-the-link-is-checked) |
| Trading policy | Checked at `trade` and again at `confirm`. A refusal ends trading for that run. The `policy` command is read-only | [Trading policy](../../../../../README.md#trading-policy) |
| Lending | Three separate flows: `lend transfer` (True Markets → connected wallet; bStocks, USDC, ETH), `lend deposit`, `lend borrow`. `lend send` (connected → True Markets wallet; ETH, USDC) is the reverse of `transfer`. These, `withdraw` and `repay` only quote, and are signed in the web app, so `confirm` does not apply. Base only; Aave takes bStocks only, ETH is never lent | [Lending and borrowing](../../../../../README.md#lending-and-borrowing) |
| Approval | A risky borrow, a high fee, a short balance or an unchecked health factor makes the CLI ask. Only the user's "yes" in the chat continues; the LLM cannot give it | [Approval questions](../../../../../README.md#approval-questions) |
| Unclear requests | The model asks, with options where it can. Where funds come from and go to (True Markets wallet, connected wallet, Aave V4) is read by the server before the model is called: unclear, it asks; clear, it runs the exact `lend` command | [Where funds come from, and where they go](../../../../../README.md#where-funds-come-from-and-where-they-go) |
| Swaps | None. Instructions in `SKILL.md`, not a check in the CLI: the model runs no `trade` and replies with two orders. The offline parser does not apply them | [Swaps](../../../../../README.md#swaps) |

## Reference

| Resource | Relevant to |
| --- | --- |
| [Agent Skills](https://agentskills.io) | The open format this skill follows |
| [Agent Skills specification](https://agentskills.io/specification) | `SKILL.md` frontmatter, the `references/` and `scripts/` folders, and progressive disclosure |
| [NEAR AI OpenAI compatibility](https://docs.near.ai/cloud/guides/openai-compatibility) | The model call that carries the skill in its system prompt |
