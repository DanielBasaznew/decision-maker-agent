# decision-maker-agent

Five AI agents that do the sales work of a small software business: they find teams, answer them, book calls and place pilot orders, inside the rules of one owner. **A model reads, judges and chooses. Code decides what is allowed, what a price is and whether something has already happened.**

A single chat agent forgets, repeats itself after a crash and can be talked into a discount. This system is built so that it cannot: every act passes a policy check, is written down before it is sent, and waits for the owner where the owner wants to decide.

Project owner and maintainer: **Daniel Basaznew**. 10 Academy, Week 3.

## Results

| | Result | What it is |
| --- | --- | --- |
| [Our own sales week](RESULTS.md#1-the-sales-week) | 8 qualified calls (goal 6), 5 signed pilots (goal 2), no repeated act, $0 | 38 **invented** teams, a **scripted** model, a **simulated** owner |
| [Official market of Sim Hours](RESULTS.md#2-the-official-market-of-sim-hours) | Graded runs: 79, 81, **100, 100 of 100**, the last two with the same program | The real model. All four runs had the same market and seed, so only the first one was unseen |
| [Repeated evaluations](evals/runs/README.md) | 95 % of 39 cases pass every trial, and all 27 critical ones | Scripted model |

What failed on the way and how it was repaired: [FAILURES.md](FAILURES.md). What we claim and what is not proven: [CLAIMS.md](CLAIMS.md).

## Start it and run the sales week

You need Node.js 22.18 or later and Git. No key and no network are needed for these commands after `npm ci`.

```bash
npm ci                                   # install the locked packages
npm run check                            # types, all tests, registry, build, and a start from source and from the build
npm run demo:market -- ../my-sales-week  # the four-week sales week, in about a minute
```

The last command plays 28 simulated days with 38 teams, including outages, a restart, a price change and the owner's stop. It writes conversations, decisions, weekly reports and traces into the new folder. The run that we hand in was made with `--submit` and is in [evals/market/](evals/market/README.md), [traces/](traces/README.md) and [memory/](memory/README.md). Its figures are counted again by `node demo/market/figures.ts 20261224T183220Z-0b5b41e-market-scripted`.

**What does it cost to run?** We paid $0, because the free tier was enough. On the paid tier the whole sales week with 38 teams would cost about $2.35, and one graded run about $0.09 ([how this is counted](evals/costs/README.md), `npm run costs`).

**The operator itself**, for a market of Sim Hours, needs a relay key and a free Gemini key in `.env` ([.env.example](.env.example)):

```bash
npm run operator              # terminal 1
npm run owner -- health       # terminal 2: says whether it is ready, and every problem in words
```

How to start, watch, stop and recover it: [RUNBOOK.md](RUNBOOK.md).

## How it works

An event is stored before anything else happens. Code looks at what is open and gives it to the one agent whose record has the tool for it. The agent gets a fresh context, asks the model and proposes tool calls. Each one goes through the policy gate and, if it reaches somebody outside, through the action ledger. [ARCHITECTURE.md](ARCHITECTURE.md) shows this on two pages.

| Question | Answer |
| --- | --- |
| Which agents are there? | `lead`, `research`, `outreach`, `conversation`, `pilot`: [records](registries/agents/), run by one [executor](src/executor/README.md) |
| Who gives them work? | Code: the [scheduler](src/schedule/README.md) in our own business, the [market desk](src/market/README.md) in a market of Sim Hours. In our own business `lead` also delegates |
| Why LangChain and LangGraph? | They run the loop of model and tools, save where a run is, and pause it for the owner. They do not know whether a mail has left or an approval still counts, so policy, ledger and memory are ours: [executor](src/executor/README.md), [`ADR-13`](planning/ARCHITECTURE_DECISIONS.md) |
| What may they do alone? | [AUTONOMY.md](AUTONOMY.md), enforced by the [policy gate](src/policy/README.md) |
| What do they know and remember? | [CONTEXT.md](CONTEXT.md) |
| How does an act happen only once, also after a crash? | [src/store/README.md](src/store/README.md) |
| What happens when the owner changes a price or a rule? | Every run reads the current record, and open approvals for the old one are closed: [policy](src/policy/README.md), [registries](registries/README.md) |
| How does an order reach delivery? | [src/delivery/README.md](src/delivery/README.md) |
| How are models and costs limited? | [src/model/README.md](src/model/README.md): own request and token limits, a second free model, no paid use |
| How does it work in the market of Sim Hours? | [src/market/README.md](src/market/README.md), [src/endpoint/README.md](src/endpoint/README.md) |

## What is real and what is simulated

| Real | Simulated or not done |
| --- | --- |
| The operator, its agents, policy, ledger, memory and recovery | All customers and companies. No real person, money or message is involved |
| Sim Hours' own market, clock, faults and grading in practice and graded runs | In our sales week also the model and the owner |
| Gemini on the free tier in those runs and in limited trials | Mail, calendar and approvals of our own business are local services |
| The audit of an OpenAPI document (second product) | **No order was placed at the running Week 2 harness**, because an order needs access that only Sim Hours gives. A [copy of its real code](evals/readiness/README.md#product-1-the-week-2-harness) took our order at its front door, built it and delivered it, with a scripted model and world |

Not built: a reader for a real directory of companies, and the hand-over to a colleague whom a prospect names.

## Framework, models and credits

- **Framework:** [LangChain](https://github.com/langchain-ai/langchainjs) 1.6.14 (`createAgent`) and [LangGraph](https://github.com/langchain-ai/langgraphjs) 1.8.2 run the agents, with `@langchain/core` 1.5.7 and `@langchain/langgraph-checkpoint` 1.2.3 (all MIT). Why, and which parts stay ours: [`ADR-13`](planning/ARCHITECTURE_DECISIONS.md).
- **Models:** Gemini 3.5 Flash-Lite, and Gemini 3.1 Flash-Lite when the first cannot answer, on Google's free tier.
- **Other packages:** [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) 1.32.2, [undici](https://github.com/nodejs/undici) 6.29.2 and [Zod](https://github.com/colinhacks/zod) 4.6.7 (MIT). For development [TypeScript](https://github.com/microsoft/TypeScript) (Apache-2.0) and [@types/node](https://github.com/DefinitelyTyped/DefinitelyTyped) (MIT).
- **Ported from Daniel's Week 2 `verified-delivery-harness` at `4d20e97`:** `src/store/db.ts`, `src/log.ts`, `src/util.ts`, `src/context/untrusted.ts`, `src/relay/{connection,limits}.ts` and one redaction test.
- **Adapted from it:** `src/store/{migrations,queue,actions,inbox}.ts`, `src/jobs/worker.ts`, `src/safety/kill-switch.ts`, `src/relay/{items,worker}.ts`, `src/endpoint/{front-door,signature}.ts`, `src/world/destination.ts`, `src/secrets.ts` and `src/model/{gateway,http,ledger,structured,errors}.ts`. Each file names its source, and [WEEK2_REUSE.md](planning/WEEK2_REUSE.md) lists the changes.
- **Own work of this project:** all other files in `src/`, `test/`, `registries/`, `demo/`, `market/` and `evals/`.

## Documents

| For | Read |
| --- | --- |
| The business | [OFFER.md](OFFER.md) and [RULES.md](RULES.md), generated from [registries/](registries/README.md) |
| The design | [ARCHITECTURE.md](ARCHITECTURE.md), [CONTEXT.md](CONTEXT.md), [decisions](planning/ARCHITECTURE_DECISIONS.md) |
| The evidence | [RESULTS.md](RESULTS.md), [AUTONOMY.md](AUTONOMY.md), [FAILURES.md](FAILURES.md), [CLAIMS.md](CLAIMS.md), [evals/](evals/README.md), [traces/](traces/README.md), [memory/](memory/README.md), [market/](market/README.md) |
| Running it | [RUNBOOK.md](RUNBOOK.md) |
| The interim scenarios | [simhours/](simhours/SCENARIOS_EVIDENCE.md) |
| Requirements, criteria and roadmap, as they were planned | [planning/](planning/MASTER_ROADMAP.md) |
| Rules for working on the code | [CLAUDE.md](CLAUDE.md) |

## All commands

| Command | Use |
| --- | --- |
| `npm run operator` | Start the operator. Needs a relay key in `.env` ([.env.example](.env.example)). **How to start, watch, stop and recover it: [RUNBOOK.md](RUNBOOK.md).** |
| `npm run owner -- <command>` | The owner's status, approvals, stop and resume. Without a command it lists them. |
| `npm run watch -- <name of the run>` | Watches a run in the terminal, rings when something needs you, and keeps the evidence at the end. Asks no model |
| `npm run demo:endpoint -- <new file>` | Our own contract check of the endpoint, with a stand-in for the relay |
| `npm run backup -- <new folder>` | A checked copy of the whole state, keys included. `-- --check <folder>` proves that a copy is sound. |
| `npm run export -- <new folder>` | The evidence of a session: conversations, acts, decisions, costs, traces, memory and the forms of events |
| `npm run costs` | Counts again what the recorded model use would cost on the paid tier, and fails when [RESULTS.md](RESULTS.md) says something else. Offline |
| `npm run registry:check` | Validate the registry and confirm that OFFER.md and RULES.md match it |
| `npm run registry:update` | Record new versions after an edit and rewrite both documents |
| `npm run registry:evidence` | Compare every cited evidence file with its hash. Needs the Week 2 repository. |
| `npm run model:check` | Send small test requests to the model provider, six at most in all. Needs the owner's approval for each use. |
| `npm run demo:agents -- <new folder>` | Run the five agents offline with a scripted model: policy decisions, answers of the owner, a killed process, a used-up quota, the kill switch. Writes traces. |
| `npm run demo:agents:live` | Some of the tasks with the real model. **The approved requests were used up on 2026-12-24.** Needs the owner's approval. |
| `npm run demo:discovery -- <new folder>` | Find, qualify and reject invented teams offline with a scripted model. Writes a summary and traces. |
| `npm run demo:discovery:live` | Research on a few invented teams with the real model. **The approved requests were used up on 2026-12-24.** Needs the owner's approval. |
| `npm run demo:sales -- <new folder>` | Invented sales conversations offline with a scripted model: agreed, declined, price change, refused discount. Writes a summary and traces. |
| `npm run demo:delivery -- <new folder>` | Both products from the first message to the delivery, offline: approval, rejection, no free place, repeats, a lost answer and a killed process. Writes a summary and traces. |
| `npm run demo:operation -- <new folder>` | Four weeks in which the operator works by itself, offline: reminders, expiry, quota, a killed process, the kill switch, a changed price. Writes a summary, weekly reports and traces. |
| `npm run demo:market -- <new folder>` | Four weeks of the simulated market, offline with a scripted model, in about a minute. With `--record` it records the run as evidence. |
| `npm run evals -- <name>` | All 39 cases in repeated trials, offline with a scripted model, in about four minutes. Records the results, so it needs a committed state; `--try <folder>` does not. |
| `npm run evals:live -- <compare\|plan\|talk\|late> [rehearse]` | Chosen tasks with the real model. `rehearse` sends nothing. **76 of the 80 approved requests were used on 2026-12-24.** Needs the owner's approval. |
| `npm run demo:market:live -- <first or rest>` | Six teams of that market with the real model. **The 40 approved requests were used up on 2026-12-24.** Needs the owner's approval. |
| `npm run demo:sales:live -- <first\|rest> [rehearse]` | Research, conversations and an order with the real model. `rehearse` sends nothing. **The approved requests were used up on 2026-12-24.** Needs the owner's approval. |
| `npm run demo:readiness -- <new folder> [rehearse]` | Both products and the difficult cases with the real model, eight invented teams. `rehearse` sends nothing. Needs the owner's approval. |
| `npm run demo:desk -- <new folder> [rehearse]` | The market desk with the real model in an invented market of twelve companies, about six minutes. `rehearse` sends nothing, `--only=c03,c04` takes just these. Needs the owner's approval. |
| `npm run demo:desk:faults -- <new file> [trials]` | Repeated runs of the market desk with faults drawn by chance, offline with a scripted model. 24 trials take about three minutes. |
| `npm run demo:audit` | Run the OpenAPI audit demonstration |
| `npm run demo:memory -- <new folder>` | Write example contexts, memory files and compaction sizes, from invented data |

`npm run typecheck`, `npm test` and `npm run build` also work alone. Only `operator`, `model:check`, `demo:readiness`, `demo:desk` and the `:live` commands need a key and the network, and those that ask a model need the owner's approval for each use.

## Source layout

| Path | Purpose |
| --- | --- |
| `src/main.ts`, `src/smoke.ts` | The check of the machine and the configuration |
| `src/serve.ts`, `src/program.ts` | The operator program |
| `src/endpoint/`, `src/relay/` | The operator contract and its two transports. [How it works, with a diagram](src/endpoint/README.md). |
| `src/services/`, `src/tools/`, `src/world/` | Local services, the tools of the agents, and where a token may be sent |
| `src/config.ts` | Settings from the environment |
| `registries/` | The business configuration, the source of truth for goal, rules, products and agents. [How to change it](registries/README.md). |
| `src/registry/` | Schemas, validation, loading, document generation and evidence check |
| `demo/openapi-audit/` | The [demonstration](demo/openapi-audit/README.md) behind the second product |
| `src/store/` | SQLite: migrations, events, runs, queue, graph state and action ledger. [How it works and what it guarantees](src/store/README.md). |
| `src/jobs/` | The worker that holds the lease of a run, the loop that keeps it busy, and the way from a market event to an agent |
| `src/executor/` | The shared executor of the agents. [How it works, with a diagram](src/executor/README.md). |
| `src/actions/` | The only way to cause an outside effect: send, reconcile or ask the owner. Also the interface for service adapters. |
| `src/discovery/` | Who a listing is about, whether a team fits, and who comes first. [How it works, with a diagram](src/discovery/README.md). |
| `src/sales/` | Who may be written to, what a message says, and whether an offer was accepted. [How it works, with a diagram](src/sales/README.md). |
| `src/delivery/` | The order, the two delivery channels, tracking and reports. [How it works, with a diagram](src/delivery/README.md). |
| `src/schedule/` | What starts by itself, forecasts, corrections and the weekly report. [How it works, with a diagram](src/schedule/README.md). |
| `src/market/` | Work in the market of a Sim Hours session. [How it works, with a diagram](src/market/README.md). |
| `src/memory/` | Scoped memory: entries, permissions of an agent, readable files and snapshots. [How it works](CONTEXT.md). |
| `src/context/` | Builds an agent's context from its recipe, within its budget |
| `src/model/` | The model gateway: requests, limits, ledger, checked proposals. [How it works](src/model/README.md). |
| `demo/endpoint/` | The recorded contract check |
| `demo/agents/` | Mock tools and the demonstration of the five agents |
| `demo/discovery/` | The invented market and the demonstration of discovery |
| `demo/sales/` | Invented conversations, their script and the live check |
| `demo/delivery/` | Both ways to deliver, with a stand-in for the harness and the comparison with the real one |
| `demo/readiness/` | Both products and the difficult cases with the real model |
| `demo/desk/` | The market desk with the real model in an invented market |
| `demo/operation/` | Four weeks of operation behind the real endpoint |
| `demo/market/`, `demo/evals/` | The simulator of the market, and the evaluation cases with their checks |
| `demo/memory/` | An invented sales conversation, for tests and evidence |
| `src/policy/` | The policy gate: rules, decisions and what a text says. [How it works, with a diagram](src/policy/README.md). |
| `src/owner/` | Who is the owner, the commands only they can give, and their command line |
| `src/operator.ts` | Puts the parts together, so that every act passes the gate |
| `src/ops/` | Health, usage and events for the owner, backup and export |
| `src/safety/` | Offline guard and kill switch |
| `src/log.ts`, `src/util.ts` | Redacting logger; hashing, clock and delay helpers |
| `test/` | Tests. `test/setup/offline.ts` blocks the network for all of them. |
| `evals/`, `traces/`, `memory/`, `market/` | Evidence and data. Each README gives its convention and status. |
