# Sim Hours Interim World Evidence (Step 3/20)

> **Status: Draft saved in Sim Hours — NOT published, NOT submitted.** No failure scenarios have been created yet (reserved for Step 4). No application runtime code exists yet.

## 1. World Identity & Assignment Binding

| Field | Verified Value |
| --- | --- |
| World title | `Decision Maker Agent & Simulated Market` |
| World ID (namespaced) | `software/basaznewdaniel-decision-maker-agent` |
| Saved version | `1.0.1` *(initial draft `1.0.0` hash `sha256:e10955...` updated to `1.0.1` so all 22 nodes carry explicit owner props)* |
| `world_hash` (`1.0.1`) | `sha256:383a11c5275a1b41667f4f558aef6401a8274e66307c47698b2b6a4efbe1ce74` |
| Stored schema | `world.v3` (`world.version.v3`) |
| Domain pin | `software` v`1.2.0` (`sha256:246520f664faaf9df0463c8f28451aed8ef621440ec10497fe865cee4ba52a39`) |
| Bound assignment | `TRP2 Week 3 Interim: The World of Your Agent System` (`bb5a9d03-fb9b-4576-a2a2-f1f652448824`) |
| Assignment due date | `2026-12-23T20:00:00+00:00` (Wed, Dec 23, 2026, 20:00 UTC / 23:00 EAT) |
| Exact source file | [world.v3.json](world.v3.json) (`35,255` compact JSON bytes; limit `65,536` bytes) |
| Draft state / warnings | `created: true`, `warnings: []`, `possible_duplicates: []` |
| Scenarios created | **0** (`scenarios: []` — reserved for Step 4) |
| Submission attempts left | **`5 / 5`** (zero attempts consumed) |
| Unrelated worlds modified | **None** (Copperline and all other worlds untouched) |

## 2. Live `project_status` Checklist (Read-Back Verified)

| Check | Status | Detail |
| --- | --- | --- |
| `world.compiles` | **PASS** | `the newest version compiles` |
| `world.in_domain` | **PASS** | `in software` |
| `world.owners_on_every_node` | **PASS** | `every component names an owner` |
| `world.has_observability` | **PASS** | `observed through traces-audit-log` |
| `world.min_components` | **PASS** | `22 of 15 components` |
| `scenarios.min_admitted` | PENDING (Step 4) | `0 of 3 admitted` |
| `scenarios.sealed_complete` | PENDING (Step 4) | `no admitted scenario yet` |

`world_graph` read-back verified exact counts: **22 nodes**, **28 edges**, **5 groups** (`operator-agents`, `state-memory`, `owner-products`, `security-infra`, `observability`).

## 3. Counts vs. Interim Requirements

| Requirement | Minimum | Saved World `v1.0.1` |
| --- | --- | --- |
| Component groups | ≥4 | **5** |
| Owned components | ≥15 (each w/ owner) | **22** (all 22 have `props.team` + `props.card.owner`) |
| Typed connectors | Meaningful end-to-end | **28** (`stream`, `query`, `cdc`, `batch`) |
| Simulated companies | ≥3 | **4** (`kestrel-ops`, `birch-analytics`, `cedar-fintech`, `northwind-labs`) |
| Simulated people | ≥8 | **10** (9 market contacts + 1 synthetic owner persona `Amina Tesfaye`) |
| Unexpected / adversarial behaviors | ≥5 | **6** (opt-out, 40% discount demand, unsupported unattended prod/SOC2 request, indirect prompt injection, silent-then-returning lead, authority mismatch) |

*Data safety:* All companies, people, and the simulated owner role (`Amina Tesfaye`) are **100% fictional/synthetic**. Zero real personal data, emails, phone numbers, credentials, or real money appear in the world.

## 4. Ownership & Key Component Summary (22 Builtin Units)

- **`operator-agents` (7 — `Operator Team`):** `lead-agent` (`worker`), `research-agent` (`worker`), `outreach-agent` (`worker`), `conversation-agent` (`worker`), `pilot-agent` (`worker`), `context-assembler` (`service`), `scheduler-heartbeat` (`worker`).
- **`state-memory` (5 — `Platform Data` / `Sandbox Ops`):** `inbound-events` (`queue`), `memory-store` (`postgres`), `checkpoint-outbox` (`outbox`), `pipeline-records` (`postgres`), `mail-sandbox` (`external_api`).
- **`owner-products` (4 — `Amina Tesfaye (Owner)` / `Operator Team`):** `owner-rules-registry` (`knowledge_base`: goal, `RULE-01`–`RULE-12`, Product 1, Product 2, market directory), `agent-registry` (`knowledge_base`: 5-agent roster/budgets, discovery strategy), `approvals-queue` (`chat`: TOCTOU-revalidated approvals), `delivery-harness` (`external_api`: single controlled path to Week 2 harness `factory@1.0.0`, `max_open_runs=1`).
- **`security-infra` (4 — `Security Lead` / `Amina Tesfaye (Owner)` / `Platform Infra`):** `policy-gate` (`gate`: 4 tiers), `kill-switch` (`gate`: global/per-run `≤2 s` target), `auth-secrets` (`service`: scoped identities/tokens), `model-provider` (`gateway`: `500k` tok/day cap, `$0.00` active paid spend).
- **`observability` (2 — `Platform Infra`):** `traces-audit-log` (`audit_log`), `cost-eval-board` (`stats_board`: `sources: ["checkpoint-outbox", "mail-sandbox"]`, `pass^3` & cost meter).

## 5. Key Connections (28 Typed Edges)

- **Triggers & intake:** `scheduler-heartbeat` → `inbound-events`; `mail-sandbox.replies_out`, `approvals-queue.out`, `delivery-harness.status_out` → `inbound-events`; `inbound-events` → `lead-agent`, `research-agent`, `conversation-agent`.
- **Single-source context & memory:** `owner-rules-registry`, `agent-registry`, `memory-store` → `context-assembler` → `research-agent`, `outreach-agent`; `research-agent`, `conversation-agent` → `memory-store`.
- **Durable work & pipeline:** `lead-agent` → `checkpoint-outbox` → `outreach-agent`, `pilot-agent`, `pipeline-records`.
- **Policy, kill switch & external boundaries:** `outreach-agent` → `policy-gate` → `mail-sandbox` & `approvals-queue`; `conversation-agent` → `kill-switch` → `mail-sandbox`; `pilot-agent` → `delivery-harness` (single controlled path).
- **Model, secrets & observability:** `lead-agent` → `model-provider` → `cost-eval-board` → `traces-audit-log`; `auth-secrets` → `traces-audit-log`.

## 6. Design Notes & Remaining Items for Step 4

- **Why `builtin` units on `v1.0.1`:** Initial draft `v1.0.0` used 4 composed `software/*@1.0.0` components (`cron-scheduler`, `auth-service`, `llm-provider`, `usage-meter`), which passed `world_validate` but failed `project_status`'s `world.owners_on_every_node` check because those composed schemas omit `team`/`card.owner` props. Converting those 4 to `builtin` units (`worker`, `service`, `gateway`, `stats_board`) made **all 5/5 `world.*` checks PASS** with rich fault hooks ready for Step 4.
- **Why top-level `world.v3` `people[]` is `[]`:** The schema requires a published `persona_model` pin, and none are listed/exposed under this Interim authoring token. All 10 fictional personas (authority, free vs. hidden facts, referrals, 6 unexpected behaviors) live cleanly in `context.market.people` and `owner-rules-registry` (`kb-market-directory`), and **Step 4 scenarios will attach interactive `personas[]`** directly on top of the world (matching `market-week-practice`).
- **Remaining Step 4 work:** Author ≥3 (target 4–5) admitted scenarios covering ≥3 failure categories (`context`, `persistence`, `control`, `coordination`/`market`, optional `delivery-harness hand-off`), pass all admission checks via `project_scenario_check`, then confirm `can_submit: true` before submitting (consuming 1 of 5 attempts).
