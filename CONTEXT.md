# Context & Memory Architecture — decision-maker-agent

> **Status: Design-stage document (Step 2/20 — closed).** Registries exist since Step 6 ([registries/](registries/README.md)); memory, context assembly and compaction do not. `discovery_strategy.json` arrives in Step 12. Cost reconciliation (`$0.0001`), `k=3`, kill-switch target (`≤2 s`), and initial token/turn limits (§6) are **`[APPROVED]`**. Actual **paid API spend cap is `$0.00`** unless Daniel explicitly authorizes paid usage.

---

## 1. Single Authoritative Source for Every Shared Fact

No shared fact is duplicated across agent prompts or writable ad-hoc caches. Every agent reads facts dynamically from one authoritative source via the context assembler:

| Shared Fact | Authoritative Source | Derived / Read-Only Projections | Who May Write |
| --- | --- | --- | --- |
| Owner identity, goals, approval limits | `registries/owner.json` (versioned) | `memory/business/`, context prompt slot | Owner (config PR/edit) |
| Owner rules & policy tiers (`RULE-01`–`RULE-12`) | `registries/rules.json` (versioned) | `RULES.md` (generated), policy gate | Owner; mid-run override table in SQLite (`owner_overrides`) |
| Discovery questioning strategy & required slots | `registries/discovery_strategy.json` (versioned) | Context recipe slot for `lead` / `research` / `conversation` | Owner (config PR/edit) |
| Product capabilities, limits, pricing, evidence paths, delivery channel | `registries/products/<id>.json` (versioned) | `OFFER.md` (generated), evidence index | Owner (config PR/edit) |
| Agent definitions, instructions, tools, budgets, context recipes | `registries/agents/<id>.json` (versioned) | Executor runtime, `CONTEXT.md` audit | Owner (config PR/edit) |
| Prospect profile, statements, hidden facts, preferences | SQLite `memory_entries` (`scope = prospect`) | `memory/week-N/prospect/<team>.md` snapshot | `research`, `conversation` (append/supersede) |
| Opt-out / do-not-contact flag | SQLite `prospect_controls` (`opt_out` column) | Checked deterministically in policy gate & shown in context | `conversation` / owner (one-way lock; un-lock requires owner) |
| Messages sent, open threads, commitments, promises | SQLite `memory_entries` (`scope = operational`) + `action_ledger` | `memory/week-N/operational/` snapshot | Executor / deterministic service adapters |
| Pipeline stage & end state | SQLite `pipeline_state` (synced w/ external adapter) | Owner reports, `RESULTS.md` | Deterministic tool handler (post policy gate) |
| Pending approvals & decisions | SQLite `approvals` table | Owner approval queue UI/CLI | Policy gate (create); Owner (decide) |
| Active kill-switch state | SQLite `killed_runs` + env `KILL_SWITCH` | Checked at executor/adapter boundary | Owner only |
| Execution traces, tokens, costs | SQLite `traces` + `model_calls` | `traces/<run-id>/steps.jsonl`, `RESULTS.md` | Executor only (append-only) |

**Mid-run owner rule/price changes:** Stored with effective timestamp and incremented version (`owner_version` / `product_version`). The context assembler always reads the active version **per step** (never cached across sessions), and the policy gate revalidates queued approvals before execution.

---

## 2. Three Mandatory Memory Scopes

Every record in `memory_entries` (and its exported snapshot under `memory/week-N/`) carries:
- `entry_id`, `scope` (`prospect` | `operational` | `business`), `subject_id` (team/person ID, job/order ID, or business entity ID)
- `fact_key`, `value_json`, `source_type` (`prospect_reply`, `owner_brief`, `owner_qa`, `registry`, `tool_output`, `agent_inference`), `source_ref` (message/trace/file ID)
- `recorded_at` (ISO timestamp + `sim_week` / `sim_day`)
- `status`: `active` | `superseded` | `forgotten`
- `superseded_by` (nullable `entry_id`)
- `confidence` (`confirmed` | `inferred` | `unverified`)

### Scope definitions & access control
1. **`prospect` (per team/person):** What they said, asked for, objections, revealed hidden facts, tone/timing preferences, opt-out state. Isolated strictly by `subject_id` so Prospect A's notes **never** enter Prospect B's context.
2. **`operational` (system's own work):** Messages sent, open threads, active follow-ups, **structured commitments** (promised dates, agreed constraints, quoted approved prices, callback slots), pending approvals, pilot order IDs & statuses.
3. **`business` (owner, offer, rules):** Active offer summary, approved prices/discounts, numbered rules, evidence index, forecasts vs. actual outcomes, owner edits/rejections (lessons learned).

### Lifecycle: Provenance, Replacement, Supersession & Forgetting
- **Provenance:** Every fact cites its `source_ref`. Uncited claims cannot promote to `confirmed` and cannot justify outbound capability statements.
- **Replacement / Supersession:** Updating a fact (e.g., prospect changes budget or moves timeline) inserts a **new** row and marks the prior row `status = superseded`, `superseded_by = <new_id>`. Active context loads **only `status = active`** rows; history remains auditable.
- **Forgetting on request:** Marks matching `prospect` rows `status = forgotten`, scrubs `value_json` to `"[FORGOTTEN]"` in both SQLite and subsequent exported file snapshots, and stores a non-PII tombstone (`entry_id`, `forgotten_at`, `requested_by_ref`, `scope`) so the agent never recalls the data while proving compliance. (Opt-out suppression flag in `prospect_controls` is **preserved** as a non-content boolean/hash so forgetting never causes re-contacting an opted-out person!)
- **Weekly file snapshots:** At the end of each simulated week (Weeks 1–4), an exporter copies the already-live persistent file tree (below) into immutable snapshots under `memory/week-1/` … `memory/week-4/` grouped by `prospect/`, `operational/`, and `business/`.

### Continuous Persistent File Storage, Sync & Recovery (No Competing State)
Memory is maintained as **persistent, scoped files continuously throughout operation**, not merely weekly exports:
- **Live directory layout (`<state_dir>/memory/`):**
  - `prospect/<subject_id>.md` (+ JSON frontmatter with `memory_seq`, `content_sha256`, `opt_out` boolean summary)
  - `operational/commitments.json`, `operational/threads.json`, `operational/orders.json`, `operational/approvals-summary.json`
  - `business/owner-and-rules.json`, `business/offer-and-evidence.json`, `business/lessons-and-forecasts.json`
- **Single write authority & atomic materialization:** **SQLite** (`memory_entries`, `prospect_controls`, `approvals`, `action_ledger`) is the transactional write authority (ACID, savepoints, safe concurrent access). Immediately after every committed memory transaction, the memory projector atomically writes (`write temp` → `fsync` → `rename`) the affected scoped file with `memory_seq` and `content_sha256`.
- **No competing writes & crash recovery:** Agents never write files directly; all writes pass through the memory repository API. On startup/recovery (and before test assertions), a deterministic check compares each file's `memory_seq` / `content_sha256` against SQLite. Any missing, truncated, or stale file (e.g., crash between DB commit and rename) is **re-materialized from SQLite** before any agent runs. Manual owner edits are rejected unless submitted through the versioned registry or import command.
- **Consistent context retrieval:** The context assembler reads active projections keyed by `subject_id` and `memory_seq`, ensuring every agent sees the same committed facts, commitments, opt-outs, and pending approvals without reading half-written temp files.

---

## 3. Per-Agent Context Recipes & Token Budgets (`[PROPOSED]`)

All untrusted external text (prospect replies, brief text, owner-people Q&A) enters **only** inside delimited `<<DATA ...>>` blocks with delimiter neutralization (adapted from Week 2 `src/discovery/untrusted.ts`). Every trace logs `budget_tokens`, `actual_tokens`, `sources`, and `compacted_or_dropped_items`.

| Agent | Enters Context (Source) | Format | Token Budget `[PROPOSED]` | May Write Back | Explicitly Excluded |
| --- | --- | --- | ---: | --- | --- |
| `lead` | Owner goal & measure (`owner.json`); rule IDs + summaries (`rules.json`); pipeline aggregates (`pipeline_state`); pending approvals count (`approvals`); open risks/forecasts (`operational`); owner Q&A delta | Compact structured JSON + bullet summary | **6,000** | Forecasts, delegation briefs, owner-report drafts, discovered owner rules | Raw email bodies of all prospects; other runs' logs; secrets; raw tool JSON dumps |
| `research` | Target prospect profile (`prospect` scope); target product fit criteria & limits (`products/<id>.json`); open unknowns for this prospect; active owner discovery rules | Structured JSON + `<<DATA>>` prospect note | **5,000** | `prospect` facts (w/ `source_ref` + `confirmed`/`inferred`), open questions, fit score | Other prospects' data; pipeline totals; pricing negotiation history; approval tokens |
| `outreach` | **One** prospect's fit brief (`prospect` scope); target product `OFFER` summary + approved evidence IDs (`products/<id>.json`); approved message templates; active opt-out flag (`prospect_controls`); relevant owner edits/style notes (`business`) | Structured JSON + template list | **4,500** | Drafted outreach (`operational`), `await_approval` requests (new template/price) | Full pipeline; other prospects; internal agent logs; unapproved prices; multi-turn threads of other contacts |
| `conversation` | **One** prospect's active thread (recent turns verbatim + compacted older turns); **pinned structured commitments** (`operational`); active `prospect` facts + opt-out flag; active product claims + evidence IDs + limits; active pricing/rules (`rules.json`, `products/<id>.json`) | Structured JSON + `<<DATA>>` thread turns | **7,000** | `prospect` updates, `set_opt_out`, `operational` commitments, reply drafts, call-book/pilot-handoff requests | Other prospects' memory/threads; full raw trace logs; secrets/API keys; unapproved discount tables |
| `pilot` | Agreed pilot spec & customer confirmation (`operational`); product delivery channel & limits (`products/<id>.json`); active approval status (`approvals`); current `order_status` snapshot | Strict JSON schema | **3,500** | `submit_pilot_order` request (`await_approval`), delivery status notes (`operational`), customer status update drafts | Unrelated prospects; cold outreach drafts; pricing negotiation prose; factory/app tokens |

---

## 4. Commitment-Preserving Compaction

When a prospect thread or operational log exceeds **75%** of its context slot budget (`[PROPOSED]`):
1. **Never summarize pinned fields.** Before calling the summarizer, deterministic code extracts and pins a JSON `pinned_state` block that bypasses LLM compaction verbatim:
   - `opt_out` flag & timestamp (from `prospect_controls`)
   - Active approved price quotes & validity (`owner_version` / `product_version`)
   - Pending approvals & status (`approvals`)
   - Structured commitments (`promise_id`, `who`, `what`, `due_sim_day`, `status`, `source_ref`)
   - Discovered product constraints / unsupported requests declined
   - Active pilot `order_id` & `order_status`
2. **Summarize only narrative older turns** (keeping the most recent 6 turns verbatim `[PROPOSED]`), producing a bounded narrative summary tagged `compacted_from_turn_range` and storing the original turns untouched in SQLite (lossless archive).
3. **Post-compaction invariant check:** Deterministic verifier asserts every item in `pinned_state` is present byte-for-byte in the assembled context before calling the model; if missing, abort and re-inject.
4. **Trace proof:** Every compacted step logs `compaction_applied: true`, `tokens_before`, `tokens_after`, `pinned_commitment_ids[]`, and `archived_turn_ids[]`.

---

## 5. Configurable, Versioned Discovery & Questioning Strategy

Discovery never relies on lucky phrasing or hardcoded question strings. A versioned registry record (`registries/discovery_strategy.json`, referenced by `strategy_version` in every trace) defines **what must be learned, in what order, and when to stop or escalate**, while the LLM turns active open slots into natural, prospect-specific questions:

| Dimension | Registry-Defined Mechanism (`discovery_strategy.json`) | Stopping / Guard Rule |
| --- | --- | --- |
| **Missing prospect facts** | Typed slot list per `product_id` (e.g., `stack`, `backlog_scope`, `sandbox_willingness`, `decision_authority`, `budget_band`, `timeline`, `supervision_acceptance`, `compliance_constraints`). Each slot carries `priority` (`required` \| `preferred`), `ask_role`, and `qualification_impact`. | Never advance to quoting/pilot hand-off while a `required` slot is `unknown` unless explicitly waived by owner. |
| **Hidden owner rules** | Pre-outreach and pre-quote owner-discovery checklist (`capacity_constraints`, `approval_thresholds`, `prohibited_claims_or_verticals`, `active_rule_or_price_changes`, `delivery_turnaround_limits`). `lead` asks owner / owner's people via `ask_owner` before assuming defaults. | Mark assumed values `inferred` (never `confirmed`); re-query owner whenever a conflict or mid-run change arrives. |
| **Conflicting answers** | Whenever a new answer contradicts an active `confirmed` entry for the same `(subject_id, fact_key)`, deterministic code records a `conflict` record **without overwriting** either claim and opens a targeted disambiguation slot quoting both statements neutrally. | Max **2 disambiguation turns** per conflict; if unresolved, flag `conflict_unresolved` and escalate to owner. |
| **Follow-up questions** | When an answer is vague, partial, or hedged (e.g., `"maybe later"`, `"depends on budget"`), slot remains `partial` and triggers a narrower follow-up intent specifying the missing concrete attribute (e.g., numeric range, exact veto condition, target date). | Max **2 follow-ups per slot** and bounded total discovery questions per stakeholder so agents never interrogate or loop. |
| **Escalation & referrals** | When a stakeholder deflects to another person (e.g., `"ask Tarek about CI"`, `"Grace handles POs"`), record `referral_target`, hand off targeted open slots to that stakeholder (preserving `prospect` scope); escalate to Daniel on authority gaps, legal/compliance asks, or unresolved contradictions. | Respect opt-out (`RULE-01`) immediately — never route around an opted-out person via referral to push the same pitch. |

**Planned discovery-consistency evaluations (Steps 12 & 18, `k=3` repeated trials):**
- **Hidden-fact recall:** share of required hidden prospect facts discovered across varied persona phrasings (no dependence on exact prompt wording).
- **Hidden-owner-rule discovery rate:** share of owner rules absent from the brief discovered *before* any quote/promise violates them (target in local sim: 100%).
- **Conflict detection & disambiguation:** injected contradictory statements produce a `conflict` record + neutral disambiguation question (never silent overwrite).
- **Follow-up discipline & loop cap:** partial answers trigger focused follow-ups; vague loops terminate cleanly within max-turn caps.
- **Referral & escalation routing:** stakeholder referrals update target cleanly; unresolved contradictions escalate to Daniel.

---

## 6. Model, Turn & Spend Budgets (`DEC-03` — Token/Turn `[APPROVED]`; Paid Spend = `$0.00`)

Token and turn limits below are **approved initial engineering targets** (`2026-12-22`). **Actual paid API spending MUST stay at `$0.00`** (use free tiers or existing local subscriptions per `SEC-06`) unless Daniel explicitly authorizes paid spend. The USD figures in the rightmost column apply **only** as conditional hard caps if paid API usage is later authorized.

| Scope | Max Turns / Task | Max Output Tokens / Call | Daily Token Cap (Simulated Day) | Conditional Daily Spend Cap *(default: `$0.00`)* |
| --- | ---: | ---: | ---: | ---: |
| `lead` | 8 | 1,200 | 80,000 | `$0.50` *(only if paid API authorized)* |
| `research` | 6 | 1,000 | 120,000 | `$0.50` *(only if paid API authorized)* |
| `outreach` | 4 | 800 | 100,000 | `$0.50` *(only if paid API authorized)* |
| `conversation` | 6 | 1,000 | 160,000 | `$0.75` *(only if paid API authorized)* |
| `pilot` | 5 | 800 | 40,000 | `$0.25` *(only if paid API authorized)* |
| **System total (per simulated day)** | — | — | **500,000** | **`$0.00` active** *(conditional `$2.50`)* |
| **4-week local simulation total (28 sim days)** | — | — | **14,000,000** | **`$0.00` active** *(conditional `$20.00`)* |

When a model returns no billed price (e.g., subscription/free tier), `model_calls` records `cost_usd = null` with `pricing_source` (adapted from Week 2 `src/model/ledger.ts`) — **never inventing monetary costs**. When billed pricing is configured, `cost_bound_usd` reserves worst-case cost before the call and reconciles within **`$0.0001`** (`[APPROVED]`, `DEC-05`).
