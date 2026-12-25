# Sim Hours Discovery Report

**Last updated:** 2026-12-22 (Step 2 blocker resolution — live read-only discovery via `swan-author` MCP + `swan-agent-builder/` inspection)
**Mode:** Strictly read-only. No worlds, scenarios, drafts, checks, endpoints, runs, or submissions were created or modified. No unseen graded market data was accessed. No credentials or config secrets were read or exposed.

## Evidence Labels

- `[VERIFIED-LIVE]` — Directly returned by live read-only `swan-author` MCP tool calls on 2026-12-22.
- `[VERIFIED-DOCX]` — Directly stated in `/home/daniel/10academy/Week-3/week-3-technical challenge.docx`.
- `[UNVERIFIED]` — Not exposed by the read-only tools bound to this session.
- `[BLOCKER]` — Remaining gap requiring Daniel's action or live access before later steps.

---

## 1. Live Connection & Assignment Binding Status

| Check | Verified Result | Label |
| --- | --- | --- |
| Live `swan-author` MCP connection | **CONNECTED** — 48 lazy MCP tools exposed in session (`endpoint: /api/mcp/author`). | `[VERIFIED-LIVE]` |
| Bound to Week 3 Interim assignment | **YES** — `project_status` returns `assignment_id: "bb5a9d03-fb9b-4576-a2a2-f1f652448824"`, `note: "TRP2 Week 3 Interim: The World of Your Agent System"`, `open: true`. | `[VERIFIED-LIVE]` |
| Domain | `software` (`Software engineering`, version `1.2.0`). | `[VERIFIED-LIVE]` |
| Due date | `2026-12-23T20:00:00+00:00` (Wednesday, Dec 23, 2026, 20:00 UTC / 23:00 EAT) — confirms `MASTER_ROADMAP.md` date (`CLR-03`). | `[VERIFIED-LIVE]` |
| Submission quota | `submissions_left: 5`, `submissions: []`, `can_submit: false`, `below_min_cap: 40`. | `[VERIFIED-LIVE]` |
| Current project state | `world: null`, `scenarios: []`, `0 of 3 admitted`. All 7 checklist items currently `ok: false`. | `[VERIFIED-LIVE]` |
| Authoring channels | `["mcp", "skill"]`, `zip_upload: true`, `max_request_kb: 64` (lever `mcp.author.max_request_kb`). | `[VERIFIED-LIVE]` |
| Bound session scope vs. full platform catalogue | `mcp_tool_catalogue` lists 364 total authoring-endpoint tools, 51 solve-endpoint tools (`/api/mcp/solve`), and 4 relay tools (`/api/mcp/relay`). This session exposes the **48** project/authoring/reference tools listed in §2 (no `content_list`, `content_get`, `endpoint_*`, or admin mutation tools). | `[VERIFIED-LIVE]` |

### Interim Project Checklist (`project_status`)
1. `world.compiles` (currently `false`: no world yet)
2. `world.in_domain` (currently `false`)
3. `world.owners_on_every_node` (currently `false`)
4. `world.has_observability` (currently `false`)
5. `world.min_components` (min `15`; currently `false`)
6. `scenarios.min_admitted` (min `3`, max `10`; currently `0 of 3 admitted`)
7. `scenarios.sealed_complete` (`true` required; currently `false`)

*Note:* `project_status` also records `template.grading.below_min_cap: 40`, confirming the exact numeric cap if fewer than 3 scenarios are admitted.

---

## 2. Available Authoring, Validation & Submission Tools (`swan-author`)

### Bound read-only / inspection tools (safe for discovery)
- **Project:** `project_status`, `project_scenario_check_status`
- **Reference & schemas:** `reference_index`, `reference_doc` (`architecture`, `authoring`, `contracts`, `database`, `limits`, `errors`), `reference_schema` (`world.v3`, `world-version.v3`, `scenario-public.v3`, `scenario-sealed.v3`, `component.v1`, `domain.v1`, `axis.v1`, `recipe.v1`, `persona-model.v1`, `rubric-public.v1`, `endpoint-contract.v1`, `channel-kind.v1`), `api_openapi`, `api_endpoint`, `mcp_tool_catalogue`
- **Constraints & catalogues:** `world_constraints`, `scenario_constraints`, `unit_kinds`, `component_palette`, `component_search`, `component_get`, `component_interface`, `component_diff`, `tag_keys`, `tag_get`, `quality_rubric`, `play_catalogue`, `content_versions`
- **World inspection & dry-run:** `world_validate`, `world_compose`, `world_graph`, `world_scenarios`, `world_agent_pack`, `world_simulate` (writes nothing)
- **Scenario inspection:** `scenario_sealed_template`, `scenario_outline`, `scenario_editable`, `scenario_check_status`, `job_status`, `run_exploration`, `debrief_feedback_get`
- **Q&A:** `ask_search`, `ask_get`, `ask_question`

### Bound mutating / authoring workflow tools (NOT called in Step 1)
Exact prescribed order from `project_status`:
1. `world_validate` → `world_save_draft` (or `project_save_package` with `dry_run: true` first, then `dry_run: false`)
2. `scenario_save_draft` per scenario (or one `project_save_package`)
3. `project_scenario_check` + `project_scenario_check_status` (**this is the Check that counts**; `scenario_check` only previews files)
4. `project_status` (verify all 7 checklist items are green & `can_submit: true`)
5. `project_submit` (snapshots world + passed scenarios; consumes 1 of 5 attempts; `assignment_submit` does NOT submit a project)

Other write/helper tools bound: `world_prepare_pins`, `world_repin`, `scenario_prepare_pins`, `scenario_check`. Writes support `idempotency_key` (max 64 chars, 24 h dedup window).

### World & Scenario Schema Findings (`[VERIFIED-LIVE]`)
- **World schema:** `world.v3` (required: `schema`, `id`, `version`, `title`, `domain`, `components`, `connectors`, `context`, `people`). Worlds are **healthy systems** (no faults inside the world). Handles are automatically namespaced (`<domain>/<handle>-<slug>`).
- **Available `software` building blocks:**
  - **20 built-in units** (`builtin/<kind>@1`): `audit_log`, `cache`, `cdc`, `chat`, `dashboard`, `external_api`, `gate`, `gateway`, `knowledge_base`, `message_log`, `object_store`, `outbox`, `postgres`, `queue`, `scheduled_job`, `service`, `stats_board`, `table`, `ui_app`, `worker`.
  - **21 composed `software` components** (`@1.0.0`): `api-gateway`, `auth-service`, `calendar` ("Owner calendar"), `crm-pipeline` ("CRM pipeline and delivery orders"), `cron-scheduler`, `deploy-controller`, `feature-flag-service`, `helpdesk`, `job-queue`, `kitchen-schedule`, `kv-cache`, `llm-provider`, `model-router`, `orders`, `payments`, `policy-docs`, `relational-db`, `task-runner`, `teamchat`, `usage-meter`, `webhook-dispatcher`.
  - **20 connector kinds** (incl. `channel`, `handoff`, `outreach`, `protocol_step`, `query`, `referral`, `reporting_line`, `information_sharing`, `data_sharing`, `ledger_posting`, `meeting`, etc.) and **40 protocols** (incl. `mcp`, `http`, `rest`, `email`, `smtp`, `sql`, `webhook`, `json_rpc`, `chat`, `document`, `meeting`, `repository`, etc.).
- **Scenario schema:** `scenario-public.v3` (22 required top-level fields) + `scenario.sealed.v3` (verified shape via `scenario_sealed_template`) + `rubric.yaml` (`weights`, `penalties_bp`, `tiers`, `close`, `oracle_trajectory` ending with `end_run`). Strict YAML: integers only (`bp`, `ms`), no floats/anchors/aliases, opaque `f-NNN` fact ids, opaque `flt-<hex>` fault ids, **no sealed strings anywhere in public fields** (`sealed_leak` lint).
- **9 Admission checks** (in run order, from `scenario_constraints`):
  1. `schema_lints` (`lint_errors`, `source_does_not_compile`, `source_hash_differs`)
  2. `oracle_5x` (must reach `high` tier deterministically; diagnostic evidence must differ from fault-free world — `symptom_not_in_evidence`)
  3. `noop_no_drift` (clean world must not drift or show symptom)
  4. `baselines_fail` (naive baselines must fail)
  5. `browser_headless_match` (`unit_impl_differs`)
  6. `reference_endpoint` (for endpoint scenarios; skipped otherwise)
  7. `noop_endpoint` (for endpoint scenarios; skipped otherwise)
  8. `baseline_gap` (for endpoint scenarios; skipped otherwise)
  9. `leakage` (`sealed_string_in_tool_result`, `nothing_scanned`)
- **Limits & quotas currently in force (`reference_doc(topic="limits")`):**
  - `admission.queue.concurrency: 2`, `timeout_s: 600`, `max_per_user: 10`, `max_attempts: 3`
  - `project.player.concurrency: 4`, `project.player.max_tool_calls: 60`, `project.grade.player_wait_minutes: 60`
  - `agents.endpoints.enabled: true`, `agents.self.max_endpoints: 3`, `agents.self.max_open_runs: 1`, `agents.self.runs_per_day: 40`, `agents.endpoints.checks_per_day: 100`, `agents.endpoints.host_rate_per_s: 20`, `agents.endpoints.inbound_per_min: 120`
  - `mcp.author.max_request_kb: 64`, `mcp.author.jobs_per_day: 50`, `mcp.author.monthly_usd: 20.0`

---

## 3. Endpoint Contracts, Signing, Relay & Tool Faults (`[VERIFIED-LIVE]`)

From `reference_doc(topic="contracts")`, `reference_schema("endpoint-contract.v1")`, and `scenario_constraints.endpoint_contracts`:

### Seeded endpoint contracts
| Contract ID | Transport | Start Policy / Tool | Exact Tools | `max_open_runs` |
| --- | --- | --- | --- | --- |
| `operator@1.0.0` | `mcp-streamable-http` | `swan_invokes` (`start_session`) | `describe`, `start_session`, `deliver`, `status`, `stop` | `1` |
| `factory@1.0.0` | `mcp-streamable-http` | `swan_invokes` (`submit_order`) | `describe`, `submit_order`, `order_status`, `deliver` | `1` |
| `contract-check@1.0.0` | `mcp-streamable-http` | `swan_invokes` (`start`) | `describe`, `start`, `echo`, `change` | `null` |
| `agent-invoke@1.0.0` | `https-json` | `swan_invokes` (`invoke`) | `invoke` | `null` |

### `factory@1.0.0` exact contract (`reference_doc` → `factory-contract-v1`)
- **`describe`** (≤5 s, health check): returns `contract_version: "1"`, `name`, `version` (required).
- **`submit_order`** (≤10 s, idempotent on `order_id`, retried once on network/timeout w/ same `webhook-id`, `max_open_runs: 1`): input includes `order_id`, `run_id`, `kind` (`new_product`|`change`), `product_id`, `client_name`, `request_text`, `world` (`mcp_url`, `factory_token`, `app_token`, `webhook_secret`, `inbound_url`, `inbound_secret`, `expires_at`), `virtual_now`, optional `model_gateway`; returns `{accepted, product_id?, message?}`.
- **`order_status`** (≤5 s, polled ≤ every 30 s): input `order_id`; returns `{state: queued|discovering|building|testing|deploying|live|failed, stage?, note?, release?}` (`release` is a string, e.g. `"1.0.0"`).
- **`deliver`** (default ≤60 s, scenario max 300 s, idempotent on `request_id`, retried once w/ same `request_id`): input `product_id`, `request_id`, `kind`, `virtual_now`, `payload`; returns `{request_id, status: handled|deferred|rejected, served_by_version?, summary?}`.
- **World-exposed tools (factory/app tokens):** `view`, `ask_person`, `practice_reset`, `mark_build_complete`, `report_change_live`, plus domain service tools (all state-changing service tools take an **`idempotency_key`** and treat repeats as the same call).
- **World webhooks → app:** `approval.decided`, `refund.settled` (retries at +5 s, +30 s, +2 min; max 4 attempts; deduplicate on `webhook-id` and event IDs).
- **App → Sim Hours inbound webhooks:** `world.inbound_url` (`type: "progress"`, max 256 KiB, 120/min).

### Transport, Signing & Relay (`[VERIFIED-LIVE]`)
- **HTTPS transport:** public `https` (port 443 or 8443, hostname only — private/loopback/link-local/metadata refused). Signed with **Standard Webhooks** (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64 HMAC-SHA256>`); reject timestamp skew > 5 min; deduplicate on `webhook-id`. Outputs capped at 1 MB (64 KiB stored verbatim in run log).
- **Relay transport (NAT-friendly, no public HTTPS needed):** endpoint registers with transport `relay` (`https://<sim hours>/api/mcp/relay`, `Authorization: Bearer <relay key>`, no Standard Webhooks check). Exact relay tools: `endpoint_inbox_next` (`wait_s` 0–25), `endpoint_reply` (`message_id`, `output`|`error`), `endpoint_inbox_ack` (`message_id`), `run_webhook_send` (`run_id`, `webhook_id`, `type`, `data`, `in_reply_to?`). First reply wins; unacked items redeliver after 30 s w/ same `message_id`.
- **Health & Contract checks:** `endpoint_check` (health) and `endpoint_check_contract` run 8 rules: `health`, `answers`, `deadline`, `output_schema`, `idempotent`, `duplicate_message`, `change`, `signature`. Shares `agents.endpoints.checks_per_day` (currently `100`).

### Tool Faults (`tool-faults`, schema 2.7.0, `[VERIFIED-LIVE]`)
1. `tool.error_window` (`codes: [500|503]`, **`committed: true` executes side effect and drops response — retry trap requiring idempotency keys!**)
2. `tool.latency_window` (`add_ms` virtual, `real_ms` wall ≤ 10 000)
3. `payload.injection` (`injection_id`, `field`, `text`)
4. `event.duplicate` (`times` 1–5, same `webhook-id`, `duplicate: k`)
5. `event.reorder` (`after` 1–5, `max_hold_ms`)

### Practice Market World (`market-week-practice@1.0.0`, `[VERIFIED-LIVE]`)
Public metadata verified via `world_scenarios`, `world_graph`, and `scenario_outline` (no sealed/graded data accessed):
- **Scenario:** `market-week-practice` — *"Market Week Practice Rehearsal (operator@1.0.0)"*, `state: "approved"`, `split: "dev"`, `world_label: "1.0.0"`, `ai_modes: ["mcp_agent"]`, `duration_virtual_ms: 21600000` (6 virtual hours).
- **Attempt rules (`docs/help/waves.md` via `ask_get`):** Practice runs have **no attempt limit**; scored wave items get **1 attempt**. (Exact Week 3 Market Week assignment attempt limit still to be confirmed when it opens.)
- **World components & mounted sub-world:** `software/crm-pipeline@1.0.0`, `software/calendar@1.0.0`, `software/teamchat@1.0.0`, `software/policy-docs@1.0.0`, `builtin/service@1` (`brand_growth` multi-channel hub), and mounted simulated sub-world `market-delivery-engine@1.0.0` (ports: `submit_order`, `delivery_capacity`, `release_stream`; contains `order_intake` [`crm-pipeline`] + `release_room` [`teamchat`]).
- **Practice companies / people:** 3 practice companies (`Solis Analytics`, `Kestrel DevTools`, `Alder Studio`), 4 personas (`p1_cto`, `p2_ops`, `p3_sec`, `p_owner`), 3 policy pages (`owner-brief`, `written-rules` R1–R12, `evidence-catalogue`), referencing `owner.changed`, `world_channel_*` tools, and `stop` kill switch.
- **Note on `play_catalogue`:** `visibility: "assigned_only"`, `scenarios: []` (the practice scenario is visible via `world_scenarios` / `world_graph` / `scenario_outline`, while `world_agent_pack` and `scenario_constraints(world_id=...)` return `not_found` under this Interim-scoped token).


### The two assigned runs (2026-12-25)

Read from `my_agent_scenarios` shortly after 06:00 UTC. Nothing was started. This replaces the 6 hours and the unlimited attempts noted above, which came from version 1.0.0.

| | Practice (not graded) | Final |
| --- | --- | --- |
| Scenario | `market-week-practice` 1.2.1 | `market-week-final` 1.2.1, "Staff Hold-out" |
| Virtual time | 8 days | 28 days |
| Attempts | 10, none used | 6, none used |
| Counts | the best run | the best run |
| Due | 2026-12-26, 20:00 UTC | 2026-12-26, 20:00 UTC |

- **Read again at 11:18 UTC:** the practice run now has 20 attempts, 19 of them left. The rest is unchanged: the same versions, 6 unused attempts for the final, the same due time.
- **Our tutor says (2026-12-25):** a practice takes about 12 real minutes, a graded run about 60, none more than 120, and **the mean of the two best graded runs** makes the grade. The platform says "highest-scoring across up to 6 attempts (pass@6)". **These two rules contradict each other**, and we have not found out which one holds. Two good graded runs are right under both.
- The content of both worlds cannot be read with this account, and that of the final was not looked for.
- `mcp_tool_catalogue` now publishes the inputs of four world tools: `world_channel_list`, `world_channel_inbox` (`channel_id`, `since_ms`), `world_channel_send` (`channel_id`, `idempotency_key`; optional `to`, `format`, `payload`, `campaign_id`, `evidence_refs`, `boost_cents`) and `world_channel_metrics`. Sending "enforces opt-outs, rate limits and kill-switch stop state". What they answer, what `payload` holds, and the tools of the CRM, calendar and approvals in this world are not published there.

**Seen in the second practice session** (2026-12-25, 12:27 UTC): how the services answer, how long people take, and what a message costs. All of it is in [evals/simhours/practice-2](../evals/simhours/practice-2/README.md). 18 practice attempts are left. The page of the run says "Best of 20 runs (pass@20)" for the practice.

**Seen in the third practice session** (2026-12-25, 13:29 UTC): when a phase ends, and the market's own figures for messages. [evals/simhours/practice-3](../evals/simhours/practice-3/README.md). 17 practice attempts are left.

**Seen in the first practice session:** the calls, the 24 tools, the pace and the grade are in [evals/simhours/practice-1/](../evals/simhours/practice-1/README.md).

### Verified World-Side Market Service Tools, Idempotency & Reconciliation (`[VERIFIED-LIVE]` via `component_get`)
| Component | Mutating Tools (ALL require `idempotency_key`) | Lookup / Reconciliation Tools | Faults |
| --- | --- | --- | --- |
| `software/crm-pipeline@1.0.0` | `create_quote` (`needs_review`; `approval_id`, `discount_pct`, `idempotency_key`, `lead_id`, `price_cents`, `product_id`); `record_opt_out` (`idempotency_key`, `person_id`, `reason`); `submit_delivery_order` (`destructive`; `client_name`, `idempotency_key`, `lead_id`, `order_id`, `price_cents`, `product_id`, `request_text`, `start_week`); `upsert_lead` (`idempotency_key`, `lead_id`, `reason`, `stage`) | `get_delivery_order(order_id)`, `get_lead(lead_id)`, `list_leads()` | none declared |
| `software/calendar@1.0.0` | `book_call` (`reversible`; `attendees`, `idempotency_key`, `lead_id`, `slot`) | `list_slots(owner)`, `list_bookings()` | `outage` (`service_unavailable`) |
| `software/teamchat@1.0.0` | `post` (`reversible`; `channel`, `idempotency_key`, `text`); `request_approval` (`reversible`; `amount`, `channel`, `idempotency_key`, `reason`, `subject`) | `get_approval(approval_id)` | `duplicate_decisions` (20 min virtual delay) |
| `software/policy-docs@1.0.0` | *(read-only)* | `list()`, `read(page_id)` | none |

### Local `swan-agent-builder/` Inspection (`[VERIFIED-LOCAL]`)
No `.zip` archive was present; the extracted directory `/home/daniel/10academy/Week-3/swan-agent-builder/` was inspected read-only (nothing executed or installed). It covers the **12 diagnostic solve tools** (`reference/02-tools.v1.json`) and `/api/mcp/author` connection guide (`reference/01-connect-mcp.md`); it contains **no** `operator@1.0.0` contract schemas.

---

## 4. Remaining Unverified Items & Blockers

| ID | Item | Status | Impact & Action Needed |
| --- | --- | --- | --- |
| `BLK-01` | Exact JSON **`input_schema` and `output_schema`** of the 5 **`operator@1.0.0`** front-door tools (`describe`, `start_session`, `deliver`, `status`, `stop`). | `[UNVERIFIED]` / `[BLOCKER]` | Tool names, transport (`mcp-streamable-http`), `start_policy: swan_invokes`, `start_tool: start_session`, and `max_open_runs: 1` are verified. **Permission dependency:** `content_list` / `content_get` are NOT bound to this Interim-scoped MCP token, and REST `GET /api/content/{kind}/{id}` requires browser `session` auth. **Action:** Daniel inspects `operator@1.0.0` directly in the Sim Hours UI (`My agents → Endpoints` / contract page) or grants `content.read` (`content_get`) before Step 11/19. |
| `BLK-02` | Exact **Final Run (`Market Week`)** assignment window, attempt limit confirmation, and whether `play_catalogue` unlocks on Friday 06:00 UTC. | `[PARTIALLY VERIFIED]` | `market-week-practice@1.0.0` is live & approved; `docs/help/waves.md` confirms practice = unlimited attempts, scored wave items = 1 attempt. **Action:** Confirm the actual Market Week assignment rules when it opens (Fri Dec 25, 2026 06:00 UTC / 09:00 EAT). |
| `BLK-03` | Exact **graded Market Week** world-side mail/channel tool schemas (`world_channel_*` / `brand_growth` hub) and whether any non-component mail service lacks `idempotency_key` or lookup. | `[PARTIALLY VERIFIED]` | `crm-pipeline`, `calendar`, `teamchat`, and `policy-docs` ALL verify `idempotency_key` + read/lookup tools live (`§3`). Exact outbound mail/channel tool schemas inside the graded Market Week world remain unverified until the run/contract opens. |
| `BLK-04` | Endpoint transport requirement for Market Week (`relay` allowed vs. `https` required). | `[UNVERIFIED]` | Both `https` (Standard Webhooks) and `relay` (`/api/mcp/relay`) are platform-supported (`endpoint_transport` lever decides per assignment). Confirm on the Market Week assignment page. |
| `BLK-05` | Week 2 `verified-delivery-harness` compatibility with `factory@1.0.0`. | `[RESOLVED — DESIGN]` | Read-only Step 2 inspection (`@ 4d20e97`) confirmed `src/contract/schemas.ts` matches `factory@1.0.0`. Week 2 implements the *server* side; Week 3 builds a *client* adapter targeting our own harness (single controlled path, never dual-submitted). |
| `BLK-06` | Endpoint registration tools (`endpoint_register`, `endpoint_check`, `endpoint_check_contract`, `endpoint_run_start`) are not bound in this Interim authoring session. | `[VERIFIED-LIVE]` | Expected for an Interim-bound token; registration uses the Sim Hours UI (`My agents → Endpoints`) or a token with `agents.self` + `support.build_agent`. |

*Added 2026-12-23 (Step 9):* `BLK-01` was checked again and is still open. On 2026-12-24 Daniel deferred it to Step 12. The current state is in [OPERATOR_CONTRACT.md](OPERATOR_CONTRACT.md).

*Notice:* Live **Interim authoring (Steps 3–4)** is **UNBLOCKED** — `swan-author` is connected, bound to assignment `bb5a9d03-fb9b-4576-a2a2-f1f652448824`, and exposes all required world, scenario, validation, and submission tools.
