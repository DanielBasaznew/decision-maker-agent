# CLAUDE.md

The one authoritative set of working instructions for this repository, for people and coding tools alike. A brief from Daniel does not have to repeat them, and may override them for one step. There is no second file: a tool that looks for another name (such as `AGENTS.md`) reads this one. Read [README.md](README.md) for current status, [ARCHITECTURE.md](ARCHITECTURE.md) and [CONTEXT.md](CONTEXT.md) for the approved design, and [planning/MASTER_ROADMAP.md](planning/MASTER_ROADMAP.md) for the 20 steps and what each must take over from earlier ones.

## Working agreement

Daniel Basaznew owns the project, makes the decisions and is the responsible maintainer.

- **One approved step at a time.** Follow the roadmap. Do the step Daniel approved, stop at its boundary, and report. Do not build ahead.
- **Keep what works.** Extend existing code. No unrelated refactoring, rewrites or reopened decisions without a concrete blocker. The architecture is decided (`ADR-13`): LangChain `createAgent` on LangGraph as the shared executor, inside our own queue, policy, ledger, memory and context code.
- **Prefer what exists**: a file here, a Node built-in, a Week 2 component, then an established library. Add a dependency only when the current step uses it, with an exact version.
- **Commit locally, never push** without Daniel's approval for that push.
- **Week 1 and Week 2 repositories are read-only.** Do not reuse their credentials.
- **Additional API spending is zero.** No paid model, provider, service or subscription. A real model request needs Daniel's approval for that use.
- **Protect secrets and personal data.** Never commit, log, print or send them.
- **Preserve evidence.** Never invent, edit or backdate a result. Record a material architectural decision once, in [planning/ARCHITECTURE_DECISIONS.md](planning/ARCHITECTURE_DECISIONS.md), and a business decision in [planning/ACCEPTANCE_CRITERIA.md](planning/ACCEPTANCE_CRITERIA.md).
- **Attribution**: Daniel in commits and documents, and technical credits for reused work. No unnecessary references to AI assistants.
- **Our own restrictions** on the business may be loosened without asking again, within the limits of `DEC-24` in [ACCEPTANCE_CRITERIA.md](planning/ACCEPTANCE_CRITERIA.md).
- **Challenge** a questionable instruction with a short reason before following it.

**Report** only: what changed, commit SHAs, test results, known limits, genuine blockers, decisions that have consequences, and what Daniel has to do by hand.

## Verification

- While building: run the tests of the part you change (`node --import ./test/setup/offline.ts --test test/<part>/*.test.ts`) and `npm run typecheck`. Each commit passes both.
- A new owner rule, or a failure worth remembering, gets a case in [evals/cases/](evals/README.md). Do not change a case or the stand-in to make a version pass, and leave recorded runs as they are.
- At the end of a step: run `npm run check` once in full, in a fresh clone when files or dependencies were added.
- New behaviour gets a test, including the failure case.
- Reuse earlier evidence that is still valid instead of producing it again.
- Fault injection, process kills and mutation testing are for a new material risk: something that could repeat or lose an outside act, bypass the policy, or leak a secret.
- Write each fact in one document and link to it.

## Code

- Node.js 22.18 or later, ES modules, strict TypeScript run directly by Node. Use only erasable syntax: no enums, namespaces or parameter properties. Import local files with their `.ts` extension.
- A file ported from Week 2 starts with its source path, commit and changes, and is listed in [planning/WEEK2_REUSE.md](planning/WEEK2_REUSE.md).

## Business configuration

- `registries/` is the only source of prices, limits, rules, claims and agent definitions. Do not repeat these values in code, prompts or tests of behaviour. Follow [registries/README.md](registries/README.md) for every change.
- Prices, discounts, rules and product claims change only on Daniel's decision. Never edit `OFFER.md`, `RULES.md` or `registries/versions.json` by hand.
- A new claim needs evidence that somebody has read. When you build something the catalog lists as `planned`, mark it `implemented` in the same change.
- Critical configuration that is missing or unclear stops the program. Never add a permissive default.

## Durable state

- Follow [src/store/README.md](src/store/README.md). Every outside effect goes through `ActionRunner`; never call a service directly.
- Migrations are append-only.
- Graph checkpoints hold where a run has got to, never business facts. LangGraph is the only system that records a run's progress. Do not add a second one.
- An adapter states only the idempotency and lookup that its service really guarantees. If you are not sure, leave it out.

## Memory and context

- Follow [CONTEXT.md](CONTEXT.md). SQLite is the only place that is written; the memory files are made from it.
- Agent code gets an `AgentSession`, never `Memory`. What an agent may see is changed in its record, not in code.
- Do not copy a registry fact or a sent message into memory. Do not store an assembled context or a summary for later use.
- Anything that may repeat a prospect's words is `untrusted` in the catalog. Never cut a mandatory item to make a context fit.

## Executor

- Follow [src/executor/README.md](src/executor/README.md). LangChain and LangGraph are imported only in `graph.ts` and `saver.ts`. No file there names an agent.
- A tool is a `read`, a `record`, an `act`, or for the market of a session a `session` tool ([tools.ts](src/market/tools.ts)), whose acts are named by code. An `act` only describes what to send. The runtime builds its identity from the tool and the stored event it answers ([identity.ts](src/actions/identity.ts)). No input of a tool may name an act.
- What a prospect reads goes through [wording.ts](src/messages/wording.ts): claims, limitations and prices are references that become the registry's own words.
- Every tool call goes through `AgentRun.useTool` and the gate. Never give LangChain a tool function that does something.
- Do not set LangGraph's `maxConcurrency`: it loses tool calls. Do not switch LangSmith tracing on.

## Discovery

- Follow [src/discovery/README.md](src/discovery/README.md). What has to be known, and which answer fits, is decided in `registries/discovery_strategy.json`. A model only says what a text states, with the quote. Code decides the fit, the product and the priority.
- Write only to teams that `readyForOutreach()` returns. Never merge two teams on half a match.

## Sales

- Follow [src/sales/README.md](src/sales/README.md). Whom we may write to, whether an offer was accepted and which terms count is decided by code from stored facts. An agent only chooses and quotes.
- A sentence that is said often belongs in `registries/messages.json`, not in a prompt or in code. Only Daniel approves that record.
- An acceptance orders nothing. The pilot workflow starts from `accepted()`.
- Token, turn and context limits of the agents change only on Daniel's decision.

## Delivery

- Follow [src/delivery/README.md](src/delivery/README.md). An order is made from the records by `orderFor` and compared again before it is sent. No agent writes any part of it.
- An order with an unknown result is looked up, or the owner settles it. Never send it again because an answer is missing.
- Do not connect the harness in `program.ts` without an approved step. Never change Week 2 to make something fit.
- A new channel implements `DeliveryChannel` and is named in the catalog and in the product's record.

## Schedule

- Follow [src/schedule/README.md](src/schedule/README.md). What starts by itself is started by `Scheduler`, through the queue, and named after its cause. Add no timer and no second scheduler.
- Never move business time. Only an event of the simulation does. Leases, retries and quotas use `store.wall`.
- Two things can happen at the same business time, so never decide by it which came first.
- A forecast that was recorded is never changed. A correction of the owner says how to work and allows nothing.

## Policy and owner

- Follow [src/policy/README.md](src/policy/README.md) and, for everything that Sim Hours calls, [src/endpoint/README.md](src/endpoint/README.md). Build the operator only with `assembleOperator` ([operator.ts](src/operator.ts)). Never build an `ActionRunner` or a `PolicyGate` elsewhere, and never call a service outside the runner.
- What a condition leads to is decided in `rules.json`, not in code. A new condition needs its detector in [conditions.ts](src/policy/conditions.ts) in the same change.
- What only the owner may do takes an `OwnerProof`. Only [the owner boundary](src/owner/boundary.ts) makes one. No agent, tool or message may reach the owner's key or approve anything.
- An approval never lifts a rule that says `never` or a taken place. Do not pass an answer through a LangGraph interrupt: wake the run, and the gate asks again.
- Everything that starts work, writes for a run or sends has to stop while the kill switch is on. Reading must still work.

## Models

- Follow [src/model/README.md](src/model/README.md). Call a model only through `ModelGateway`. Models, limits and approval live in `registries/models.json`.
- The only approved model is `gemini-3.5-flash-lite` on the free tier, for all five agents (`DEC-09`). Do not add a fallback, another provider or a subscription.
- `npm run model:check`, `npm run evals:live` and every `demo:*:live` command send real requests: only with approval. Record usage and cost only as the provider reports them.
- Nothing sent to a provider may name Daniel or another real person.
- Never run a proposal from `rejectedCalls`. A valid proposal still has to pass the policy gate.

## Safety

- Sandbox only: no real prospects, personal data, money or external delivery.
- Tests and default runs stay offline. `npm run operator` may reach Sim Hours and, with `DMA_OPERATOR_MODEL=on`, the approved model provider, and nothing else. Daniel decides when it runs with a real key. How to run it: [RUNBOOK.md](RUNBOOK.md).
- Do not write a reader for an event or an adapter for a market tool before its real form has been seen. Do not remove or bypass [the offline guard](src/safety/offline-guard.ts). An external mode needs its own approved step.
- Settings go in `.env`, which Git ignores; document new ones in `.env.example` without values.
- Do not submit anything to Sim Hours or start a graded run. Daniel does that.
- Limits on what agents may do belong in deterministic code, not in prompts.

## Evidence

- Report failures and skipped checks. Leave planning records, `simhours/` and recorded evidence as they are.
- Follow the conventions in [evals/](evals/README.md), [traces/](traces/README.md), [memory/](memory/README.md) and [market/](market/README.md).
- Documents must separate what works now from what is planned.

## Git

- Small, tested commits with Conventional Commit messages (`feat:`, `fix:`, `test:`, `docs:`, `chore:`).
- Do not amend, squash, rebase or force-push existing history.
