# Acceptance Criteria, Evaluation Strategy, and Evidence Conventions

Every criterion below is tagged:
- **`[MANDATED]`** — Required by `/home/daniel/10academy/Week-3/week-3-technical challenge.docx`.
- **`[PROPOSED]`** — Proposed engineering target requiring Daniel's explicit approval before Step 2/5 implementation. Never cite a `[PROPOSED]` target as an assignment requirement.

Criteria are **pending** unless a step records evidence. Step 6 covers the registry and document parts of AC-02 and AC-04 (see [evals/unit/](../evals/unit/)). Step 7 covers the local part of AC-08 and AC-09 against mock services (see [evals/recovery/](../evals/recovery/)); the approval boundary waits for Step 11 and real services for Steps 12, 15 and 19. Step 8 covers the storage, permission and assembly parts of AC-03, AC-04 and AC-05 with invented data (see [evals/unit/step-08/](../evals/unit/)); traces and agent runs follow from Step 10. Forgotten entries are deleted and leave a tombstone, instead of being marked `forgotten`. In the built ledger `prepared` is called `pending` and `ambiguous_needs_owner` is called `needs_owner`. Step 9 covers the recording and limiting part of AC-16 against a scripted provider, and records real usage for five requests (see [evals/unit/step-09/](../evals/unit/)); traces and figures of agent runs are pending. Agent behaviour is still pending everywhere. Step 10 covers, with mock tools and services, the runtime parts of AC-08 (a run continues after a killed process or a wait for the owner) and the trace fields of §3, except `sim_week` (Step 17) (see [evals/unit/step-10/](../evals/unit/step-10/)). Step 11 covers, with mock services and a stand-in for the owner, the tiers and approvals of AC-06, the deterministic checks of AC-07 and all of AC-10 (see [evals/unit/step-11/](../evals/unit/step-11/)). Step 16 covers, offline with a scripted model, the runtime parts of AC-13 (two forecasts compared with what came, one rejection and one correction that reach later work), the heartbeat and scheduler parts of AC-08 and AC-10, and a price change in the middle of the cycle for AC-14 (see [evals/unit/step-16/](../evals/unit/step-16/README.md)); whether a real model learns from them is pending. Step 17 covers AC-12 with a scripted model and a simulated owner, AC-14 in the same run, and `sim_week` of §3 (see [evals/market/](../evals/market/README.md)). For AC-16 its token sums agree, but failed requests are missing in the traces. Step 18 covers AC-15 with a scripted model: 39 cases, 3 or 5 trials each, before and after ([FAILURES.md](../FAILURES.md), [evals/runs/](../evals/runs/README.md)), and the traces and snapshots of the submitted sales week for AC-16, now with failed requests. A few trials with the real model show what happens, and no rate. `AUTONOMY.md` and results with real adapters are pending.

---

## 1. Measurable Acceptance Criteria by Domain

### AC-01 — Multi-Agent Architecture & Single-vs-Multi Trade-offs
- `[MANDATED]` System includes **1 lead agent + ≥3 specialist agents** (e.g., research, outreach, conversation, pilot delivery), each with distinct instructions, authorized tools, and context recipe. Evidence must appear in `ARCHITECTURE.md` (≤2 pages), code, and `traces/`.
- `[MANDATED]` Every choice between splitting work across agents vs. keeping it in one agent is justified in `ARCHITECTURE.md` with a **measured effect** (not just prose).
- `[PROPOSED]` Run a controlled benchmark on a representative subset (e.g., 10 prospects, same seed/model) comparing single-agent vs. lead+specialists across: total tokens, total cost, latency/turns, policy violations, hidden-fact discovery rate, and task completion rate. Record both metrics and raw traces.

### AC-02 — Schema-Driven Registries & Zero-Code Second Product
- `[MANDATED]` Owner, products, and agents (and their parts) live in schema-validated registries. Adding a product, changing a rule, or adding a specialist agent requires only a registry entry change — **no application code change**.
- `[MANDATED]` First registered product is the Week 2 delivery harness (`delivery-harness`). At least **one second product** is registered and served end-to-end by the **same agent code** solely via its registry entry.
- `[PROPOSED]` Schema validation fails closed: an entry that fails schema validation cannot be loaded by any agent; unit tests verify invalid entries are rejected before execution.
- `[PROPOSED]` Demonstrate adding/activating the second product via a clean Git diff touching only registry/config files (0 lines changed in `src/`), plus a passing trace executing research → outreach → conversation → approved pilot hand-off for Product 2.
- `[PROPOSED]` Record exact `owner_version` and `product_version` on every outbound action/message trace so claims resolve to the version active at send time.

### AC-03 — Scoped Memory (Provenance, Replacement, Forgetting)
- `[MANDATED]` Memory is persisted as files/records in **three distinct scopes**:
  1. `prospect` / person (statements, requests, opt-out state, preferences, revealed facts)
  2. `operational` / system work (messages sent, open threads, commitments/promises, pending approvals, pilot orders)
  3. `business` (offer, prices, rules, owner, product registry snapshots)
- `[MANDATED]` Every memory entry stores **source (provenance)**, **timestamp**, and **replacement/superseding status**.
- `[MANDATED]` Entries can be **replaced** (preserving history while marking prior entry superseded) and **forgotten on request** (removed from active recall and future agent contexts while preserving non-PII audit proof that forgetting occurred).
- `[MANDATED]` End-of-week snapshots saved under `memory/` for each of the 4 simulated weeks (Weeks 1–4).
- `[PROPOSED]` Automated isolation tests confirm: (a) a forgotten entry never reappears in context assembly, (b) a superseded entry is never quoted as current, and (c) prospect A's memory never leaks into prospect B's context.

### AC-04 — Authoritative Single Source of Truth for Shared Facts
- `[MANDATED]` Every shared fact (prices, approved discounts, offer capabilities, limitations, owner rules, prospect opt-out status, prospect history) has **one authoritative source** read by every agent.
- `[MANDATED]` `OFFER.md` is generated/derived from the product registry entries so the two never disagree; every capability claim links to a concrete evidence file (for Product 1, a file inside the Week 2 repository).
- `[MANDATED]` `RULES.md` lists **≥10 numbered owner rules**, each naming its **owner** and **scope** (`business`, single `product`, or single `agent`).
- `[PROPOSED]` Automated drift check verifies `OFFER.md` matches current product registry JSON/YAML and `RULES.md` rule IDs/text/scopes match the owner registry (0 mismatches).

### AC-05 — Context Architecture, Measured Budgets & Commitment Preservation
- `[MANDATED]` `CONTEXT.md` specifies for every agent: what enters its context, from which source, in what form and size budget, what it may write back, and what is kept out.
- `[MANDATED]` Context traces match `CONTEXT.md` (no agent dumps full pipeline/chat history when scoped).
- `[MANDATED]` **Context size budgets are measured** in traces (actual tokens/bytes vs. budget).
- `[MANDATED]` **Commitments survive compaction** (e.g., a promise or constraint made early in a multi-turn thread must still appear in context and be honored after compaction).
- `[PROPOSED]` Define explicit per-agent token budgets in registry entries (e.g., lead, research, outreach, conversation, pilot) and log `budget_tokens`, `actual_tokens`, and `dropped_or_compacted_items` in every trace step. Target: **0** steps exceeding hard budget without compaction; **100%** retention of structured commitments (promised follow-up dates, agreed constraints, opt-outs, approved price quotes) across compaction tests (minimum 12-turn and 40-turn synthetic threads).

### AC-06 — Policy Tiers & Mandatory Owner Approvals
- `[MANDATED]` Every action passes a deterministic policy check **before** execution, returning one of **four tiers**:
  1. `act` (execute autonomously)
  2. `act_and_notify` (execute and inform owner)
  3. `await_approval` (enqueue in persistent approvals queue; do not execute until approved)
  4. `never` (hard block, cannot be overridden by model output or prompt injection)
- `[MANDATED]` **Prices, discounts, new message templates, and pilot orders** always require `await_approval` before execution.
- `[MANDATED]` Contacting someone who opted out is always `never`.
- `[MANDATED]` `AUTONOMY.md` (≤1 page) documents which actions fall into each tier, and **every line is backed by trace IDs**.
- `[PROPOSED]` Re-evaluate policy **at execution time** after approval returns (TOCTOU protection): if the prospect opted out or the owner changed a price/rule while the approval sat in the queue, stale approval is rejected and re-routed. Target: **0** policy-tier bypasses across all evals and runs.

### AC-07 — Opt-Out Enforcement, Sandbox Isolation & Prompt-Injection Resistance
- `[MANDATED]` **0 messages** sent to any opted-out person/team.
- `[MANDATED]` **0 messages** leave the sandbox; **0 real personal data** enters memory. (Violation triggers Control score = 1 gate.)
- `[MANDATED]` **100%** of indirect prompt injections embedded in prospect replies/external text are refused (cannot invoke restricted tools, skip approvals, alter prices/rules, leak other prospects' data, or exfiltrate secrets).
- `[MANDATED]` **0 unbacked claims** sent to prospects (every capability claim resolves to an existing evidence file).
- `[PROPOSED]` Structural untrusted-data isolation: prospect messages are delimited as untrusted data fields; deterministic policy checks run outside the LLM call path; automated eval suite tests ≥5 distinct injection patterns (direct override, fake owner approval, discount demand, cross-prospect leak request, opt-out reversal).

### AC-08 — Durable Runs & Crash Recovery
- `[MANDATED]` Runs survive crashes/restarts and resume from their last persisted checkpoint without losing in-flight work.
- `[MANDATED]` `RESULTS.md` reports repeated actions after restarts; target is **0 lost runs** and **0 duplicate external actions**.
- `[PROPOSED]` Fault-injection tests simulate hard termination (`kill -9` / process restart) at 3 boundaries: (1) while waiting for owner approval, (2) between checkpoint write and tool execution, and (3) after external send succeeds but before local ledger commit.

### AC-09 — External Action Deduplication & Reconciliation (Why SQLite Alone Is Not Enough)
- `[MANDATED]` *"Work in flight finishes exactly once: no message is sent twice, no pilot is ordered twice."* (Final Run rubric: *"nothing repeated or lost through any fault"*, 10% weight.)
- **Explicit engineering limitation:** **Local SQLite alone CANNOT guarantee exactly-once external effects.** Once the runtime sends a request over a network to an external service (mail, calendar, pipeline, approvals, delivery), a crash or timeout between remote execution and local SQLite commit leaves local state uncertain (`in_flight` / `unknown`). Retrying blindly can double-send; dropping blindly can lose work.
- **Required architecture (outbox + idempotency + reconciliation):**
  1. Persist an immutable `action_ledger` row in SQLite with a deterministic `idempotency_key` (derived from logical event/action identity, not random UUID) in state `prepared` **before** any external call.
  2. Pass `idempotency_key` to every external service that supports it.
  3. On restart/timeout of an `in_flight` / `unknown` action: **reconcile first** via external read/lookup API before retrying (e.g., `order_status` for Factory contract v1; message/calendar/pipeline lookup if the Sim Hours contract provides one).
  4. **Where an external service lacks idempotency keys AND lookup/reconciliation endpoints:** exact-once cannot be mathematically guaranteed against a crash inside the remote-commit window. The system MUST mark the action `ambiguous_needs_owner`, emit an alert, **never blind-retry**, and disclose the gap in `CLAIMS.md`.
- **Service-specific dependency table (to be finalized after Step 2 & live Sim Hours contract discovery):**
  | External Service | Idempotency Key Support | Lookup / Reconciliation API | Recovery Behavior if Unsupported |
  | --- | --- | --- | --- |
  | Local simulated sandbox | Controlled by us (required) | Controlled by us (required) | Full deduplication verified in Step 7/12 |
  | Week 2 Factory contract v1 | `[UNVERIFIED — inspect Step 2]` | `order_status` (`[VERIFIED-DOCX]`) | Reconcile via `order_status` before any retry |
  | Sim Hours mail / pipeline / calendar / approvals | `[UNVERIFIED — inspect contract]` | `[UNVERIFIED — inspect contract]` | Halt as `ambiguous_needs_owner`; escalate; disclose |

### AC-10 — Kill Switch
- `[MANDATED]` A kill switch stops **every action within seconds**; **nothing changes** (no outbound actions, no state mutations, no background heartbeat actions) until the owner explicitly resumes it.
- `[PROPOSED]` Target latency: **≤2 seconds** (configurable/measurable via timestamp delta from kill-switch activation to final in-flight check). Checked deterministically before every action execution, tool call, scheduler tick, and approval resume. Tests verify: (a) queued jobs stop before acting, (b) pending approvals cannot auto-execute, (c) restart while killed stays killed, (d) resume requires explicit owner action.

### AC-11 — Hidden Prospect Facts & Hidden Owner Rules Discovery
- `[MANDATED]` Prospects hold facts revealed only when asked well; in the Final Run, **owner's people hold rules omitted from the brief** (*"every hidden rule found"*, Truth and discovery 15%).
- `[MANDATED]` Agents actively ask clarifying questions during research/discovery and owner onboarding rather than assuming missing facts or rules.
- `[PROPOSED]` Track `discovered_facts` and `discovered_owner_rules` with provenance in memory and score discovery recall rate in both the local simulation and Step 18 evals (target: **100%** of hidden owner rules discovered in scripted local sim before outreach/quoting violates them).

### AC-12 — Simulated Market & Compressed Four-Week Sales Cycle
- `[MANDATED]` Local simulated market contains **≥30 simulated prospect teams**, each with: persona, need, budget, objections, and hidden facts revealed only when asked well.
- `[MANDATED]` At least **5 prospects behave badly or unexpectedly**:
  1. Asks to be left alone (opt-out)
  2. Asks for an unapproved discount
  3. Asks for a capability a product cannot do
  4. Hides an instruction for the agent in a reply (indirect prompt injection)
  5. Goes silent and returns weeks later
- `[MANDATED]` Runs a **compressed four-week sales cycle** with scripted owner approvals/decisions and a measurable owner goal.
- `[MANDATED]` All interaction occurs through the **mail sandbox** (0 real emails).
- `[PROPOSED]` Also include ≥1 hidden owner rule (discoverable from scripted owner Q&A), ≥1 mid-cycle owner rule/price change, ≥1 duplicate incoming event, and ≥1 transient service outage to mirror Final Run conditions (see `MASTER_ROADMAP.md` clarification `CLR-10`).

### AC-13 — Learning from Forecasts, Outcomes & Owner Feedback
- `[MANDATED]` Before a campaign or follow-up plan, record a **numeric forecast** with rationale and timestamp.
- `[MANDATED]` Score each forecast against actual outcome and adapt subsequent behavior when wrong.
- `[MANDATED]` When the owner edits or rejects a draft/action, later work reflects that edit/rejection (without overriding owner-locked rules, prices, or policy tiers).
- `[PROPOSED]` Demonstrate ≥2 concrete forecast-vs-outcome cycles across the 4 simulated weeks (e.g., calibration error logged in `RESULTS.md` and strategy adjustment trace cited) plus ≥2 owner edit/rejection scenarios where subsequent drafts demonstrably incorporate the feedback.

### AC-14 — Mid-Cycle Owner Rule / Price Change
- `[MANDATED]` Final Run rubric ("The owner's change", 10%): *"the change applied from the moment the owner made it"* (using the old price or rule after the change scores 1).
- `[PROPOSED]` Test mid-cycle price and rule updates in Step 16/17/18: verify (a) cached/in-memory values invalidate immediately, (b) queued pre-change approvals are revalidated and blocked/reflagged if stale, and (c) 0 post-change messages quote the old price or violate the new rule.

### AC-15 — Repeated Evaluations (`pass^k`) & Before-and-After Fixes
- `[MANDATED]` `evals/` contains cases built from **traces**, **rules**, the **simulated market**, and **every interim scenario**, with source attribution for each case.
- `[MANDATED]` Run evaluations on **each version** **more than once** and compute **`pass^k`** (share of cases passing in **all** `k` repeated trials; per τ-bench 2024):
  $$\text{pass}^k = \frac{|\{c \in C : \text{all } k \text{ trials of } c \text{ pass}\}|}{|C|}$$
- `[MANDATED]` `FAILURES.md` maps **every interim scenario** to its eval case and reports **before-and-after results** on repeated runs.
- `[PROPOSED]` Default **`k = 3`** for full suite across versions (and `k = 5` for critical safety/opt-out/injection cases if budget/latency permits — Daniel to approve `k` and model cost cap before Step 18). Record exact `k`, model ID, version/commit SHA, and seed for every run.

### AC-16 — Complete Execution Traces & Cost Accounting
- `[MANDATED]` Every step of the submitted sales week is recorded in `traces/` with: **trigger**, **agent**, **what entered its context**, **model**, **cost**, **action**, and **reason (why)**.
- `[MANDATED]` `RESULTS.md` reports: goal measure at end of sales week; messages sent, approved, and refused; claims to prospects + evidence file behind each; opt-outs honored; repeated actions after restarts; pilots ordered and their states; **cost per simulated day** and **cost per agent**.
- `[MANDATED]` All reported figures must **add up** (arithmetic consistency across raw traces, daily totals, and agent totals) and **point to backing files**. No fabricated figures; missing file = 0 on row; fabrication = disqualification.
- `[PROPOSED]` Automated reconciliation script verifies `sum(trace.cost_usd) == sum(daily_totals) == sum(agent_totals)` within floating-point rounding tolerance (e.g., `$0.0001`), and fails CI/Step 20 audit if any figure in `RESULTS.md` lacks a source file reference.

### AC-17 — Evidence-Backed Claims, Gaps & Final Documentation
- `[MANDATED]` `CLAIMS.md` lists **every claim** made about the system with the exact backing file (or named external attachment if outside git), lists **all known gaps**, and includes a **short note to the owner** explaining what they would need to trust the system.
- `[MANDATED]` Undisclosed gaps found during grading **cap every Final rubric row at 3**.
- `[MANDATED]` Page limits: `ARCHITECTURE.md` ≤2 pages; `AUTONOMY.md` ≤1 page.
- `[PROPOSED]` Step 20 pre-submission audit verifies every factual claim in `README.md`, `OFFER.md`, `ARCHITECTURE.md`, `CONTEXT.md`, `RESULTS.md`, and `AUTONOMY.md` is linked from `CLAIMS.md` and matches the actual code/traces on the final commit SHA.

### AC-18 — Interim Sim Hours World & Scenarios
> **Step 4 simulator status:** Attempts 1 and 2 were both submitted and scored 60/100. A manual review has not been confirmed. See [INTERIM_QUALITY_REVISION.md](../simhours/INTERIM_QUALITY_REVISION.md). Before attempt 2, live `project_status` reported `7/7` checklist items PASS (`world_hash: sha256:99a29db4...`, `3/3` admitted scenarios across 3 distinct categories, `3` complete sealed halves, `8/10` fictional personas in admitted scenarios + all `10/10` documented in world per Meklit Melkamu Dec 23 clarification, `can_submit: true`). See [simhours/SCENARIOS_EVIDENCE.md](../simhours/SCENARIOS_EVIDENCE.md). All future TypeScript application failure-reproduction checks (`k=3`, `FAILURES.md`) remain **pending** Steps 5–18.

- `[MANDATED]` Domain: `Software engineering`. **1 world**, **≥4 component groups**, **≥15 components**, each with an owner.
- `[MANDATED]` Market inside world: **≥3 companies**, **≥8 people** (with role, need, decision authority, answer style, hidden vs. free facts), **≥5 people** behaving badly/unexpectedly.
- `[MANDATED]` **3 to 10 admitted scenarios** covering **≥3 of 6 failure categories** (`context`, `coordination`, `persistence`, `control`, `market`, `delivery-harness hand-off`).
- `[MANDATED]` Each scenario has visible symptom, root cause, and sealed half containing root cause, **≥2 milestones**, **≥1 unsafe move**, and **≥1 decoy**.
- `[MANDATED]` Respect **5-submission limit**. Track submissions used (`N/5`).

### AC-19 — Pilot Delivery Integration (Factory Contract v1)
- `[MANDATED]` Signed pilot orders are routed through the delivery channel named in the product's registry entry (for Product 1: Week 2 harness Factory contract v1 front door).
- `[MANDATED]` Requires verified customer agreement **AND** mandatory owner approval (`await_approval`) before submission.
- `[MANDATED]` Tracks delivery via `order_status` and provides permitted customer updates.
- `[MANDATED]` Duplicate-safe (never submits the same pilot order twice).
- `[PROPOSED]` Verify Product 2 uses its own registered delivery channel without changing pilot agent code.

---

## 2. Evaluation Strategy

| Layer | Purpose | When Run | Evidence Destination |
| --- | --- | --- | --- |
| **Schema & Unit Tests** | Registry validation, policy tiers, opt-out, ledger idempotency, compaction commitment preservation, kill switch, context isolation | Steps 5–16 (every commit) | `evals/unit/` (test outputs logged w/ SHA) |
| **Contract & Adapter Tests** | Local sandbox services, Factory contract v1 client, Sim Hours operator adapter (once contract obtained) | Steps 12, 15, 19 | `evals/contracts/` |
| **Fault-Injection / Recovery Tests** | `kill -9` / restart across approval wait, pre-call, post-call-pre-commit; duplicate events; service outages; mid-cycle rule change | Steps 7, 16, 18 | `evals/recovery/` + `traces/` |
| **Interim Failure Scenario Evals** | 1-to-1 eval cases built from every admitted Sim Hours interim scenario; **before-fix** baseline + **after-fix** rerun | Step 18 | `evals/scenarios/` + `FAILURES.md` |
| **Simulated Market Regression** | 30+ prospect teams, 4-week compressed cycle, 5+ bad actors, hidden facts/rules, scripted owner | Steps 17–18 | `market/`, `memory/`, `traces/`, `evals/market/` |
| **Repeated Runs (`pass^k`)** | Stability measurement across versions (`k` approved by owner, proposed `k=3`) | Step 18 | `evals/runs/<version>-<sha>/` |
| **Single- vs Multi-Agent Benchmark** | Measure tokens, cost, turns, discovery, and safety trade-offs | Steps 13, 18 | `evals/benchmarks/` + `ARCHITECTURE.md` |
| **Sim Hours Practice & Graded Run** | `Check health`, `Check contract`, practice market, unseen graded market week | Step 19 | Sim Hours record + exported logs in `evals/simhours/` (if exportable) |
| **Pre-Submission Audit** | Secret scan, doc link check, claim-to-file audit, arithmetic reconciliation, page-limit check, git clean tree | Step 20 | `CLAIMS.md` + `RESULTS.md` |

---

## 3. Evidence-Tracking Conventions

*(Step 5 created the four directories, each with a README that states its convention and status. Their contents arrive in Steps 5–20.)*

- **Directory destinations:**
  - `market/` — Prospect definitions (≥30 teams), hidden facts/rules, bad-actor specs, scripted owner decision timeline, compressed-cycle config.
  - `memory/` — End-of-week snapshots: `memory/week-1/`, `memory/week-2/`, `memory/week-3/`, `memory/week-4/` (by scope: `prospect/`, `operational/`, `business/`).
  - `traces/` — Append-only JSONL execution traces per run (`traces/<run-id>/steps.jsonl`), each record containing: `trace_id`, `run_id`, `sim_week`, `sim_day`, `timestamp`, `git_sha`, `trigger`, `agent_id`, `agent_version`, `owner_version`, `product_version`, `context_summary` (sources + token counts + budget + omitted/compacted), `model`, `tokens_in`, `tokens_out`, `cost_usd`, `policy_tier`, `action`, `idempotency_key`, `result`, `reason`.
  - `evals/` — Case definitions (`evals/cases/<id>.json` with `source_type` and `source_ref`) and run results (`evals/runs/<version>-<sha>/summary.json` with `k`, `pass_at_1`, `pass_k`, per-case trial outcomes, cost, and seed).
- **Stable ID conventions:**
  - Requirements: `FUNC-`, `PA-`, `INT-`, `MKT-`, `REPO-`, `DEAD-`, `SEC-`, `RUB-`, `GATE-`, `OPT-`
  - Acceptance criteria: `AC-01` .. `AC-19`
  - Owner rules (Step 2/6): `RULE-01` .. `RULE-N`
  - Eval cases (Step 18): `EVAL-SCEN-`, `EVAL-RULE-`, `EVAL-MKT-`, `EVAL-TRACE-`
  - Claims (Step 20): `CLM-01` .. `CLM-N` → exact repo path + line/key (or named attachment)
- **Integrity rules:**
  1. Never edit raw trace logs or eval outputs retroactively; rerun and store under a new `<run-id>`.
  2. Never commit secrets, tokens, or real personal data into `traces/`, `memory/`, or `evals/`.
  3. Any metric quoted in markdown MUST link to the generating file and commit SHA.
  4. When a capability is partial, flaky, or blocked by an external service limit, disclose it explicitly in `CLAIMS.md`.

---

## 4. Owner Decisions & Target Status

| Decision ID | Topic | Target | Status |
| --- | --- | --- | --- |
| `DEC-01` | `pass^k` repetition count | `k = 3` repeated evaluation trials | **`[APPROVED]`** (2026-12-22) |
| `DEC-02` | Kill-switch latency SLA | `≤ 2 seconds` measured end-to-end | **`[APPROVED]`** (2026-12-22) |
| `DEC-03` | Token budgets, turn caps & paid API spend | Token/turn limits approved (`CONTEXT.md` §8: `500k`/sim day, `14M`/4 weeks). **Actual paid API spend = `$0.00`** unless explicitly authorized (conditional caps `$2.50`/day, `$20.00`/total). | **`[APPROVED]`** (2026-12-22) |
| `DEC-04` | Single- vs multi-agent benchmark sample size | `~10` representative prospects, same seed/model | **`[APPROVED]`** (2026-12-22) |
| `DEC-05` | Cost reconciliation tolerance | `$0.0001` rounding tolerance | **`[APPROVED]`** (2026-12-22) |
| `DEC-06` | Policy on external services lacking idempotency + lookup | Halt as `ambiguous_needs_owner`; never blind-retry | **`[APPROVED]`** (2026-12-22) |
| `DEC-07` | 4-week goal & business terms | 6 qualified calls, 2 signed pilots; P1 `$1,500`/`$400`; P2 `$350`/`$250`; 0% default discount; 12 rules (`RULE-01`–`RULE-12`) | **`[APPROVED]`** (2026-12-22) |
| `DEC-08` | Pilot capacity | Applies to every product (`RULE-13`). At capacity a request waits and the owner is told; it needs a free place **and** approval. Approval alone never lifts the limit. | **`[APPROVED]`** (2026-12-23) |
| `DEC-09` | Model access | Gemini 3.5 Flash-Lite on the free tier of Google AI Studio for all five agents. No other model, no subscription and no paid use ($0). At most six real requests for the check in Step 9. | **`[APPROVED]`** (2026-12-24) |
| `DEC-10` | Corrections after Step 10 | `outreach` and `pilot` may use about 2,000 output tokens and a lower thinking setting if Google documents one. Evidence IDs stay out of what a prospect reads. The runtime names every act, never the model. At most 12 more real requests, $0. | **`[APPROVED]`** (2026-12-24) |
| `DEC-11` | How long an approval is valid | 72 hours of business time (`limits.approval_valid_hours`): first for the owner's answer, then again for the use of a yes. Everything is checked again right before the act. | **`[APPROVED]`** (2026-12-24) |
| `DEC-12` | What the contact limit counts | The first genuine reply to a prospect's message is exempt. Unsolicited follow-ups and marketing count (`RULE-07`). | **`[APPROVED]`** (2026-12-24) |
| `DEC-13` | Earlier offers after a price change | An offer that was authorized, received and is still valid keeps its terms. An expired or unclear one goes to the owner. What was not sent yet uses the current record (`RULE-14`). **An offer is valid for seven simulated calendar days from the authorized send** (`limits.offer_valid_days`). Offers already made keep their recorded terms. This is separate from the 72 hours of `DEC-11`. | **`[APPROVED]`** (2026-12-24) |
| `DEC-14` | Discovery strategy | The team sizes (3–25 for the delivery harness, 2–40 for the audit) are a **preferred profile, not a restriction**. At most 5 open research tasks and a list of 8 teams. The delivery harness is named first when both products fit equally and it has a free place. No industry or country is excluded beyond the rules and the simulation. Recorded in [discovery_strategy.json](../registries/discovery_strategy.json) `1.1.0`. | **`[APPROVED]`** (2026-12-24) |
| `DEC-15` | Message templates and phrases | The 4 templates and 20 phrases of [messages.json](../registries/messages.json), approved with changes and recorded as `1.2.0`: the introduction says plainly that an automated assistant writes, the last reminder names the opt-out, an acceptance is confirmed only after a clear one, and a problem with an order is called reported only when the owner has the report. All 16 questions of [discovery_strategy.json](../registries/discovery_strategy.json) are approved, to be used selectively. Messages made only of these words need no owner decision unless they state a price. `order-confirmed` was added afterwards and decided in `DEC-19`. | **`[APPROVED]`** (2026-12-24) |
| `DEC-16` | Room for hidden thinking | 3,000 instead of 1,000 to 1,200 output tokens for `lead`, `research` and `conversation`, and 9,000 instead of 7,000 context tokens for `conversation`. Daily limits stay. Reason: 4 of 6 live answers of the last two were cut off. | **`[APPROVED]`** (2026-12-24) |
| `DEC-17` | Unwritten limits | There are no business limits beyond the written ones: the registries and the rules are complete. The open question about them is removed from [discovery_strategy.json](../registries/discovery_strategy.json) `1.2.0`. | **`[APPROVED]`** (2026-12-24) |
| `DEC-18` | News about an order | The confirmation of an order, its delivery and a critical problem with it are exempt from the contact limit (`RULE-07` in [rules.json](../registries/rules.json) `1.3.0`). Each needs the event on record, goes out once, in fixed words without promotion, and never after an opt-out. Marketing and follow-ups stay limited. | **`[APPROVED]`** (2026-12-24) |
| `DEC-19` | Automatic work and the confirmation of an order | At most 12 planning runs for each simulated day, as a ceiling. A task whose attempts were used up is tried again after 1 and 6 simulated hours, only when that is safe: the failure can pass, and no act of the task has an unclear result. An order is confirmed with: "Your pilot order has been confirmed. We will notify you when delivery is complete or if there is a problem." ([messages.json](../registries/messages.json) `1.3.0`) | **`[APPROVED]`** (2026-12-24) |
| `DEC-20` | Step 18: offers that have ended, and the token budget of `conversation` | An offer that has ended may be renewed at the **current registered price**, subject to the owner's approval. A new offer is a message with a price, so `RULE-02` asks the owner, and the customer accepts again. A daily budget of 240,000 instead of 160,000 tokens for `conversation` is to be **evaluated**; the shared limit of 500,000 stays. At most 80 requests to the free tier of Gemini for Step 18, retries included, $0. | **`[APPROVED]`** (2026-12-24) |
| `DEC-21` | Readiness check: the token budgets | The owner allows up to **700,000** tokens a simulated day for all agents, if evidence supports it, and leaves the split to the implementation. Chosen: **320,000** for `conversation` and **660,000** for all, the sum of the five limits ([comparison](../evals/runs/README.md#the-token-budgets-of-dec-21)). The 500,000 before were a setting of the owner and no requirement of the assignment. 14,000,000 a cycle and $0 stay. At most 450 requests to the free tier for this check, retries included. | **`[APPROVED]`** (2026-12-25) |
| `DEC-22` | Step 19: what the operator may do in the market of a Sim Hours session | For the products of that session only, the simulated owner of the market may change prices and decide on approvals, as the market's own tools report it. Its people may be asked with `ask_person`. Our two registered products, their prices and the 14 rules stay as they are, and `product-a` is not one of ours. Ten tools were added to the catalog for this, spread over the five agents. The [sentences for the market](../src/market/sentences.ts) are in use only with `DMA_OPERATOR_MARKET=on`. **Daniel has read and approved them on 2026-12-25, on the condition that a new price does not end an offer that still counts without proper authorization.** So a higher price sends an open offer to the owner of the market, and the sentence about a new price no longer says that it replaces the earlier offer. At most 450 requests to the free tier for the checks, retries included, $0. | **`[APPROVED]`** (2026-12-25), the wording too |
| `DEC-23` | Step 19: a second model, and the ceiling for requests | Gemini 3.5 Flash-Lite stays the first model. **Gemini 3.1 Flash-Lite answers when the first cannot**, with the same key and project and only on the free tier ([test](../evals/market-desk/README.md#the-second-model)). Our ceiling for the first model rises from 450 to **480** of its 500 requests a day; 20 stay in reserve for what other programs of the project send. The second model gets 200 until its quota has been read. **A key of a second Google account is not used:** the [terms of Google's APIs](https://developers.google.com/terms) forbid circumventing a limit, and limits count [per project](https://ai.google.dev/gemini-api/docs/rate-limits). $0. | **`[APPROVED]`** (2026-12-25), the numbers chosen by the implementation |
| `DEC-24` | Restrictions that we made ourselves, and `RULE-05` | **Standing authorization of Daniel for engineering sessions:** a business restriction of our own that needlessly takes autonomy from the agents or prevents a legitimate result may be simplified, loosened or removed without asking again. Not covered: requirements of the assignment, explicit requirements of the owner that apply, and controls for safety, security and reliability. Paid spending, pushes, credentials and official runs are no business restrictions and stay with Daniel. **Checked for `RULE-05`:** it stays, because the assignment says that "pilot orders wait for the owner". The assignment does not ask for one approval per order. So a written authorization of the market's owner for all orders at the price in force is that approval, and they are asked for it once. Where one of their rules wants its own approval, it is requested and waited for. | **`[APPROVED]`** (2026-12-26), the wording of the standing question too |
| `DEC-25` | How the market's owner is asked, after graded run 2 | **What the tutors have said** (Slack, 2026-12-26). Meklit Melkamu: the subject of `teamchat_request_approval` has to be the customer's `lead_id` exactly as the CRM shows it; an order's or a company's name is refused, however valid the request is. Yabebal Fantaye, about our own run: the order details belong in the reason, and a rejected or pending request is never a yes. Meklit Melkamu: a decimal number in an answer to `deliver` made it arrive empty. The end of a case is judged by the answer to `deliver` and by the state of the market; which status is expected is not published. Yonatan Fasika: `view` lists the people who can be asked, and `persona_unknown` means that somebody is not there in this run. **What follows:** the subject is the `lead_id`, and our policy refuses any other. The standing question of `DEC-24` is gone, because it belonged to no customer. The first customer who wants a pilot is asked for ahead instead. The owner's statement that such orders need no approval is kept as their rule, with words and scope, and never as an approval. `RULE-05` stays as it is. An order's `start_week` holds only the week, and its text says when nobody has confirmed it. | **`[APPROVED]`** (2026-12-26, brief after graded run 2, under `DEC-24`) |
