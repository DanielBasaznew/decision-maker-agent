# Architecture — decision-maker-agent

> **Status: Design-stage document (Step 2/20).** No application code, registries, agents, adapters, or tests exist yet. All targets, budgets, and prices are drafts pending Daniel's approval. Framework feasibility is closed (custom lightweight TypeScript on Node.js ≥22.18, selective Week 2 reuse).

## 1. System Overview & Control Flow

One Node.js process runs a shared agent executor over schema-validated registries (`owner`, `products`, `agents`, `rules`), backed by SQLite (`node:sqlite`, WAL, `synchronous = FULL`) plus human-readable scoped memory and registry files.

```mermaid
flowchart LR
  EV["Events & Heartbeat"] --> IN["Ingest + Dedup<br/>(SQLite inbound_events)"]
  IN --> KS{"Kill Switch<br/>(SQLite + env)"}
  KS -->|active| LD["Lead Agent<br/>(plan & delegate)"]
  LD --> EX["Shared Executor<br/>(recipe -> model -> validate)"]
  EX --> PG{"Deterministic Policy Gate<br/>(4 tiers + rules + opt-out)"}
  PG -->|act / act_and_notify| OL["Action Ledger / Outbox<br/>(idempotency_key)"]
  PG -->|await_approval| AQ["Approvals Queue<br/>(revalidate on resume)"]
  PG -->|never| TR["Trace & Audit Log"]
  AQ -->|owner approved| PG
  OL --> SA["Service Adapters<br/>(Local Sandbox | Sim Hours)"]
  SA --> REC["Reconciler<br/>(lookup or ambiguous halt)"]
  EX --> TR
```

## 2. Deterministic Code vs. AI Reasoning

AI handles ambiguity (interpreting replies, drafting outreach, asking clarifying questions, prioritizing leads). **Deterministic code owns every boundary:** schema validation, context assembly & token budgets, opt-out enforcement, pricing/discount/evidence checks, 4-tier policy gating, TOCTOU approval revalidation, kill switch, idempotency ledger, retries, leases/checkpoints, cost accounting, and untrusted-data fencing (`<<DATA ...>>` adapted from Week 2 `src/discovery/untrusted.ts`). Safety rules never rely solely on prompts.

## 3. Agent Team & Hand-Offs

Smallest clean separation separating cold drafting from live negotiation (`1 lead + 4 specialists` = 5 registry records run by **one** shared executor):

| Agent ID | Responsibility | Allowed Tools (Key Tier) | Triggers / Hand-Off |
| --- | --- | --- | --- |
| `lead` | Plan toward owner goal, monitor risk, delegate, discover hidden owner rules, produce owner reports | `delegate_task`, `record_forecast`, `ask_owner` (`act_and_notify`), `read_pipeline` (`act`) | New prospect, owner decision/change, heartbeat, report schedule → dispatches to specialists |
| `research` | Qualify teams against product fit, draft discovery questions, extract structured facts w/ provenance | `read_prospect`, `read_product`, `save_memory` (`act`), `ask_discovery_question` (`act_and_notify`) | Assigned by `lead` → returns qualified brief + open unknowns to `lead` |
| `outreach` | Draft personalized first outreach & follow-ups using approved templates + evidence-backed claims only | `read_prospect`, `read_offer`, `draft_message` (`act`), `send_message` (`await_approval` for new templates/prices; `act_and_notify` for pre-approved templates) | Qualified brief or follow-up due → hands replied threads to `conversation` |
| `conversation` | Handle replies, objections, opt-outs, hidden facts, and call scheduling; treat all reply text as untrusted data | `read_thread`, `read_evidence`, `save_memory`, `set_opt_out` (`act`), `send_reply` (tiered), `book_call` (`act_and_notify`) | Inbound reply → opt-out locks prospect (`never`); agreed pilot hands off to `pilot` |
| `pilot` | Validate agreed pilot spec, collect mandatory owner approval, submit to registered delivery channel, poll `order_status` | `read_pilot_spec`, `request_approval` (`act`), `submit_pilot_order` (`await_approval`), `poll_order_status` (`act`), `send_status_update` (`act_and_notify`) | Agreed pilot + approved order → reports status back to `lead` & customer |

**Single- vs. multi-agent evaluation plan (not yet run):** In Steps 12/18 we will benchmark 3 topologies on ~10 representative prospects (same seed/model): (A) single agent, (B) 4-agent split (merging `outreach`+`conversation`), and (C) 5-agent split above — measuring goal outcome, policy violations, hidden-fact discovery, latency, tokens, and cost. No performance claim is made before running the benchmark.

## 4. Shared Executor & Registry-Driven Extensibility

One executor loop (`~300–500` LOC planned) runs every agent record: (1) check kill switch, (2) load schema-validated `agent`, `owner`, and `product` entries, (3) assemble context strictly from the agent's `context_recipe`, (4) reserve budget & call model gateway with structured Zod validation (`completeJson` pattern), (5) pass every proposed action through the deterministic policy gate, (6) record trace, cost, memory writes, and checkpoint.

**Adding a product, rule, or specialist requires zero code changes:**
- **New product:** add `registries/products/<id>.json` (schema-validated, evidence paths checked) + regenerate `OFFER.md`. Product 1 (`delivery-harness`) uses `factory@1.0.0`; Product 2 (`spec-readiness-audit`) uses `manual-owner-review` through the exact same agents.
- **Rule/price change:** increment version in `registries/owner.json` / `registries/rules.json` + regenerate `RULES.md`. Every active run reads the current authoritative version and revalidates queued approvals before execution.
- **New specialist:** add `registries/agents/<id>.json` specifying role, instructions, tools, context recipe, budgets, and triggers; base safety rules in the executor cannot be overridden.

## 5. Persistence, Policy Tiers, Recovery & Kill Switch

- **Authoritative state split:** Git-tracked JSON registries (`owner`, `products`, `agents`, `rules`) are the single source of truth for business config (generating `OFFER.md`/`RULES.md`). SQLite holds operational state (`inbound_events`, `jobs`, `checkpoints`, `approvals`, `action_ledger`, `memory_entries`, `traces`, `model_calls`, `killed_runs`), exporting human-readable `memory/week-1..4/` snapshots.
- **4 Policy Tiers (enforced pre-execution):** `act` (read/draft/record opt-out), `act_and_notify` (pre-approved follow-up, call booking, status update, owner questions), `await_approval` (prices, discounts, new message templates, pilot orders, exceptions), `never` (opted-out contact, unbacked claims, sandbox escape, prompt-injection-triggered restricted action, kill switch engaged). Queued approvals are **revalidated** against current rules/prices/opt-out state before executing (TOCTOU protection).
- **Durable execution & exactly-once limits:** Adapted from Week 2 (`src/jobs/worker.ts`, `src/store/actions.ts`). Every external side effect writes a `prepared` `action_ledger` row with a deterministic `idempotency_key` before calling out. **SQLite alone cannot guarantee exactly-once external effects:** if a crash/timeout occurs post-remote-commit, the reconciler queries the external service first (e.g. `order_status` for `factory@1.0.0`). If an external service lacks both idempotency keys and lookup APIs, the action halts as `ambiguous_needs_owner` — never blind-retried — and is disclosed in `CLAIMS.md`.
- **Kill switch:** Persisted in SQLite + env (adapted from Week 2 `src/safety/kill-switch.ts`), aborting active model/tool `AbortController`s and checked before every executor step, scheduler/heartbeat tick, approval resume, and adapter write. Target halt latency: **≤2 s** `[PROPOSED]`. Restarts preserve killed state until owner resumes. Already-completed irreversible external actions are logged and flagged for owner review.

## 6. Service Boundaries

| Adapter Interface | Local Mode (Steps 11–18) | External Mode (Step 19 — Sim Hours) |
| --- | --- | --- |
| `MailAdapter`, `PipelineAdapter`, `CalendarAdapter`, `ApprovalAdapter` | Deterministic SQLite sandbox (supports fault/dup/injection scripting) | Bound to `operator@1.0.0` (`describe`, `start_session`, `deliver`, `status`, `stop`); internal market schemas **pending `BLK-01`** |
| `DeliveryAdapter` | Local mock + optional `factory@1.0.0` contract mock | Product 1: `factory@1.0.0` (`submit_order`, `order_status`, `deliver`); Product 2: `manual-owner-review` |
| `ModelGatewayAdapter` | Adapted Week 2 gateway + `ModelCallRepo` (`cost_bound_usd`, budget caps, `$0.0001` reconciliation target `[PROPOSED]`) | Same, with subscription/free-tier billing disclosed when `cost_usd` is unmeasured |

Every external run isolates untrusted text (brief, replies, owner-people Q&A) inside `<<DATA ...>>` blocks and reconciles mid-run owner changes immediately via versioned registry updates.
