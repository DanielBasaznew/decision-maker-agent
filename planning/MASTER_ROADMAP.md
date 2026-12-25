# Master Roadmap

The revised 20-step roadmap that Daniel Basaznew approved on 2026-12-23, copied word for word, followed by our notes: how the step numbers changed, and what later steps must take over from the readiness audit. The [first roadmap](MASTER_ROADMAP_ORIGINAL.md) is kept as a record.

---

# Week 3 Technical Challenge — Operator Agent

**Architecture:** Hybrid TypeScript architecture with LangChain and LangGraph

**Implementation agent:** Claude Code

**Technical lead:** ChatGPT

**Project owner:** Daniel Basaznew

**Current progress:** 18/20 steps completed (90%)

## Project objective

Build a persistent, multi-agent operator system that sells registered products, manages prospects, coordinates approved pilots and learns from outcomes while operating within owner-defined policies.

## Architecture decision

Following practical feasibility experiments and a comparative review of our existing implementation, we selected a hybrid architecture.

- **LangChain:** Shared agent executor, model and tool calling, structured outputs and agent execution.
- **LangGraph:** Internal workflow orchestration, durable graph checkpoints, approval interruptions and recovery.
- **Custom TypeScript:** Registries, scoped memory, context engineering, durable queues, business policies, action ledger and service adapters.
- **Week 2 infrastructure:** Reuse compatible model gateway, cost tracking, rate limits and Factory contract v1 delivery integration.

Retain existing components where they provide genuine value. Replace redundant components only after their alternatives are verified.

---

# Phase 1 — Design and Interim Submission

**Deadline:** Wednesday, December 23, 2026, at 11:00 PM Ethiopian time.

- [x]  **Step 1 — Requirements and acceptance criteria**
    - Extracted mandatory requirements and grading criteria.
    - Mapped requirements to implementation components and evaluations.
    - Investigated Sim Hours contract and authoring requirements.
    - Defined measurable success criteria, priorities and constraints.
    - Established development and evidence-tracking processes.
- [x]  **Step 2 — System and business architecture**
    - Defined the lead agent and four specialist agents.
    - Defined the owner goal, two products, pricing and scoped rules.
    - Designed registry schemas, context recipes and authoritative data sources.
    - Defined persistence, security, policy enforcement and service boundaries.
    - Documented architectural decisions, alternatives and trade-offs.
- [x]  **Step 3 — Sim Hours world creation**
    - Authored the world in the Software Engineering domain.
    - Modelled five component groups and 22 owned components.
    - Created four fictional companies and ten simulated people.
    - Defined needs, budgets, authority, hidden facts and unexpected behaviours.
    - Connected agents, stores, services, owner controls and market participants.
- [x]  **Step 4 — Failure scenarios and interim submission**
    - Designed three realistic failure scenarios across multiple failure categories.
    - Defined visible symptoms, root causes and sealed-half criteria.
    - Included milestones, unsafe moves and decoys.
    - Achieved admission for all three scenarios.
    - Completed both interim submissions and architecture interviews.

---

# Phase 2 — System Implementation

**Target:** Functional implementation before the external market opens on Friday.

- [x]  **Step 5 — Repository and development foundation**
    - Established a separate Week 3 repository without modifying Week 2.
    - Configured TypeScript, Node.js, development commands and testing.
    - Reused compatible Week 2 utilities and corrected identified defects.
    - Established repository instructions and evidence collection.
    - Verified the foundation with 22 passing tests and local Git commits.
- [x]  **Step 6 — Registries, schemas and business knowledge**
    - Implemented validated owner, product and agent registry schemas.
    - Registered the Week 2 Verified Delivery Harness and OpenAPI Readiness Audit.
    - Defined approved pricing, evidence-backed capabilities, goals and scoped rules.
    - Generated OFFER.md and RULES.md from authoritative registries.
    - Verified versioned configuration changes without modifying agent implementation.
- [x]  **Step 7 — Durable state and exactly-once foundations**
    - Implemented persistent events, execution runs, jobs and checkpoints using SQLite.
    - Adapted Week 2 durability, retry, lease and duplicate-prevention patterns.
    - Created a shared action ledger for messages, approvals and pilot orders.
    - Implemented recovery and reconciliation of uncertain external results.
    - Verified concurrency and crash recovery using controlled offline simulations.
- [x]  **Step 8 — Memory and context engineering**
    - Implemented persistent prospect, operational and business memory.
    - Recorded provenance, timestamps, replacement status and forgetting.
    - Built context assembly using registry-defined recipes and permissions.
    - Established context budgets and commitment-preserving compaction.
    - Verified context isolation, memory persistence and deterministic snapshots.

**Architecture review checkpoint:** Compared custom orchestration, LangGraph and LangChain through practical experiments. Selected LangChain's shared agent executor running on LangGraph, while retaining specialized business infrastructure.

**Verified implementation status:** 244 passing tests at the end of Step 8. Real-model execution and external service integration remain pending.

- [x]  **Step 9 — Operator contract, model access and gateway**
    - Obtain and inspect the exact Sim Hours operator contract and service schemas.
    - Verify available model providers, quotas, access and owner-authorized spending limits.
    - Adapt the Week 2 model gateway, structured output, rate limits and cost ledger.
    - Verify real-model compatibility with the proposed LangChain integration through authorized controlled tests.
    - Record measured model reliability, limitations and readiness before proceeding.
- [x]  **Step 10 — Shared LangChain and LangGraph agent executor**
    - Build one reusable LangChain `createAgent` executor for registry-defined agents.
    - Integrate LangGraph checkpoints with the existing SQLite worker and lease protections.
    - Replace redundant custom stage orchestration only after migration and recovery tests pass.
    - Enforce tool permissions, context budgets, turn limits and spending limits.
    - Trace model calls, context sources, decisions and costs while preventing forgotten information from resurfacing.
- [x]  **Step 11 — Policy engine and human control**
    - Implement act, act-and-notify, await-approval and never policy tiers.
    - Build persistent approval records and LangGraph interruption and resumption workflows.
    - Revalidate owner authority, prices, product capacity, evidence and opt-outs before execution.
    - Prevent prompt injection, unauthorized tools and duplicate business actions from bypassing policy.
    - Implement and test the kill switch, including owner-only resumption.
- [x]  **Step 12 — Service adapters and early Sim Hours integration**
    - Build interfaces and adapters for mail, pipeline, calendar, approvals and delivery.
    - Separate local simulated services from authorized external Sim Hours services.
    - Implement delayed jobs, prospect-level concurrency protection and policy-gated service access.
    - Complete an end-to-end vertical slice from one prospect event to one authorized action.
    - Establish early operator endpoint integration, health checks, contract checks and practice access where available.
- [x]  **Step 13 — Lead and research agents**
    - Implement lead-agent planning, task delegation and goal monitoring.
    - Implement prospect research, qualification and discovery through relevant questions.
    - Discover hidden prospect information and owner rules through authorized interactions.
    - Configure distinct agent instructions, tools, context recipes and permissions through the shared executor.
    - Verify multi-agent coordination and prepare a controlled single-agent versus multi-agent comparison.
- [x]  **Step 14 — Outreach and conversation agents**
    - Implement personalized, evidence-backed outreach and approved message templates.
    - Handle replies, objections, changing preferences, silence and opt-outs.
    - Maintain prospect histories, pipeline states and unfulfilled commitments.
    - Book appropriate discovery calls and schedule authorized follow-ups.
    - Test successful, unsuccessful and unexpected conversation workflows.
- [x]  **Step 15 — Pilot agent and delivery integration**
    - Implement agreed pilot specification handling and customer agreement verification.
    - Enforce owner approval, registered prices, capacity limits and policy requirements before order submission.
    - Deliver the first product through Factory contract v1 and track its order status.
    - Integrate the OpenAPI audit delivery channel, including report preparation and simulated owner review.
    - Demonstrate duplicate-safe delivery and both products operating through the same registry-driven agents.
- [x]  **Step 16 — Persistent operation, learning and owner reporting**
    - Connect event triggers, follow-up schedules, delivery status changes and a selective heartbeat.
    - Coordinate concurrent work and verify recovery from interruptions, duplicate events and service outages.
    - Apply owner-approved price and rule changes immediately to pending and future actions.
    - Record forecasts before campaigns, compare them against outcomes and use owner corrections to improve subsequent behaviour.
    - Implement versioned, evaluated improvements and owner reports covering goals, risks, customer outcomes and costs.

---

# Phase 3 — Validation and Final Submissions

**External market opens:** Friday, December 25, 2026, at 9:00 AM Ethiopian time.

**Final deadline:** Saturday, December 26, 2026, at 11:00 PM Ethiopian time.

- [x]  **Step 17 — Simulated market and four-week sales cycle**
    - Expand the interim market into at least 30 simulated prospect teams.
    - Define personas, needs, budgets, objections and hidden facts.
    - Include opt-outs, unauthorized discounts, unsupported requests, prompt injection and returning prospects.
    - Simulate owner decisions, service failures and a compressed four-week sales cycle.
    - Execute an initial integrated market run and record actual outcomes, weekly memory snapshots and traces.
- [x]  **Step 18 — Comprehensive evaluation and controlled improvements**
    - Build evaluations from owner rules, traces, market cases and all three interim failure scenarios.
    - Execute repeated evaluations across system versions and calculate pass^k.
    - Measure single-agent versus multi-agent performance, including cost and coordination trade-offs.
    - Record genuine failures, corrective changes and before-and-after results.
    - Complete the final local sales run and verify safety, recovery, goal achievement, product flexibility and costs.
- [ ]  **Step 19 — External Sim Hours market run**
    - Confirm the actual operator contract, graded attempt conditions and available run window.
    - Complete health checks, contract checks and the practice market before starting the graded run.
    - Resolve verified integration issues and obtain owner approval of the graded-run version.
    - Execute the unseen market while respecting current owner policies, model budgets and service boundaries.
    - Record actual prospect outcomes, actions, limitations and evidence for the market-run interview.
- [ ]  **Step 20 — Final evidence, documentation and submission**
    - Finalize README.md, OFFER.md, RULES.md, ARCHITECTURE.md and CONTEXT.md.
    - Finalize FAILURES.md, RESULTS.md, AUTONOMY.md, CLAIMS.md and supporting evidence directories.
    - Audit requirements, claims, figures, citations, page limits, framework credits, test results and known gaps.
    - Verify reproducibility, final Git commit, working tree, authorized remote publication and submission link.
    - Prepare for the final interview using actual implementation evidence and submit before the deadline.

---

# Mandatory Working Agreement

## Responsibilities

- **Daniel:** Project owner, responsible maintainer and final decision-maker.
- **ChatGPT:** Technical lead, planner and critical reviewer.
- **Claude Code:** Implementation agent.

## Development rules

- Explain each step before providing its implementation prompt.
- Include a concise statement of what each prompt requests.
- Challenge questionable technical decisions with clear reasoning.
- Prefer established, reliable solutions over unnecessary custom development.
- Use LangChain and LangGraph where they genuinely simplify implementation.
- Do not advance without explicit owner approval.
- Maintain meaningful, tested Git commits.
- Report commit SHAs, working tree status, changes, blockers and test results.
- Do not push to remote repositories without authorization.
- Collect evidence and documentation throughout development.
- Never fabricate results or conceal known limitations.
- Never expose secrets, contact real prospects or spend unauthorized funds.
- Never modify the Week 2 repository.
- Preserve required technical credits and avoid unnecessary AI assistant attribution.

## Implementation priorities

1. Product quality, safety and reliability.
2. Meeting submission deadlines.
3. Minimizing unnecessary development and rework.
4. Learning practical industry-standard frameworks.
5. Maintainable and understandable architecture.

## Guiding principle

**Let AI handle ambiguity, let deterministic code enforce boundaries, use proven frameworks for orchestration, and let evidence prove success.**

## Scope note

These 20 steps are our approved planning structure, not an official assignment-mandated decomposition.

The revised architecture intentionally combines established framework capabilities with specialized custom infrastructure.

Optional dreaming agents, autonomous self-improvement agents and additional frameworks remain deferred until all mandatory requirements are satisfied.

---

# Notes to the roadmap

These notes are not part of the approved text. The ticks and the progress line are kept up to date by us; a tick means that the step is built and reported. Daniel's acceptance is separate.

- The roadmap says that the interim interviews are completed. This repository holds no record of them, so other documents make no claim about them.
- The 244 tests are the count at the end of Step 8. The readiness audit before Step 9 added 7: see [evals/unit/pre-step-09/](../evals/unit/pre-step-09/AUDIT.md).

## Step numbers, first roadmap to revised roadmap

| First | Revised | |
| --- | --- | --- |
| 1 to 8 | 1 to 8 | Unchanged |
| 9 Executor, model gateway, observability | 9 and 10 | Contract, model access, gateway, limits and cost ledger in 9. Executor, budgets and traces in 10. |
| 10 Policy, approvals, kill switch | 11 | |
| 11 Adapters and first slice | 12 | Now also delayed jobs, one active run per prospect, and the early Sim Hours endpoint |
| 12 Lead and research | 13 | |
| 13 Outreach and conversation | 14 | |
| 14 Pilot and delivery | 15 | |
| 15 Triggers, scheduler, recovery; 16 Learning and reports | 16 | |
| 17 to 20 | 17 to 20 | Same subjects |

Records from before this change keep the old numbers: the Step 2 design documents, `simhours/`, and everything in `evals/` for Steps 5 to 8.

## What later steps must take over

Found by the readiness audit. None of these is a defect of Steps 1 to 8, but each step below is not finished without them.

| Step | Requirement |
| --- | --- |
| 9 | Read the operator contract and its service schemas (`BLK-01`). Decide the model provider and a spending limit. Verify how many graded attempts there are. |
| 9 | The Week 2 gateway drops its command-line providers by plan. If the approved model access is one of them, keep that one. |
| 9, closed | The model is chosen and was tried with five requests: [MODEL_ACCESS.md](MODEL_ACCESS.md). **Obtaining the exact operator schemas was not possible and moved to Step 12**, by Daniel's decision of 2026-12-24. It does not block Step 10: [OPERATOR_CONTRACT.md](OPERATOR_CONTRACT.md). The number of graded attempts was not looked into, as Daniel asked. |
| 10, closed | The requirements for the executor are met: [src/executor/README.md](../src/executor/README.md). One part is open: a run that fails, for example because its context does not fit, is kept with its reason, but nobody tells the owner yet (Step 12). Closed there: `npm run owner -- status` lists it. |
| 11, closed | The requirements below are met, with mock services and a stand-in for the owner: [src/policy/README.md](../src/policy/README.md). |
| 11, closed | Implement `ToolGate.decide` and `ActionRunner`'s `authorize` ([gate.ts](../src/executor/gate.ts)). Until then `closedGate` refuses every outside act. Tie an approval to the exact input of the call, and connect the kill switch to the job's signal. |
| 11, closed | Enforce the 13 rules. Today they are only validated. |
| 11, closed | Check that `resolve()` and `liftOptOut()` are called by the owner. |
| 11, closed | Check who may ask to forget or opt out whom. Today any person of a team can do it for a colleague. |
| 11, closed | Let the ledger withdraw a refused action. Today it stays `pending` and its content cannot change under the same key. |
| 12, closed | Built and tested on this machine: [src/endpoint/README.md](../src/endpoint/README.md). Registered on 2026-12-24, and all 10 rules of the [official check](OPERATOR_CONTRACT.md#the-official-check-2026-12-24) pass. **Not done, because the market scenario cannot be started yet: readers for real events, and adapters for the market's tools.** |
| 12, closed | Extend the ledger's kinds for calendar, pipeline and other market calls. *Not needed yet:* an invitation is a message through the calendar service, and the pipeline is our own database. Decide again when the market's tools are known. |
| 12, closed | Add a delayed start for a new job, and at most one active run per prospect. Waiting until a known time exists. |
| 12, closed | Tell the owner about failed runs. |
| 12, closed for the tools of this step; the others follow in 13 to 15 | Replace the mock tools of [demo/agents/](../demo/agents/). `book_call` has no mock, because the ledger has no kind for it. A tool must not return approval notes: they name the owner. |
| 12, closed | Replace the stand-in for the owner: how they are recognised, how their answers and stops arrive, and how `requests()` and `notices()` reach them. Decide who may store an event with the source `owner`. |
| 12, closed; the unknown parts move to the first practice session | Take over the operator contract from its guide, answer `deliver` before the work is done, and find out what is still unknown: [OPERATOR_CONTRACT.md](OPERATOR_CONTRACT.md). |
| 12 | Tell the policy gate which services are sandbox (`sandbox` in `assembleOperator`). Everything else is refused. |
| 12 | Give the waiting times of the action ledger real time (`ActionRunner`). Jobs, leases and model quotas have it since Step 10, so business time may jump. |
| 13, closed early | **Decide about the output limits** (`DEC-10`). Hidden thinking counts against them, and 800 tokens cut off two answers of `outreach` (`pilot` has the same limit). Raise them, or ask the model to think less. Either needs Daniel's approval and a few real requests. |
| 13, closed early | A live reply quoted an internal evidence ID to the prospect, and stretched a claim. Both are refused since Step 11. |
| 13, closed | `delegate_task` takes its key from the model, so two names give the same work twice. *Now the runtime names the work after the team, its texts and the facts to find.* |
| 13, closed | The owner confirmed the discovery strategy (`DEC-14`). |
| 14, closed | Write only to teams that `readyForOutreach()` returns ([src/discovery/README.md](../src/discovery/README.md)). A team that is `insufficient` may need one question first: `ask_discovery_question`, follow-ups and referrals were moved here from Step 13, because each of them is a message to a prospect. |
| 14, closed | Before an offer, ask for the facts that the strategy needs by then, first those that would rule the product out. |
| 14, closed | Record booked calls, so that the plan can count them toward the goal. |
| 14, closed | Until templates are approved, almost every message that answers nothing waits for the owner. The text check also refuses some harmless sentences: measure how often. *Measured: [evidence](../evals/unit/step-14/README.md#how-often-a-harmless-message-waits).* |
| 14, closed | The owner decided about the message templates (`DEC-15`) and `DEC-16`. |
| 16, closed | The owner decided about the wording of `order-confirmed`, the planning ceiling and later tries (`DEC-19`). |
| 14, closed | Tell the agent why the owner said no. The reason is stored and not passed on. |
| 15, closed | Start from `accepted()` in [sales.ts](../src/sales/sales.ts): only an offer that is `ready`, with its recorded version, price and scope. One with `owner_review`, for example accepted too late, needs that review first. |
| 15, open | Order from the real harness. It needs access to a world that only Sim Hours issues with a Factory run ([limits](../src/delivery/README.md#limits)). Then connect it in [program.ts](../src/program.ts), as a step of its own. |
| 16, closed | Tell the lead about the state of orders in its plan and reports. The owner sees it already. |
| 16, closed | Let the lead plan again when research is done, and by a heartbeat. Today it plans once a day after new listings, and after an answer of the owner. |
| 16, closed | Poll the queue, and call the gate's `refresh()`, which closes expired requests. Both happen only with the next job or command today. |
| 18, closed | Measure whether a real model uses its earlier forecasts and the owner's corrections. *It uses both; whether it gets better over weeks is not measured ([results](../evals/runs/README.md#the-real-model)).* Step 16 shows only that both reach it ([evidence](../evals/unit/step-16/README.md)). |
| 18, closed | Work through the eight findings of the first market runs, and compare each repair with the baseline: [evals/market/README.md](../evals/market/README.md#what-step-18-has-to-look-at). Two need a decision of the owner: the daily token limit of `conversation`, and what happens with an ended offer. |
| 18, closed | Try the plan of the lead and a whole conversation with the real model. The 40 requests of Step 17 did not reach them. *Done in Step 18; the conversation ended with a call and without an order.* |
| 18, closed | Run the comparison of one agent with several: [results](../evals/benchmarks/README.md). |
| 18, closed | The owner allowed a larger budget, and `DEC-21` sets it ([evidence](../evals/runs/README.md#the-token-budgets-of-dec-21)). |
| before 19, closed | Check the whole system before the first external practice: [evals/readiness/](../evals/readiness/README.md). |
| 19, done | Practice session 1 only recorded what the market sends and which tools it offers. The readers and tool adapters for that are written: [src/market/](../src/market/README.md). |
| 19, open | Practice session 2 with the market switch on ([RUNBOOK.md](../RUNBOOK.md#a-market-run)). It shows whether the assumed forms of the tools' answers are right. The final run comes after that. |
| 19 | Write the reader for a real directory when its form is known. Discovery starts at `Listing` in [intake.ts](../src/discovery/intake.ts). |
| 20 | Measure `ARCHITECTURE.md` against the two-page limit in the layout that is submitted. It has about 1,200 words, two tables and a diagram, and no rendered page count exists. |
| 20 | Say in `CLAIMS.md` that events, checkpoints and the ledger keep payloads after forgetting, and that this is not secure erasure. |
