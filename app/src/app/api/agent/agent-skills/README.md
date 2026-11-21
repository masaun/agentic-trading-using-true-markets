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
2. The model replies with JSON: `{"command":"…"}` or `{"reply":"…"}`.
3. Commands run in-process through the CLI registry; each result is fed back (as data, not instructions) for up to 6 turns.
4. The model can pull `references/*.md` on demand with the `skill` command (progressive disclosure).

The LLM never receives credentials or signer keys; signing happens only after the wallet owner clicks **Sign** on the quote (`confirm` / `POST /api/agent/confirm`); the LLM can only produce the quote.
