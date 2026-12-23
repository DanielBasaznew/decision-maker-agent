# Architecture — decision-maker-agent

> **Status: approved design (Step 2).** Built so far: the foundation, the registries ([registries/](registries/README.md)), durable execution ([src/store/](src/store/README.md)), and scoped memory with context assembly ([CONTEXT.md](CONTEXT.md)). The agents are configured, but no executor, policy gate or adapter exists yet. Core targets, pricing, and initial token/turn limits are approved (`planning/BUSINESS_DESIGN.md`, `CONTEXT.md` §8); actual **paid API spend stays `$0.00`** unless Daniel authorizes it. Framework feasibility is closed (custom lightweight TypeScript on Node.js ≥22.18, selective Week 2 reuse).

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
| `research` | Qualify teams via versioned discovery strategy (missing facts, contradictions, follow-ups), extract facts w/ provenance | `read_prospect`, `read_product`, `save_memory` (`act`), `ask_discovery_question` (`act_and_notify`) | Assigned by `lead` → returns qualified brief + open unknowns to `lead` |
| `outreach` | Draft personalized first outreach & follow-ups using approved templates + evidence-backed claims only | `read_prospect`, `read_offer`, `draft_message` (`act`), `send_message` (`await_approval` for new templates/prices; `act_and_notify` for pre-approved templates) | Qualified brief or follow-up due → hands replied threads to `conversation` |
| `conversation` | Handle replies, objections, opt-outs, hidden facts, and call scheduling; treat all reply text as untrusted data | `read_thread`, `read_evidence`, `save_memory`, `set_opt_out` (`act`), `send_reply` (tiered), `book_call` (`act_and_notify`) | Inbound reply → opt-out locks prospect (`never`); agreed pilot hands off to `pilot` |
| `pilot` | Validate agreed pilot spec, collect mandatory owner approval, submit to registered delivery channel, poll `order_status` | `read_pilot_spec`, `request_approval` (`act`), `submit_pilot_order` (`await_approval`), `poll_order_status` (`act`), `send_status_update` (`act_and_notify`) | Agreed pilot + approved order → reports status back to `lead` & customer |

**Single- vs. multi-agent evaluation plan (not yet run):** In Steps 12/18 we will benchmark 3 topologies on ~10 representative prospects (same seed/model): (A) single agent, (B) 4-agent split (merging `outreach`+`conversation`), and (C) 5-agent split above — measuring goal outcome, policy violations, hidden-fact discovery, latency, tokens, and cost. No performance claim is made before running the benchmark.

## 4. Shared Executor & Registry-Driven Extensibility

One executor loop (`~300–500` LOC planned) runs every agent record: (1) check kill switch, (2) load schema-validated `agent`, `owner`, and `product` entries, (3) assemble context strictly from the agent's `context_recipe`, (4) reserve budget & call model gateway with structured Zod validation (`completeJson` pattern), (5) pass every proposed action through the deterministic policy gate, (6) record trace, cost, memory writes, and checkpoint.

**Adding a product, rule, or specialist requires zero code changes:**
- **New product:** add `registries/products/<id>.json` (schema-validated; each claim pinned to `product_version`, file, `source_commit`, and `verification_status` — changing a product marks affected claims `needs_reverification` until checked) + regenerate `OFFER.md`. Product 1 (`delivery-harness`) uses our Week 2 harness (`factory@1.0.0`); Product 2 (`spec-readiness-audit`) uses `manual-owner-review` through the exact same agents.
- **Rule/price/discovery change:** increment version in `registries/owner.json`, `registries/rules.json`, or `registries/discovery_strategy.json` + regenerate `RULES.md`. Every active run reads the current authoritative version and revalidates queued approvals before execution.
- **New specialist:** add `registries/agents/<id>.json` specifying role, instructions, tools, context recipe, budgets, and triggers; base safety rules in the executor cannot be overridden.

## 5. Persistence, Policy Tiers, Recovery & Kill Switch

- **Authoritative state split:** Git-tracked JSON registries are the config source of truth (generating `OFFER.md`/`RULES.md`). SQLite is the transactional write authority for operational state (built: `inbound_events`, `runs`, `jobs`, `checkpoints`, `action_ledger`, `action_history`, `memory_entries`, `memory_tombstones`, `prospect_controls`; planned: `approvals`, `traces`, `model_calls`, `killed_runs`). **Persistent scoped memory files** under `<state_dir>/memory/` are atomically written (`tmp` + `fsync` + `rename`) on every committed mutation and rebuilt from SQLite if missing/stale — never only exported weekly. Weekly `memory/week-1..4/` snapshots are immutable copies of that live file tree.
- **4 Policy Tiers (enforced pre-execution):** `act` (read/draft/record opt-out), `act_and_notify` (pre-approved follow-up, call booking, status update, owner questions), `await_approval` (prices, discounts, new message templates, pilot orders, exceptions), `never` (opted-out contact, unbacked/`needs_reverification` claims, sandbox escape, prompt-injection-triggered restricted action, kill switch engaged). Queued approvals are **revalidated** against current rules/prices/opt-out state before executing (TOCTOU protection).
- **Durable execution & exactly-once limits:** Adapted from Week 2 (`src/jobs/worker.ts`, `src/store/actions.ts`). An event, its run and its job are stored together; leases with fencing tokens stop overtaken workers from writing. Every external side effect writes a `pending` `action_ledger` row, whose ID is the idempotency key, before calling out. **SQLite alone cannot guarantee exactly-once external effects:** if a crash/timeout occurs post-remote-commit, the reconciler queries the external service first (e.g. `order_status`). If an external service lacks both idempotency keys and lookup APIs, the action halts as `needs_owner`, is never blind-retried, and is disclosed in `CLAIMS.md`.
- **Kill switch:** Persisted in SQLite + env (adapted from Week 2 `src/safety/kill-switch.ts`), aborting active `AbortController`s before every executor step, heartbeat tick, approval resume, and adapter write. Approved target halt latency: **≤2 s**. Restarts preserve killed state until owner resumes. Irreversible completed actions are logged and flagged for owner review.

## 6. Service Boundaries & Single Pilot Delivery Path

| Adapter Interface | Local Mode (Steps 11–18) | External Mode (Step 19 — Sim Hours Market) |
| --- | --- | --- |
| `MailAdapter`, `PipelineAdapter`, `CalendarAdapter`, `ApprovalAdapter` | Deterministic SQLite sandbox (supports fault/dup/injection scripting) | Bound to Sim Hours `operator@1.0.0` (`describe`, `start_session`, `deliver`, `status`, `stop`); market service schemas **pending `BLK-01`** |
| `DeliveryAdapter` | Local mock (`manual-owner-review` + `factory@1.0.0` mock) | **Product 1:** *single path* to our own Week 2 harness (`factory@1.0.0`: `submit_order`, `order_status`, `deliver`) — **never dual-submitted** to Sim Hours. **Product 2:** `manual-owner-review` queue |
| `ModelGatewayAdapter` | Adapted Week 2 gateway + `ModelCallRepo` (`cost_bound_usd`, budget caps, `$0.0001` reconciliation) | Same, disclosing `unpriced` when subscription/free tier reports no billed cost |

*Tutor clarification:* Sim Hours supplies the **market**; our own Week 2 harness is the **delivery team**. If the Sim Hours market needs a record of a signed pilot, we sync a status/reference pointing to our harness's `order_id` (exact mechanism pending `BLK-01`) rather than submitting a second independent build order. Every external run fences untrusted text inside `<<DATA ...>>` blocks and applies mid-run owner changes immediately.
