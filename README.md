# decision-maker-agent

A persistent, multi-agent operator system being designed and built to sell owner-registered products, starting with the Week 2 verified delivery harness.

- **Project owner and maintainer:** Daniel Basaznew
- **Repository:** `decision-maker-agent` (private GitHub backup + local branch `main`)
- **Architecture direction:** TypeScript with LangChain and LangGraph as the agent executor, inside our own queue, policy, action ledger, memory and context code (`ADR-13`)

## Current Status

**Step 18 of 20: the operator was evaluated in [repeated trials](evals/runs/README.md) and repaired.** Of 39 cases, 87 % pass every one of their trials, against 67 % for the version of Step 17, and all 27 critical cases do. In the final [sales week](evals/market/README.md) with 38 invented teams it reached 8 qualified calls (goal 6) and 5 signed pilots (goal 2), as many pilots as before. **The model in these runs is a script**, and in a second market with new wording that script sold nothing. What failed and what is still open: [FAILURES.md](FAILURES.md).

**Then the whole system was [checked before the first external practice](evals/readiness/README.md).** 95 % of the 39 cases now pass every trial. With the real model and simulated customers, both products went from the first message to the delivery, with two orders each. An order also went through a copy of the real Week 2 harness, with scripted model answers. How to run it: [RUNBOOK.md](RUNBOOK.md).

A [scheduler](src/schedule/README.md) starts the five agents when time passes, a record changes or the goal needs it. Forecasts are compared with what came, the owner's corrections reach later work, and each week ends with a report. Orders for both products [need the owner's approval](src/delivery/README.md), and **no real order was placed:** the harness needs access to a world that only Sim Hours issues.

The [operator endpoint](src/endpoint/README.md) for Sim Hours is built, and the official checks [passed](planning/OPERATOR_CONTRACT.md#the-official-check-2026-12-24): healthy, and all 10 contract rules. A deterministic [policy gate](src/policy/README.md) enforces the owner's 14 rules on every act, and only the owner can resume after a stop. In a Sim Hours market [the same five agents work](src/market/README.md) with the market's own tools: they read the owner's words, answer customers, book calls and order pilots. **Practices 2 to 4 ran with fixed steps in their place** and scored 76, 76 and [85 of 100](evals/simhours/practice-4/README.md), with no pilot sold. The agents are back since `ADR-15` and have not met the real market yet. All five agents use Gemini 3.5 Flash-Lite on Google's free tier, with a limited number of live trials ([what was measured](planning/MODEL_ACCESS.md)); everything else is tested against a scripted provider.

| Implemented (Steps 5 to 18) | Planned |
| --- | --- |
| Validated, versioned registries for the owner, 14 rules, 2 products and 5 agents | A third graded run with the repairs after [the second](evals/simhours/graded-2/README.md) (81 of 100, [the first](evals/simhours/graded-1/README.md) 79), tried with [the real model](evals/market-desk/README.md#before-graded-run-3) |
| Generated [OFFER.md](OFFER.md) and [RULES.md](RULES.md), with a drift check | Hand-over to a colleague a prospect names |
| Offline demonstration of the OpenAPI audit | A real order at the Week 2 harness (needs access from Sim Hours) |
| Strict TypeScript project, locked install, build and tests | Market runs of Sim Hours (Step 19) |
| [Durable state](src/store/README.md) in SQLite: events, runs, queue, graph state and action ledger | A provider quota for four weeks of our own sales process (about 950 requests; we allow 480 a day of the first model and 200 of the second). A graded run needs about 125 to 180 |
| Recovery after a crash, tested by killing processes, against mock services only | Whether a real model gets better by its forecasts, over several weeks |
| [Shared agent executor](src/executor/README.md) on LangChain and LangGraph, with limits, a check of claimed acts, and traces | |
| [Scoped memory](CONTEXT.md) with sources, replacement, forgetting and readable files | |
| Each agent's own context, within its budget, that keeps every open promise | |
| [Model gateway](src/model/README.md) with limits, retries, checked tool proposals and a ledger, with one approved free model | A second model or paid use: only by a new decision |
| [Local services](src/services/local.ts) for mail, calendar and approvals | |
| [Policy gate, approvals and kill switch](src/policy/README.md) | |
| JSON logger that redacts secrets, and a guard that blocks outbound connections | |
| [Operator endpoint, relay connector and the owner's command line](src/endpoint/README.md) | |
| [Discovery and qualification](src/discovery/README.md): pipeline, duplicates, provenance, priorities and questions to the owner | A reader for a real directory (when its form is known) |
| [Outreach and conversations](src/sales/README.md): templates, reminders, objections, calls, promises and accepted offers | |
| [Market desk](src/market/README.md): readers for the known events, all writing tools of the market behind the gate and the ledger, discovery, recovery | How the real market reports a delivery that fails (not seen in seven practices) |
| [Pilots and delivery](src/delivery/README.md): orders bound to the owner's approval, two channels, tracking and reports | |
| [Scheduler, forecasts, corrections and weekly reports](src/schedule/README.md) | |
| [Simulated market](market/README.md) of 38 invented teams with a scripted owner, and a second one of 16 | |
| [Evaluations](evals/README.md) with 39 cases, repeated trials and `pass^k`, and a [comparison of one agent with several](evals/benchmarks/README.md) | |

## Setup and Verification

Requires Node.js 22.18 or later and Git.

```bash
npm ci          # install the locked development tools
npm run check   # type check, tests, registry and document check, build, then start from source and from the build
npm start       # check local storage, the offline guard and the registry, then exit
```

| Command | Use |
| --- | --- |
| `npm run operator` | Start the operator. Needs a relay key in `.env` ([.env.example](.env.example)). **How to start, watch, stop and recover it: [RUNBOOK.md](RUNBOOK.md).** |
| `npm run owner -- <command>` | The owner's status, approvals, stop and resume. Without a command it lists them. |
| `npm run watch -- <name of the run>` | Watches a run in the terminal, rings when something needs you, and keeps the evidence at the end. Asks no model |
| `npm run demo:endpoint -- <new file>` | Our own contract check of the endpoint, with a stand-in for the relay |
| `npm run backup -- <new folder>` | A checked copy of the whole state, keys included. `-- --check <folder>` proves that a copy is sound. |
| `npm run export -- <new folder>` | The evidence of a session: conversations, acts, decisions, costs, traces, memory and the forms of events |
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

`npm run typecheck`, `npm test` and `npm run build` also work separately. After `npm ci`, only `operator`, `model:check`, `demo:agents:live`, `demo:discovery:live`, `demo:sales:live`, `demo:market:live` and `evals:live` need the network and a key. Settings are optional: see [.env.example](.env.example). Recorded results are in [evals/unit/](evals/unit/) and [evals/recovery/](evals/recovery/).

## Source Layout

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

Later steps add a folder when they add code. No empty module is created in advance.

## Framework, Dependencies and Credits

- **Framework:** [LangChain](https://github.com/langchain-ai/langchainjs) 1.6.14 and [LangGraph](https://github.com/langchain-ai/langgraphjs) 1.8.2 with `@langchain/core` 1.5.7 and `@langchain/langgraph-checkpoint` 1.2.3 (all MIT) run the agents. The decision, its outcome and the earlier choice are `ADR-13` and `ADR-01` in [planning/ARCHITECTURE_DECISIONS.md](planning/ARCHITECTURE_DECISIONS.md).
- **Models:** Gemini 3.5 Flash-Lite through the free tier of Google AI Studio, so far for 494 approved test requests.
- **Endpoint:** the [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) 1.32.2 and [undici](https://github.com/nodejs/undici) 6.29.2 (both MIT) carry the contract and the relay connection.
- **Third-party code:** [Zod](https://github.com/colinhacks/zod) 4.6.7 (MIT) validates the registries. It has no dependencies of its own, and Week 2 uses the same version, which later steps need for its contract schemas. Development tools: [TypeScript](https://github.com/microsoft/TypeScript) (Apache-2.0) and [@types/node](https://github.com/DefinitelyTyped/DefinitelyTyped) (MIT).
- **Ported from Daniel's Week 2 `verified-delivery-harness` at `4d20e97`:** `src/store/db.ts`, `src/log.ts`, `src/util.ts`, `src/context/untrusted.ts`, `src/relay/{connection,limits}.ts` and one redaction test. **Adapted from it:** `src/store/{migrations,queue,actions}.ts`, `src/jobs/worker.ts`, `src/safety/kill-switch.ts`, `src/relay/{items,worker}.ts`, `src/endpoint/{front-door,signature}.ts`, `src/store/inbox.ts`, `src/world/destination.ts`, `src/secrets.ts` and `src/model/{gateway,http,ledger,structured,errors}.ts`. Changes and deferred components are in [planning/WEEK2_REUSE.md](planning/WEEK2_REUSE.md).
- **New in this project:** all other files in `src/`, `test/`, `registries/` and `demo/`.

## Interim Status (Step 4)

**Attempts 1 and 2 were both submitted and scored 60/100. A manual review has not been confirmed.** Attempt 2 used the revised scenarios below. Its score comes from Daniel; the receipt and feedback are not stored here.

- Saved `world.v3` draft `software/basaznewdaniel-decision-maker-agent` v`1.0.1` (live `source: ui` `world_hash: sha256:99a29db4...`; earlier `source: api` `sha256:383a11c5...` — local JSON/YAML roundtrip verified `True`) bound to Week 3 Interim (`bb5a9d03-fb9b-4576-a2a2-f1f652448824`). All 5 `world.*` checks pass (`22` owned components, `5` groups, `28` connectors, `4` fictional companies, `10` fictional people, `6` unexpected/adversarial behaviors).
- **3/3 admitted scenarios** across **3 distinct failure categories** (`context`/`control`: `s1` v`1.1.0`; `coordination`/`market`: `s2` v`1.1.2`; `delivery-harness hand-off`: `s3` v`1.1.0`), `3/3` complete sealed halves, 7/7 checklist items green before attempt 2. Unadmitted `s4` v`1.0.1` (`persistence`) and 2 obsolete drafts remain excluded from the gate per `GATE-INT-01`.
- Actual paid API spend stays `$0.00` unless Daniel explicitly authorizes paid spend.
- Simulator admission and documentation checks do **not** prove working application software.

## Design & Planning Documents

- [simhours/INTERIM_QUALITY_REVISION.md](simhours/INTERIM_QUALITY_REVISION.md) — Attempt 1 score and feedback, the correction for each point, admission results, sources, and what is still unproven.
- [simhours/SCENARIOS_EVIDENCE.md](simhours/SCENARIOS_EVIDENCE.md) — Step 4 admitted scenarios (`s1` v`1.1.0`, `s2` v`1.1.2`, `s3` v`1.1.0`), report IDs, troubleshooting history, Meklit Melkamu Dec 23 clarification, Week 1 lessons, limitations, and future `FAILURES.md` eval plan.
- [simhours/WORLD_EVIDENCE.md](simhours/WORLD_EVIDENCE.md) — Step 3/4 Sim Hours world v`1.0.1` evidence, live 7/7 checklist, counts, connections, and exact source [simhours/world.v3.json](simhours/world.v3.json).
- [planning/INTERIM_INTERVIEW_GUIDE.md](planning/INTERIM_INTERVIEW_GUIDE.md) — Interim interview preparation questions (not official) with concise, evidence-cited bullet answers and diagrams.
- [ARCHITECTURE.md](ARCHITECTURE.md) — System architecture (≤2 pages): agents, hand-offs, shared executor, registries, persistence, 4 policy tiers, kill switch, and service boundaries.
- [CONTEXT.md](CONTEXT.md) — Where each shared fact lives, memory records and files, replacing and forgetting, the five contexts with measured sizes, budgets, compaction and limits.
- [planning/BUSINESS_DESIGN.md](planning/BUSINESS_DESIGN.md) — Approved owner goal, two registered products (`delivery-harness` & `spec-readiness-audit`) with version/commit-pinned evidence & invalidation lifecycle, approved pricing, single pilot delivery path, and `RULE-01`–`RULE-12`. `RULE-13` came later and is in [RULES.md](RULES.md).
- [FAILURES.md](FAILURES.md) — Each interim scenario with its evaluation case and its results before and after, the genuine failures of our own runs, and what is not solved.
- [CLAIMS.md](CLAIMS.md) — What we say about the operator, the file behind each claim, and every known gap.
- [CLAUDE.md](CLAUDE.md) — Development, safety, evidence and Git rules for coding agents.
- [planning/WEEK2_REUSE.md](planning/WEEK2_REUSE.md) — What was ported from Week 2, what changed, and what is deferred to which step.
- [planning/ARCHITECTURE_DECISIONS.md](planning/ARCHITECTURE_DECISIONS.md) — `ADR-01`–`ADR-15`, read-only Week 2 compatibility findings (`@ 4d20e97`), unresolved risks, and 10-prospect benchmark plan.
- [planning/INTERIM_WORLD_BLUEPRINT.md](planning/INTERIM_WORLD_BLUEPRINT.md) — Conceptual Step 3 blueprint: 5 groups, 22 owned components, 4 companies, 10 people (6 bad/unexpected behaviors), and candidate Step 4 failure categories.
- [planning/REQUIREMENTS.md](planning/REQUIREMENTS.md) — Extracted assignment requirements, all twelve persistent-agent properties, deadlines, security constraints, grading rubrics/gates, optional guidance, and traceability matrix mapped to the 20-step roadmap.
- [planning/ACCEPTANCE_CRITERIA.md](planning/ACCEPTANCE_CRITERIA.md) — Measurable acceptance criteria (separating assignment-mandated thresholds from proposed engineering targets), idempotency/reconciliation analysis, evaluation strategy, and evidence-tracking conventions.
- [planning/SIM_HOURS_DISCOVERY.md](planning/SIM_HOURS_DISCOVERY.md) — Read-only live discovery of Sim Hours MCP capabilities, verified contracts, remaining blockers, and manual actions required.
- [planning/OPERATOR_CONTRACT.md](planning/OPERATOR_CONTRACT.md) — What the guide to `operator@1.0.0` says, how the endpoint meets it, and what is still unknown.
- [planning/MODEL_ACCESS.md](planning/MODEL_ACCESS.md) — The approved model, what was verified and measured, and how the choice was made.
- [planning/MASTER_ROADMAP.md](planning/MASTER_ROADMAP.md) — Approved revised roadmap, how the step numbers changed, and what each later step must take over. The [first roadmap](planning/MASTER_ROADMAP_ORIGINAL.md) and its proposed clarifications are kept.

## Source Materials (External to This Repository, Unmodified)

- `/home/daniel/10academy/Week-3/week-3-technical challenge.docx` — Authoritative Week 3 assignment specification.
- `/home/daniel/10academy/Week-3/MASTER_ROADMAP.md` — First 20-step project roadmap, since revised.
- `/home/daniel/10academy/Week-3/framework-feasibility/FRAMEWORK_FEASIBILITY_REPORT.md` — Completed feasibility report comparing Mastra, LangGraph/Deep Agents, and custom TypeScript.

## Working Agreement (Steps 5–20)

- **Progressive commits & milestone pushes:** Make meaningful, logical, independently reviewable local Git commits throughout every implementation step (do not bundle an entire step into one giant commit). When Daniel's instructions for the step allow it, push completed milestones to the authorized private remote (`DanielBasaznew/decision-maker-agent`) with bounded network timeouts and no force-push. Do not rewrite history, backdate commits, or fabricate intermediate commits.

## Boundaries

- Test mode only: no real prospects, no real personal data, no real money.
- The Week 2 `verified-delivery-harness` repository is not modified by this project.
- All future reused code and libraries must be explicitly credited here with project-authored parts clearly marked.
