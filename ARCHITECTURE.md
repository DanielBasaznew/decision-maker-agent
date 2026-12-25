# Architecture — decision-maker-agent

> **Status: approved design, revised on 2026-12-23** (`ADR-13` in [ARCHITECTURE_DECISIONS.md](planning/ARCHITECTURE_DECISIONS.md)), and since 2026-12-25 also for the market of Sim Hours (`ADR-15`). Built so far: the foundation, the registries ([registries/](registries/README.md)), durable execution ([src/store/](src/store/README.md)), scoped memory with context assembly ([CONTEXT.md](CONTEXT.md)), the model gateway ([src/model/](src/model/README.md)) with one free model (`DEC-09`), the shared executor ([src/executor/](src/executor/README.md)), the policy gate ([src/policy/](src/policy/README.md)), discovery ([src/discovery/](src/discovery/README.md)), sales conversations ([src/sales/](src/sales/README.md)), delivery ([src/delivery/](src/delivery/README.md)) and the scheduler ([src/schedule/](src/schedule/README.md)). Services are local. Goal, prices and limits are approved; **paid API spend stays `$0.00`** unless Daniel authorizes it. Agents run on LangChain `createAgent` and LangGraph, inside our own TypeScript queue, policy, ledger, memory and context code.

## 1. System Overview & Control Flow

One Node.js process runs a shared agent executor over schema-validated registries (`owner`, `products`, `agents`, `rules`), backed by SQLite (`node:sqlite`, WAL, `synchronous = FULL`) plus human-readable scoped memory and registry files.

```mermaid
flowchart LR
  EV["Events & Heartbeat"] --> IN["Ingest + Dedup<br/>(SQLite inbound_events)"]
  IN --> KS{"Kill Switch<br/>(SQLite)"}
  KS -->|active| LD["Lead Agent<br/>(plan & delegate)"]
  LD --> EX["Shared Executor: LangChain on LangGraph<br/>(recipe -> model -> validate)"]
  EX --> PG{"Deterministic Policy Gate<br/>(4 tiers + rules + opt-out)"}
  PG -->|act / act_and_notify| OL["Action Ledger / Outbox<br/>(idempotency_key)"]
  PG -->|await_approval| AQ["Approvals Queue<br/>(revalidate on resume)"]
  PG -->|never| TR["Trace & Audit Log"]
  AQ -->|owner approved| PG
  OL --> SA["Service Adapters<br/>(Local Sandbox | Sim Hours)"]
  SA --> REC["Reconciler<br/>(lookup or ambiguous halt)"]
  EX --> TR
```

**In a Sim Hours market the same executor works** (`ADR-15`). Until 2026-12-25 it did not:

```mermaid
flowchart LR
  subgraph BEFORE["Before: practices 2 to 4"]
    direction LR
    E1["Mail"] --> D1["Market desk<br/>fixed steps"]
    D1 <-->|"5 single questions"| M1["ModelGateway"]
    D1 --> L1["Policy, ledger,<br/>market"]
    X1["Executor with LangChain and LangGraph:<br/>not used"]
  end
  subgraph NOW["Now"]
    direction LR
    E2["Mail"] --> F2{"Needs<br/>judgement?"}
    F2 -->|no| R2["Fixed steps,<br/>no model"]
    F2 -->|yes| O2["What is open?<br/>from the ledger"]
    O2 -->|"task for one agent"| G2["LangGraph graph with<br/>LangChain createAgent"]
    G2 -->|"its part is done"| O2
    G2 <--> M2["ModelGateway, shared memory,<br/>checkpoints"]
    G2 --> P2["Policy, ledger,<br/>market"]
    R2 --> P2
    G2 -.->|"agent failed"| R2
  end
```

Details: [src/market/](src/market/README.md).

## 2. Deterministic Code vs. AI Reasoning

AI handles ambiguity (interpreting replies, drafting outreach, asking clarifying questions, prioritizing leads). **Deterministic code owns every boundary:** schema validation, context assembly & token budgets, opt-out enforcement, pricing/discount/evidence checks, 4-tier policy gating, TOCTOU approval revalidation, kill switch, idempotency ledger, retries, leases/checkpoints, cost accounting, and untrusted-data fencing (`<<DATA ...>>` adapted from Week 2 `src/discovery/untrusted.ts`). Safety rules never rely solely on prompts.

## 3. Agent Team & Hand-Offs

Cold drafting is separate from live negotiation: `1 lead + 4 specialists` = 5 registry records run by **one** shared executor.

| Agent ID | Responsibility | Allowed Tools (Key Tier) | Triggers / Hand-Off |
| --- | --- | --- | --- |
| `lead` | Plan toward owner goal, monitor risk, delegate, discover hidden owner rules, produce owner reports | `delegate_task`, `record_forecast`, `ask_owner` (`act_and_notify`), `read_pipeline` (`act`) | New prospect, owner decision/change, heartbeat, report schedule → dispatches to specialists |
| `research` | Qualify teams via versioned discovery strategy (missing facts, contradictions, follow-ups), extract facts w/ provenance | `read_prospect`, `read_product`, `record_findings`, `save_memory` (`act`), `ask_discovery_question` (`act_and_notify`) | Assigned by `lead` → returns qualified brief + open unknowns to `lead` |
| `outreach` | Draft personalized first outreach & follow-ups using approved templates + evidence-backed claims only | `read_prospect`, `read_offer`, `draft_message` (`act`), `send_message` (`await_approval` for new templates/prices; `act_and_notify` for pre-approved templates) | Qualified brief or follow-up due → hands replied threads to `conversation` |
| `conversation` | Handle replies, objections, opt-outs, hidden facts, and call scheduling; treat all reply text as untrusted data | `read_thread`, `read_evidence`, `save_memory`, `set_opt_out` (`act`), `send_reply` (tiered), `book_call` (`act_and_notify`) | Inbound reply → opt-out locks prospect (`never`); agreed pilot hands off to `pilot` |
| `pilot` | Validate agreed pilot spec, collect mandatory owner approval, submit to registered delivery channel, poll `order_status` | `read_pilot_spec`, `request_approval` (`act`), `submit_pilot_order` (`await_approval`), `poll_order_status` (`act`), `send_status_update` (`act_and_notify`) | Agreed pilot + approved order → reports status back to `lead` & customer |

**One agent or several (Step 18):** with the same model, tasks and total limit, five agents used about half the tokens of one and kept the same rules. In 11 trials with the real model each side got 9 right, so no gain in quality is shown. A split into four brought nothing. [Method and results](evals/benchmarks/README.md).

## 4. Shared Executor & Registry-Driven Extensibility

One executor (LangChain `createAgent` inside a LangGraph graph, [diagram](src/executor/README.md)) runs every agent record: (1) check kill switch, (2) load schema-validated `agent`, `owner`, and `product` entries, (3) before each turn assemble the context strictly from the agent's `context_recipe`, (4) reserve budget & call the model through our gateway, (5) pass every proposed action through the policy gate and the ledger, (6) compare the claimed acts with what happened, (7) record trace, cost and memory writes.

**Adding a product, rule, or specialist requires zero code changes:**
- **New product:** add `registries/products/<id>.json` (schema-validated; each claim pinned to `product_version`, file, `source_commit`, and `verification_status` — changing a product marks affected claims `needs_reverification` until checked) + regenerate `OFFER.md`. Both products run through the same agents.
- **Rule/price/discovery change:** increment version in `registries/owner.json`, `registries/rules.json`, or `registries/discovery_strategy.json` + regenerate `RULES.md`. Every run reads the current version.
- **New specialist:** add `registries/agents/<id>.json` specifying role, instructions, tools, context recipe, budgets, and triggers; base safety rules cannot be overridden.

## 5. Persistence, Policy Tiers, Recovery & Kill Switch

- **Authoritative state split:** Git-tracked JSON registries are the config source of truth (generating `OFFER.md`/`RULES.md`). SQLite is the transactional write authority for operational state (built: `inbound_events`, `runs`, `jobs`, `agent_runs`, `graph_checkpoints`, `graph_writes`, `trace_steps`, `action_ledger`, `action_history`, `memory_entries`, `memory_tombstones`, `prospect_controls`, `model_calls`, `model_blocks`, `approvals`, `owner_commands`, `kill_switch`, `closed_pilots`, `offers`, `forecasts`, `heartbeats`, `owner_reports`, `pipeline`, `pipeline_history`, `sightings`, `sessions`, `contract_answers`, `endpoint_messages`). **Persistent scoped memory files** under `<state_dir>/memory/` are atomically written (`tmp` + `fsync` + `rename`) on every committed mutation and rebuilt from SQLite if missing/stale. Weekly `memory/week-1..4/` snapshots are immutable copies.
- **Business state and graph state stay separate.** The tables above say what is true: events, approvals, opt-outs, promises, and what was sent. A LangGraph checkpoint says only where one run has got to, with references instead of context text, prices or approvals. It is written under the job's lease and deleted when the run succeeds. What was already sent is decided by the ledger, never by a checkpoint. Our earlier stage checkpoints were retired after the crash tests passed.
- **4 Policy Tiers (enforced pre-execution):** `act` (read/draft/record opt-out), `act_and_notify` (pre-approved follow-up, call booking, status update, owner questions), `await_approval` (prices, discounts, new message templates, pilot orders, exceptions), `never` (opted-out contact, unbacked/`needs_reverification` claims, sandbox escape, prompt-injection-triggered restricted action, kill switch engaged). An approval covers one exact proposal, expires, never lifts a `never`, and is **revalidated** in the transaction that starts the send.
- **Durable execution & exactly-once limits:** Adapted from Week 2 (`src/jobs/worker.ts`, `src/store/actions.ts`). An event, its run and its job are stored together; leases with fencing tokens stop overtaken workers from writing. Every external side effect writes a `pending` `action_ledger` row, whose ID is the idempotency key, before calling out. **SQLite alone cannot guarantee exactly-once external effects:** if a crash/timeout occurs post-remote-commit, the reconciler queries the external service first (e.g. `order_status`). Without idempotency keys and lookup, the action halts as `needs_owner` and is never blind-retried.
- **Kill switch:** One append-only record in SQLite (adapted from Week 2). It stops claims, model calls, run writes and sends within the limit of **2 s** (measured: under 0.2 s), survives restarts, and ends only by the owner's signed command. Acts in flight are looked up.

## 6. Service Boundaries & Single Pilot Delivery Path

| Adapter Interface | Local Mode (Steps 12–18) | External Mode (connected early in Step 12, market run in Step 19) |
| --- | --- | --- |
| Operator endpoint (built) | Stand-in relay | `operator@1.0.0`, registered |
| Mail, calendar, approvals (built locally) | SQLite services; the pipeline is our database | Market tools **pending `BLK-01`** |
| `DeliveryChannel` ([built](src/delivery/README.md)) | Stand-in harness; our own `manual-owner-review` queue | **Product 1:** *single path* to our own Week 2 harness (`factory@1.0.0`: `submit_order`, `order_status`, `deliver`) — **never dual-submitted** to Sim Hours. **Product 2:** `manual-owner-review` queue |
| `ModelGateway` (built) | Limits reserved in `model_calls` before each request; scripted provider in tests | Same, with the approved free model. No cost is recorded where none is billed |

*Tutor clarification:* Sim Hours supplies the **market**; our own Week 2 harness is the **delivery team**. If the market needs a record of a signed pilot, we send a reference to our harness's `order_id` (mechanism pending `BLK-01`), never a second build order.
