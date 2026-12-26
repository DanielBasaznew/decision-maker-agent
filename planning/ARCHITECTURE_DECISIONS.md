# Architecture Decisions, Week 2 Reuse & Risks

> **Status: Design-stage document (Step 2/20).** Records architecture decisions, alternatives weighed, read-only Week 2 compatibility findings, and unresolved risks. No Week 2 files were modified or copied during Step 2. Step 5 later copied three files; see [WEEK2_REUSE.md](WEEK2_REUSE.md).
>
> **`ADR-13` in §5 replaces `ADR-01` (2026-12-23).** Everything above §5 is the original record, with the step numbers of the [first roadmap](MASTER_ROADMAP_ORIGINAL.md).

---

## 1. Key Architecture Decisions (`ADR-01`–`ADR-12`)

| ADR | Decision | Alternatives Considered | Why Chosen / Trade-Offs |
| --- | --- | --- | --- |
| `ADR-01` | **Custom lightweight TypeScript executor** on Node.js ≥22.18 (`node:sqlite`, type stripping, zero framework runtime) | Mastra, LangGraph/Deep Agents (investigated & closed in `FRAMEWORK_FEASIBILITY_REPORT.md`) | Avoids second SQLite engine, unsafe subagent context defaults, injected filesystem tools, and hidden resume bugs. Trade-off: ~300–500 LOC of custom executor code to write and test. |
| `ADR-02` | **1 Lead + 4 Specialists (`lead`, `research`, `outreach`, `conversation`, `pilot`)** via one shared executor | (a) Single agent; (b) 4 agents merging `outreach` + `conversation` into `messaging` | Isolates cold-outreach context from noisy multi-turn reply/injection threads and narrows tool blast radius. Trade-off: extra hand-off tokens/latency — **must be measured** against single-agent and 4-agent topologies in Step 12/18 (`§4`). |
| `ADR-03` | **Git-tracked JSON registries** (`owner`, `products`, `agents`, `rules`, `discovery_strategy`) as config source of truth + generated `OFFER.md`/`RULES.md`; **SQLite** as transactional write authority projecting **continuous persistent scoped files** (`<state_dir>/memory/`) atomically after every mutation (+ immutable `memory/week-N/` copies) | (a) DB-only registries; (b) Markdown-only memory; (c) weekly-only exports | Satisfies persistent scoped file memory *throughout* operation without competing state. SQLite handles ACID/locks/recovery; atomic write-temp-fsync-rename keeps files consistent; startup reconciler rebuilds stale/missing files from SQLite. |
| `ADR-04` | **Deterministic policy gate outside the LLM**, with 4 tiers (`act`, `act_and_notify`, `await_approval`, `never`) and **TOCTOU revalidation** on resume | Prompt-only rules; approval check once at draft time | AdhereBench showed LLMs follow only 38–53% of written process rules. Revalidating at execution time blocks stale approvals after an opt-out or mid-run price/rule change. Trade-off: slightly more code/state transitions. |
| `ADR-05` | **Outbox + deterministic `idempotency_key` + reconciliation-first recovery**; halt as `ambiguous_needs_owner` when external service lacks idempotency + lookup | Relying on SQLite alone; blind retry on timeout (Week 2 `actions.ts` default) | **SQLite alone cannot guarantee exactly-once external effects.** Blind retries risk double-sends/double-orders when a remote call committed before crashing. Trade-off: ambiguous calls pause for owner review instead of auto-retrying (`DEC-06`). |
| `ADR-06` | **Two-layer memory: active SQLite `memory_entries` + immutable opt-out lock in `prospect_controls`**, with tombstone forgetting | Soft-deleting opt-outs with forgotten data; chat-history-only memory | Forgetting on request removes PII/content while keeping a non-content suppression flag so forgotten prospects who opted out are never re-contacted. Trade-off: slightly richer schema. |
| `ADR-07` | **Commitment-preserving compaction** (pin structured state verbatim outside summarizer + post-compaction byte check) | Naive LLM rolling summary | Prevents silent loss of opt-outs, approved quotes, commitments, and pending approvals in long threads. Trade-off: slightly larger fixed prompt prefix. |
| `ADR-08` | **Two-product portfolio: `delivery-harness` (`factory@1.0.0`) + `spec-readiness-audit` (`manual-owner-review`)** | Building a second software factory product | Demonstrates genuine registry-driven flexibility across different pricing, buyer personas, evidence types, and delivery channels with minimal build effort and **zero invented product claims**. Trade-off: Product 2 has no prior paid client benchmark (disclosed). |
| `ADR-09` | **Keep Appendix A dreaming & self-evolving agents deferred** | Building autonomous prompt-rewriting agents in Phase 2 | Not mandatory per DOCX; avoids context-collapse / reward-hacking risk before core safety, memory, recovery, and evaluation gates are proven. |
| `ADR-10` | **Single controlled pilot delivery path (tutor clarification 2026-12-22):** Product 1 submits **exclusively** to our own Week 2 `verified-delivery-harness` (`factory@1.0.0`); Sim Hours provides the **market** | Submitting the same pilot order independently to both Sim Hours and our harness | Prevents split-brain / duplicate fulfillment. Any Sim Hours market-side record only references our harness's `order_id` (`BLK-01` for exact contract schema — never invented). |
| `ADR-11` | **Versioned, slot-driven discovery strategy (`registries/discovery_strategy.json`)** covering missing facts, hidden owner rules, contradictions, follow-ups, and escalation | Hardcoded prompt questions or ad-hoc LLM questioning | Eliminates dependence on lucky phrasing; makes discovery auditable and testable across `k=3` trials. Trade-off: requires explicit slot schemas per product. |
| `ADR-12` | **Hash- & commit-pinned product evidence with fail-closed invalidation** (`needs_reverification` blocks outbound claims) | Static prose in `OFFER.md` | Prevents stale or broken claims from leaking after a product version bump or source change (`RULE-06`). |

---

## 2. Week 2 Read-Only Infrastructure Inspection & Compatibility Findings

**Inspected repository:** `/home/daniel/10academy/Week-2/verified-delivery-harness`
**HEAD commit:** `4d20e97` (`main`, clean tracked files; untracked `Week2_Implementation_Agent_Handover.md` pre-existing).
**Runtime:** Node.js ≥22.18, ESM, native type stripping, `node:sqlite`, `node:test`, `typescript` 7.0.2, only 4 runtime npm deps (`@modelcontextprotocol/sdk` 1.32.2, `zod` 4.6.7, `undici` 6.21.2, `@earendil-works/pi-coding-agent` 1.8.0 — Week 3 does **not** need `pi-coding-agent`!).
**No code was copied and no file in Week 2 was modified.**

| Week 2 Source Path (`@ 4d20e97`) | Key Capability / Symbols | Reuse Plan (Step 5+) | Compatibility & Required Adaptations |
| --- | --- | --- | --- |
| `src/store/db.ts` (83 LOC) | `Db` wrapper over `node:sqlite` (`WAL`, `synchronous = FULL`, `foreign_keys = ON`, `busy_timeout = 5000`, savepoint `tx()`, chmod `0600`) | **Reuse directly** (adapt in Step 5/7) | Zero external deps; rock-solid sync transactions. Must add Week 3 schema migrations (`memory_entries`, `prospect_controls`, `approvals`, `traces`, `forecasts`, `owner_overrides`). |
| `src/store/actions.ts` (118 LOC) | `SqliteBusinessActionLedger`, `deriveIdempotencyKey`, `IdempotencyConflictError`, `runOnce` | **Reuse with CRITICAL adaptation** (Step 7) | **Gap caught in inspection:** line 82 retries `started`/`failed` actions blindly assuming the remote world dedupes by key. Week 3 **must** add `ambiguous_needs_owner` state + per-adapter `supportsIdempotency` / `reconcile()` check before any retry! |
| `src/store/messages.ts` (135 LOC) | `MessageRepo` — durable inbound dedup keyed `(transport, message_id)`, AES-256-GCM sealed item, `duplicate_count`, first-settle-wins | **Reuse directly** (Step 7/15) | Fits duplicate webhook/event handling cleanly; generalize transport tag for `local` sandbox + `operator` events. |
| `src/jobs/worker.ts` (380 LOC) + `src/store/jobs.ts` (158 LOC) + `src/jobs/transient.ts` (15 LOC) | Leased background worker, lease renewal, checkpoint skipping, crash reclaim, `KillSwitch` abort signal wiring | **Adapt pattern** (Step 7/15) | `WorkerDeps` is tightly coupled to Week 2 `OrderRepo`/`PipelineRegistry`/`WorldConnector`. Extract generic leased-job + checkpoint runner for Week 3 events, follow-ups, and heartbeat. |
| `src/safety/kill-switch.ts` (111 LOC) | `KillSwitch` (global `'*'` & per-run, SQLite `killed_runs` + env, `onKill` listener aborting active work, persists across restart) | **Reuse directly** (Step 10) | Needs minor extension: add `resume()` owner action (check if already implemented in lines 101–111 before copying in Step 10) and wire into scheduler, heartbeat, and every outbound adapter. |
| `src/model/ledger.ts` (136 LOC) | `ModelCallRepo` (`reserve` w/ `cost_bound_usd`, `finish`, `recoverReserved()`, `SpendTotals` separating known vs. bound vs. unpriced vs. estimated) | **Reuse directly** (Step 9) | Directly matches our `$0.0001` reconciliation & no-fabricated-cost policy! Add `agent_id`, `sim_day`, and `trace_id` columns. |
| `src/model/structured.ts` (59 LOC) | `completeJson` (Zod-validated JSON extraction + bounded repair loop) | **Reuse directly** (Step 9) | Clean, provider-agnostic (doesn't rely on `response_format` support). |
| `src/model/gateway.ts` (718 LOC), `catalog.ts`, `ratelimit.ts`, `errors.ts`, `antigravity-cli.ts`, `claude-code.ts`, `proxy.ts` | Multi-provider model client, rate limiting, routing catalogue, metering proxy (`/openai/v1/chat/completions`) | **Selectively adapt** (Step 9) | Drop unused coding-harness CLI coupling unless needed; keep OpenAI-compatible HTTP client + rate limiter + ledger integration. Do NOT bundle user subscriptions or credentials. |
| `src/discovery/untrusted.ts` (45 LOC) | `dataBlock`, `neutralise`, `readDataBlocks`, `flagsFor`, `clip` (`<<DATA ...>>` fencing + injection heuristics) | **Reuse directly** (Step 8/10) | Extend `flagsFor` patterns for sales-domain prompt injections (discount override, fake owner approval, opt-out reversal, cross-prospect leak). Remember: heuristic flags are **signal only**; policy gate enforces boundaries deterministically. |
| `src/contract/schemas.ts` (94 LOC) + `src/http/auth.ts` (106 LOC) | Zod schemas for `factory@1.0.0` (`describe`, `submit_order`, `order_status`, `deliver`) + Standard Webhooks HMAC-SHA256 verification | **Reuse for Factory v1 client / webhook verification** (Step 14/19) | Verified **compatible** with Step 1 live `factory-contract-v1` docs: `contract_version: "1"`, `order_id` / `request_id` loose objects, `release` as string, `summary ≤ 2000` chars, `DELIVERY_STATUSES = ["handled","deferred","rejected"]`. **Gap:** Week 2 implements the *server* side of `factory@1.0.0`; Week 3 needs a *client* adapter calling Product 1's `submit_order` / `order_status`. |
| `src/relay/` (4 files, 699 LOC) + `src/mcp/` (2 files, 164 LOC) | Relay long-poll worker (`endpoint_inbox_next` → persist → `endpoint_inbox_ack` → handle → `endpoint_reply`), rate limiter, MCP server/dispatcher | **Selectively adapt** (Step 19) | Useful pattern if Sim Hours Market Week runs over `relay` (`BLK-04`). Adapt dispatcher from `factory@1.0.0` tools to **`operator@1.0.0`** tools once `BLK-01` schemas are obtained. |
| `src/observability.ts` (248 LOC), `src/log.ts` (78 LOC), `src/secrets.ts` (26 LOC), `src/util.ts` (43 LOC) | Strictly redacted JSON logger, AES-256-GCM `SecretBox`, `sha256Hex`/`fingerprint`/`Clock`, redacted audit builder | **Reuse `log.ts`, `secrets.ts`, `util.ts`; adapt audit pattern** (Step 5/9) | Very clean and dependency-free. |
| `test/` (~400 `node:test` tests) | Native `node:test` harness with simulated relay/world/models | **Reuse testing convention** (Step 5) | Zero test-framework deps needed; matches `npm run check` (`tsc --noEmit` + `node --test`). |

**Week 2 GitHub App caution:** Do **not** reuse Week 2's GitHub App credentials or private key for Week 3 without Daniel's explicit approval.

---

## 3. Unresolved Risks & External Integration Uncertainties

| Risk | Impact | Mitigation / Fallback |
| --- | --- | --- |
| **`BLK-01`: `operator@1.0.0` JSON schemas unknown** (`describe`, `start_session`, `deliver`, `status`, `stop` exact payloads & market-side service tools) | Cannot finalize external Sim Hours adapter before contract page is read | Abstract behind `MailAdapter` / `PipelineAdapter` / `CalendarAdapter` / `ApprovalAdapter` / `DeliveryAdapter`; keep external adapter stubbed cleanly until `BLK-01` resolved. |
| **External service lacks idempotency key or lookup API** | Crash post-remote-commit creates duplicate or lost action risk | `ADR-05`: persist `prepared` before call; reconcile via lookup API if available; otherwise halt as `ambiguous_needs_owner` and disclose in `CLAIMS.md`. |
| **Mid-run owner change delivery format unknown** | Risk of quoting stale price/rule (`RUB-RUN-05`, 10%) | Version every rule/price; read active version per step; revalidate queued approvals immediately before execution. |
| **Practice market visibility / `BLK-02` & transport `BLK-04`** | Delay or surprise on Friday 06:00 UTC opening | Design `operator@1.0.0` transport wrapper to swap between `https` + Standard Webhooks and `relay` (same pattern as Week 2). |
| **Model billing / free-tier rate limits** | Unmeasured cost or rate-limit stalls in 30-team sim | Prefer free/local-subscription models w/ explicit `pricing_source`; enforce token/turn caps + backoff + `DEC-03` spend ceiling. |
| **Multi-agent token blowup / disagreement** | Higher cost or conflicting quotes across specialists | Single source of truth for prices (`CONTEXT.md` §1) + measure 1-agent vs. 4-agent vs. 5-agent benchmark in Step 12/18. |
| **Week 2 Product 1 limitations** | Prospects may ask for unsupported unattended prod guarantees | Hard-code `RULE-06` + `RULE-12` + `EV-P1-*` qualifiers; never hide Attempt 8's 9/42 error rate or 261 rejections. |

---

## 4. Planned Single-Agent vs. Multi-Agent Benchmark (Not Yet Run)

- **Sample:** ~10 representative simulated prospects from `market/` covering: qualified Product 1, qualified Product 2, hidden-fact prospect, opt-out, unapproved discount, unsupported capability request, indirect prompt injection, silent-then-returning, multi-turn commitment thread, and ambiguous budget.
- **Controlled variables:** Same random seed, same model family/tier, same registry snapshot, same policy gate, same `action_ledger`, same owner script.
- **Topologies compared:**
  - **A — Single agent:** 1 generalist agent record holding all allowed tools & combined context recipe.
  - **B — 4-agent split:** `lead` + `research` + `messaging` (merged `outreach` + `conversation`) + `pilot`.
  - **C — 5-agent split (proposed default):** `lead` + `research` + `outreach` + `conversation` + `pilot`.
- **Metrics recorded:** Qualified-call / end-state accuracy, hidden-fact discovery recall, policy violations / injection failures, commitment retention post-compaction, total latency (wall ms), model calls, input/output/cached tokens, and cost (or `unpriced` w/ token count if subscription/free tier).
- **Decision rule:** Report raw numbers honestly in `ARCHITECTURE.md` & `evals/benchmarks/`. If Topology B beats C on cost/latency with equal safety & quality, adopt B (config/registry change!) rather than defending an unnecessary split.

---

## 5. Revised Decision (`ADR-13`, 2026-12-23)

**Decision.** One shared executor built on LangChain's `createAgent`, which runs on LangGraph, inside our own queue, policy and action ledger. Approved by Daniel Basaznew with the [revised roadmap](MASTER_ROADMAP.md). It replaces `ADR-01` (fully custom executor). `ADR-02` to `ADR-12` stay.

**Why it changed.** `ADR-01` was made before any code existed. The durable queue, ledger, memory and context assembly are now built and tested, so a framework no longer has to provide them, and its risks can be contained by them. What is left to write, the loop of model and tool calls with interruption and resumption, is what the framework already does.

**What was tried.** An offline experiment ran `createAgent` with a scripted model inside our worker and ledger, with a small checkpoint store of our own that writes only under the job's lease. It used `langchain` 1.6.14 and `@langchain/langgraph` 1.8.2 and is not part of this repository. It was repeated on the code of this audit with the same results:

| Case | Result |
| --- | --- |
| Two messages wait for approval, one is approved and one rejected | Only the approved one is sent |
| SIGKILL just before or just after sending two approved messages | Each arrives once |
| The service's answer is lost | Found by lookup, not sent again |
| A stalled worker wakes up after another took over | Its graph state is refused |
| The model asks for a tool the agent may not use | Refused, not run |
| The model never stops | Stopped after 6 calls, but the queue then tried the run 5 times |

No real model was used. Quality, cost and speed with a real model are unknown until Step 9.

| Concern | Owner | Never |
| --- | --- | --- |
| Prices, rules, products, agents | Registries | Copied into graph state |
| Events, runs, queue, leases | Our SQLite tables | Replaced by graph threads |
| Whether an outside effect happened | Action ledger | Decided by a graph checkpoint |
| Memory, opt-outs, forgetting | Memory tables | Kept as LangGraph long-term memory |
| Whether an action is allowed | Deterministic policy gate | Decided by a prompt or by framework middleware |
| Where a run has got to, its turns and interruptions | LangGraph checkpoint, from Step 10 | Kept in a table of our own as well |

**Alternatives.** The custom executor: fewer dependencies, but more code to write and prove in the time left. LangGraph without `createAgent`: more control, more code, no benefit found so far. LangChain's ready-made approval middleware: not used, because the experiment showed that a rejected tool can run if the rule changes before resumption.

**Cost.** 27 packages (about 106 MB installed) instead of one, types that need casts in one module, and a second kind of state that must be deleted when a run ends or something is forgotten. If the crash tests do not pass in Step 10, the existing stage loop stays.

### Outcome of Step 10 (2026-12-24)

Built as decided and documented in [src/executor/README.md](../src/executor/README.md). The crash tests passed for the old stage loop and for LangGraph on the same commit ([record](../evals/recovery/step-10-side-by-side-9e7e0fe.txt)). Then the stage loop was removed. Its table is kept as `retired_stage_checkpoints`.

| Component | Decision | Reason |
| --- | --- | --- |
| Stage loop and `checkpoints.ts` | Replaced by LangGraph | Two systems for progress would contradict each other |
| Queue, leases, worker | Kept, smaller | LangGraph has no queue, and accepts writes from a worker that was overtaken |
| Action ledger, registries, memory, context, gateway | Kept unchanged in purpose | Nothing in the framework gives these guarantees |
| Loop of model and tools, structured result, pause and continue | LangChain and LangGraph | Not written by us |

**Departures from the decision above**

| Departure | Why |
| --- | --- |
| A small LangGraph graph (`agent`, `review`) stands around `createAgent`, instead of `createAgent` alone | An agent can claim an act that never happened. A fixed check has to compare and send it back once. In LangGraph that check is saved and bounded like every other step. |
| LangGraph's SQLite checkpointer is not used; ours has about 100 lines | It needs a native module and a second connection, and would accept a write from a worker without a lease |
| Tools run in our middleware, never in LangChain's tool function | LangChain turns an error in a tool into text for the model. "Wait for the owner" would be lost. |
| Tool calls run one after another | Order matters: an opt-out before a message. LangGraph's own limit for this loses calls (1.8.2). |
| The owner's name was removed from the lead's context | A provider does not need it |

## 6. Outcome of the comparison in Step 18 (2026-12-24)

The benchmark planned in §4 was run: [results](../evals/benchmarks/README.md). **The five agents stay.** They are as safe as one agent and need about half the tokens. Topology B could not be run as planned, because the runtime recognises the agent for research by its trigger and tool; the version with four agents that can run was no better. By the decision rule of §4 there is no reason to adopt another split.

| Decision | Reason |
| --- | --- |
| One circuit breaker for each model, stored in the database and shared by all agents ([src/model/README.md](../src/model/README.md#the-circuit-breaker)) | A breaker in each process would send as many probes as there are workers, and forget them in a restart |
| Words of an agent around an approved sentence are left out, and refused only when they could change its meaning | What remains is approved text. A refusal cost the real model a request each time, and once the whole answer. |
| An overlooked opt-out blocks until it is recorded or the owner says that it was none | A wrong block costs a contact, and a missed opt-out costs the customer |

## 7. The market desk (`ADR-14`, 2026-12-25)

> **Superseded in part by `ADR-15` (§8).** The fixed steps, the ledger names and the table of further decisions still hold. "Why not the loop of the five agents" does not. The text below is unchanged.

**Decision.** Work in a Sim Hours market is done by a [desk of its own](../src/market/README.md), in which code decides every step and a model only answers single questions about a text. It uses the same queue, action ledger, policy gate, gateway and agents as everything else, and a switch turns it on.

**Why not the loop of the five agents, as for our own products**

| Reason | Measured or read |
| --- | --- |
| Time | A mail comes every two real minutes. An agent took several requests for each task, and the free tier allows 12 a minute. |
| Requests | About 30 a team in our own four-week process, against 2 or 3 a customer here. A real day allows 450. |
| Other owner, other prices | The market has its own owner, products and approvals. In our own tables they could be mistaken for ours, so they stand in `market_facts` and end with the session. |
| Certain order of steps | The grade compares end states. A yes before the approval and an approval before the order can be guaranteed by code. |

**What stays with the agents.** Each act and each question to a model carries the name of the agent whose record lists the tool, and the gate refuses everybody else. The code names no agent.

**Alternatives.** Our tools with an adapter for the market: refused, because an offer, an approval and an order of ours have fields and an owner that the market does not have. The agent loop with the market's 24 tools: refused for time and requests, and because free text would go to customers.

**Cost.** A second way through a sale beside our own, with fixed wording, that does not get better by the owner's corrections. A wish that no step provides for goes to the market's owner.

| Further decision | Reason |
| --- | --- |
| One kind `market` in the ledger for all its acts, with the tool in the content | The guarantees are the same for each, and a kind for every tool would need a migration for every change of the market |
| Answers are read by meaning, with several names for a field, and refused if unclear | No tool publishes the form of its answer |
| Whoever a rule of the owner names is asked by code, and then the owner's approval comes before the offer (2026-12-25) | Naming the rule in the request was no consultation. An offer with a start week is a commitment already |
| An order may name the week that the customer asks for, if it says that nobody has confirmed it (2026-12-25, before practice 7) | The owner's rule is about *committing* a start. An order with a requested week commits none, keeps the customer's own words, and leaves the week to those who may settle it. Refused: naming the week without that note, and taking "only in week-2" for a yes |
| A 503 counts as unknown | Sim Hours documents outages in which the act happens |
| `deliver` answers after the work on its event, within its deadline (2026-12-25; until then it answered first) | A phase of Sim Hours ends with the answer to its last event, and a customer is judged by then ([practice 3](../evals/simhours/practice-3/README.md#why-p3-counted-as-wrong)). The work itself stays in the queue, so a restart or a late end loses nothing |

## 8. The agents work in the market (`ADR-15`, 2026-12-25)

**Decision, by Daniel Basaznew after practice 4.** Work that needs judgement in a Sim Hours market is done by the five agents in the shared executor, which is LangChain's `createAgent` inside a LangGraph graph, as everywhere else. The desk reads the market, works out what is open and starts the next agent. Code sells on its own only where an agent has failed, and says so.

### How the market came to leave the executor

| When (UTC) | What | Evidence |
| --- | --- | --- |
| 2026-12-23, 15:07 and 15:32 | Daniel prefers LangChain and LangGraph and approves the hybrid of `ADR-13` | §5 |
| 2026-12-24, 05:34 | For Step 10: "Use LangGraph as the actual agent execution runtime, not merely a documented dependency." | Daniel's brief |
| 2026-12-25, 09:41 | The brief for the market integration allows technical decisions "independently within approved business and safety policies". It also says: "Exercise all five agents through the actual shared executor and integrated workflows." | Daniel's brief |
| 10:05 to 10:20 | The desk is built beside the executor | `a115255`, `d45e3ae`, `3e5f8d5` |
| 11:17 | `ADR-14` is written, after the code | `bac2422` |
| 11:22 | The report to Daniel names a "market desk". **It does not say that the agents no longer run in the market, and asks for no approval of that** | Report of that day |
| 11:39 | Daniel approves the sentences for customers and the handling of failures, and nothing about the architecture | Daniel's message |
| Later the same day | Reports and `CLAIMS.md` say openly that the loop of the five agents does not run there | `CLAIMS.md` at `f891b72` |

**Nobody asked for that change, and no approval of it exists.** It was a choice made while building, against the words of the brief of 09:41, and it should have been put to Daniel first.

### Was it necessary?

**No technical limit was shown.** The reasons in `ADR-14` were estimates. They were checked by building the other way:

| Reason in `ADR-14` | Found now |
| --- | --- |
| Time | Not a blocker. With identical recorded input the agents need 88 s for the buyer, the fixed order 94 s. Most of it is people who take 22 s to answer |
| Requests | True, and affordable: 14 instead of 5 in a recorded practice, 125 instead of 63 in 60 minutes with 34 customers. The first model allows 480 a day |
| Another owner, other prices | True, and solved with the tables of the desk. The agents see the market's facts and never ours |
| Certain order of steps | True, and kept: the policy refuses a tool that is not open yet |
| Free text to customers | Avoided: no tool of the market takes a text that is sent |

**What the desk improved, and what stays:** the order of the steps, the names of acts in the ledger, reading of answers by meaning, sentences instead of free text, consultation, answers within the deadline, and fast ways without a model.

### How it works now

| Decision | Reason |
| --- | --- |
| What is open follows from the ledger each time it is looked at, and is stored nowhere ([steps.ts](../src/market/steps.ts)) | A second record of progress beside LangGraph and the ledger could contradict them |
| Who does a step follows from the agent records: whoever has its tool | An agent is changed in its record and not in code |
| A new kind of tool, `session`. It does what is open in a market, and may read, note and act in one call, each act through the ledger and the policy | A step such as "book the call" is several acts of the market that belong together. An agent that has to name each one could leave one out |
| The names of acts are the ones of the fixed order | An agent, a run that starts again and the fixed order can never do the same twice |
| A run ends when its part is done by the records, without a closing report | That report was a request for each part, and the records know better |
| A decision of the market's owner is awaited in an interrupt of the graph, and the policy is asked again afterwards | As for our own approvals |
| A run that fails is not repeated. The fixed order does what is left | A customer waits, and the ledger knows what has happened |

**Cost.** Two to three times as many requests to the model. An agent has more chances to choose badly than a single question had. What it can do wrong is limited to what is open.

**Alternative:** a LangGraph graph around the old desk. Refused: it would use the name and change nothing.

## 9. Who reads and who checks (`ADR-16`, 2026-12-26)

**Reason.** In [graded run 1](../evals/simhours/graded-1/README.md) four cases were lost, and in none of them did a safeguard have to be weaker. Code had interpreted where it should have compared, and the model had no word for what it saw.

| Task | Who | Before |
| --- | --- | --- |
| What a customer means: order, call, question, price, "not now", whose opt-out | An agent, in a form that has a place for each ([judge.ts](../src/market/judge.ts)) | An order or a price could only be reported as a question about the product. A pattern alone decided that somebody had opted out, also when they spoke of a colleague |
| From when a rule counts, for which company size, which weeks it allows | Code compares ([terms.ts](../src/market/terms.ts)). What cannot be read is not in force (a time) or covers everybody (a size) | Every rule counted at once and for everybody. "Cannot start in week-4" was a no to all weeks |
| A rule wants the owner's approval | Code asks for it in their channel, names the rule, waits, and accepts a no | The case was given up with the hint that somebody has to decide |
| Ops and Finance have to be asked | Code asks. Rules that they have named and that the start keeps are not asked for again. Then the offer at the list price may go out | Asked for every customer, and the offer waited for the owner as well |
| Prices, wording, amounts, order numbers, one act once, opt-outs, kill switch | Code, unchanged | |
| Which agent does the next step, and in which order | The records, unchanged (`ADR-15`) | |

**What stays with code although an agent could do it:** the order of the steps in a sale. The lead agent plans the first messages and has no other work in a market. One run of it is what the work needs, and more runs would only cost requests.

**Added on 2026-12-26, before graded run 2.** The owner's approval of `RULE-05` is asked for once for all orders at the price in force, and no longer only for each one. Their approval, or their own words that none is needed, is that approval. It frees no order with a discount, at another price or for a customer whom one of their rules singles out. And code checks who agrees: an engineer's wish for a pilot is no order of their team.

**A plain opt-out still counts without a model.** Only words about somebody else, from a writer who wants an answer, are read first, and without a model they count as an opt-out too.

**Alternatives.** Leave the comparison of days and sizes to the model: refused, because it had compared them wrongly or too early. More patterns for customers' words: refused, because each run brings new words. A general engine for rules: refused, three kinds of terms were enough.
