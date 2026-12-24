# CLAUDE.md

Instructions for any coding agent working in this repository. Read [README.md](README.md) for current status, [ARCHITECTURE.md](ARCHITECTURE.md) and [CONTEXT.md](CONTEXT.md) for the approved design, and [planning/MASTER_ROADMAP.md](planning/MASTER_ROADMAP.md) for the 20 steps and what each must take over from earlier ones.

## Scope

- Do only the step Daniel approved, then stop and report. Do not build ahead for later steps.
- The architecture is decided (`ADR-13`): LangChain `createAgent` on LangGraph as the shared executor, inside our own queue, policy, ledger, memory and context code. Do not reopen it without a concrete blocker.
- Prefer an existing file, a Node built-in or a Week 2 component to new code. Add a dependency only when the current step uses it, with an exact version.
- Leave unrelated changes alone. Preserve planning documents, `simhours/` and recorded evidence.

## Code

- Node.js 22.18 or later, ES modules, strict TypeScript run directly by Node. Use only erasable syntax: no enums, namespaces or parameter properties. Import local files with their `.ts` extension.
- Run `npm run check` before every commit. Add tests for new behaviour, including the failure case.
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
- A tool is a `read`, a `record` or an `act`. An `act` only describes what to send. The runtime builds its identity from the tool and the stored event it answers ([identity.ts](src/actions/identity.ts)). No input of a tool may name an act.
- What a prospect reads goes through [wording.ts](src/messages/wording.ts): claims, limitations and prices are references that become the registry's own words.
- Every tool call goes through `AgentRun.useTool` and the gate. Never give LangChain a tool function that does something.
- Do not set LangGraph's `maxConcurrency`: it loses tool calls. Do not switch LangSmith tracing on.

## Policy and owner

- Follow [src/policy/README.md](src/policy/README.md). Build the operator only with `assembleOperator` ([operator.ts](src/operator.ts)). Never build an `ActionRunner` or a `PolicyGate` elsewhere, and never call a service outside the runner.
- What a condition leads to is decided in `rules.json`, not in code. A new condition needs its detector in [conditions.ts](src/policy/conditions.ts) in the same change.
- What only the owner may do takes an `OwnerProof`. Only [the owner boundary](src/owner/boundary.ts) makes one. No agent, tool or message may reach the owner's key or approve anything.
- An approval never lifts a rule that says `never` or a taken place. Do not pass an answer through a LangGraph interrupt: wake the run, and the gate asks again.
- Everything that starts work, writes for a run or sends has to stop while the kill switch is on. Reading must still work.

## Models

- Follow [src/model/README.md](src/model/README.md). Call a model only through `ModelGateway`. Models, limits and approval live in `registries/models.json`.
- The only approved model is `gemini-3.5-flash-lite` on the free tier, for all five agents (`DEC-09`). Do not add a fallback, another provider or a subscription.
- Do not run `npm run model:check` or `npm run demo:agents:live`, or send any other real request, without Daniel's approval for that use. Record usage and cost only as the provider reports them.
- Nothing sent to a provider may name Daniel or another real person.
- Never run a proposal from `rejectedCalls`. A valid proposal still has to pass the policy gate.

## Safety

- Sandbox only: no real prospects, personal data, money or external delivery. Paid model spend stays at $0.00 unless Daniel approves it.
- Tests and default runs stay offline. Do not remove or bypass [the offline guard](src/safety/offline-guard.ts). An external mode needs its own approved step.
- Never commit, log or print secrets. Settings go in `.env`, which Git ignores; document new ones in `.env.example` without values.
- Never modify the Week 1 or Week 2 repositories. Do not reuse their credentials.
- Do not submit anything to Sim Hours or start a graded run. Daniel does that.
- Limits on what agents may do belong in deterministic code, not in prompts.

## Evidence

- Never invent, edit or backdate a result. Report failures and skipped checks.
- Follow the conventions in [evals/](evals/README.md), [traces/](traces/README.md), [memory/](memory/README.md) and [market/](market/README.md).
- Documents must separate what works now from what is planned.

## Git

- Small, tested commits with Conventional Commit messages (`feat:`, `fix:`, `test:`, `docs:`, `chore:`).
- Do not amend, squash, rebase or force-push existing history.
- Push only when Daniel's instructions for the current step allow it.
