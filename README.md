# Agentic Trading using True Markets

An agentic trading app for the True Markets *Call for Builders*: chat with an AI agent to buy or sell stocks and ETFs through the [True Markets Gateway](https://docs.truemarkets.co/gateway). Intent parsing runs confidentially on [NEAR AI Cloud](https://docs.near.ai).

![Architecture](docs/architecture.svg)

**Flow:** create account → prompt an order → NEAR AI parses intent → risk guardrails → Gateway quote/order → sign → execute → settle → result table with transaction hash and block-explorer URL. Each step is shown live in the chat.

## Layout

| Path | Contents |
| --- | --- |
| [app/](app/) | Documentation entry for the app ([app/README.md](app/README.md)) |
| [app/app/](app/app/) | Next.js project (UI, internal agent in `src/app/api/agent`, Gateway client) |
| [docs/architecture.svg](docs/architecture.svg) | Architecture diagram |
| `contracts/`, `scripts/` | Reserved (currently empty) |

## Quick start

```bash
cd app/app && cp .env.example .env.local && npm install && npm run dev
```

Works out of the box in *Simulation mode* without credentials. See [app/README.md](app/README.md) for configuration and security notes.
