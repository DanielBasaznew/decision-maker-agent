# Sim Hours Discovery Report (Step 1 — Read-Only)

**Discovery date:** 2026-12-22
**Mode:** Read-only inspection only. No worlds, scenarios, drafts, endpoints, agents, or runs were created or modified.

## Evidence Labels

- `[VERIFIED-DOCX]` — Directly stated in `/home/daniel/10academy/Week-3/week-3-technical challenge.docx`.
- `[VERIFIED-CACHE]` — Found in a local cached MCP tool schema directory (`/home/daniel/.gemini/antigravity/mcp/swan-author/`, **file timestamps: Dec 9, 2026 04:58**). This is a *static local schema snapshot*, **not** proof of a live MCP connection or current server version.
- `[UNVERIFIED]` — Not verifiable from available read-only sources in this session.
- `[ASSUMPTION]` — Inference requiring verification before implementation.
- `[BLOCKER]` — Missing access or documentation that blocks implementation/authoring until resolved.

---

## 1. Environment & Connection Check

| Source Checked | Finding | Label |
| --- | --- | --- |
| Active MCP tools bound to this session | **None.** No Sim Hours / `swan-author` MCP server is connected in this session's toolset. | `[BLOCKER]` |
| `/home/daniel/.gemini/antigravity/mcp/swan-author/` | Contains **61 files** (`instructions.md` + **60 tool JSON schemas**), dated `Dec 9, 2026 04:58`. | `[VERIFIED-CACHE]` |
| Workspace `/home/daniel/10academy/Week-3/` | Contains `week-3-technical challenge.docx`, `MASTER_ROADMAP.md`, and `framework-feasibility/`. No Sim Hours authoring skills, contract exports, or credentials present. | `[VERIFIED-DOCX]` / local ls |
| Authoring skills in built-in skills list | No Sim Hours authoring skill is installed in this environment. | `[VERIFIED-CACHE]` / env |
| Live Sim Hours web portal / contract page | Not reachable from this session (no live browser/MCP/network session bound to Sim Hours). | `[BLOCKER]` |

**Critical discrepancy in cached snapshot:** `instructions.md` inside `/home/daniel/.gemini/antigravity/mcp/swan-author/` names tools (`content_list`, `world_list`, `content_get`, `content_validate`, `content_create_draft`, `content_new_version`, `content_submit`, `content_status`, `content_publish_trusted`, `admission_run`, `quality_review_request`, `research_request`, `job_cancel`) that **do not have JSON schema files** in that same directory, while the directory instead holds `world_*`, `scenario_*`, `component_*`, `agent_*`, `attempt_*`, `run_*`, `ask_*`, `tag_*`, `unit_kinds`, `quality_rubric`, `play_catalogue`, `my_agents`, `my_agent_runs`, `job_status`, `content_versions`, and `debrief_feedback_get`. Treat the cached directory strictly as a **stale/partial reference**, not the authoritative live tool list.

---

## 2. World and Scenario Authoring Capabilities

### From the assignment (`[VERIFIED-DOCX]`)
- Interim requires authoring **one world** in the **Software engineering** domain and **3 to 10 admitted scenarios** of its failures.
- Authoring path specified: *"Build them over an MCP connection bound to the assignment or with the authoring skills, and check each scenario until it is admitted."*
- Scenario files consist of a public half and a sealed half (exact YAML structure not defined in the DOCX).

### From cached `swan-author` tool schemas (`[VERIFIED-CACHE]` — verify live before Step 3)
The cached snapshot lists the following relevant authoring tool names and parameters:
- `world_validate` (required: `world`; optional: `draft`, `require_published`) — validates world v2 `{id, version, domain, title, components: [{id, use, props, title, layout}], connectors: [{id, from: a.port, to: b.port, kind}], context}`, returning stable hash, pinned nodes, and typed issues (`unit_kind_unknown`, `ref_unknown`, `version_not_published`, `connector_unknown`, `port_direction`, `port_schema_mismatch`, `prop_unknown`, `kind_param_invalid`, etc.). Writes nothing.
- `world_compose` (required: `world`; optional: `draft`) — compiles a world v2 from registry components. Writes nothing.
- `world_save_draft` (required: `world`, `change_note`; optional: `idempotency_key`) — validates and stores a world draft (v1 if units-only, v2 if composed components).
- `world_simulate` (required: `world`; optional: `draft`, `faults`, `minutes` [1..4320], `seed`) — headless episode simulation of SwanScript components with planted faults. Writes nothing.
- `world_graph` (required: `id`, `hash`), `world_scenarios` (required: `id`), `world_repin` (required: `id`, `to_hash`, `scenario_ids`, `change_note`; optional: `idempotency_key`), `world_agent_pack` (required: `id`; optional: `hash`, `scenarios`).
- `unit_kinds` (optional: `detail`, `domain`, `kind`, `q`) — built-in units (`builtin/<kind>@1`), connector kinds, and protocols.
- `component_palette`, `component_search`, `component_get`, `component_interface`, `component_diff`.
- `scenario_sealed_template` (no args) — public template shape for sealed and rubric files.
- `scenario_check` (required: `files` — `{name, content_base64}` up to 20 items: `world.yaml`, `scenario.yaml`, `sealed.yaml`, `rubric.yaml`) — compiles files and queues **six admission checks**, returning `{status: queued, job_id, position}` when compilation passes.
- `scenario_check_status` (required: `job_id`) — polls admission check status (`queued`, `running`, `passed`, `failed`, `error`), failed check codes, and full report.
- `scenario_save_draft` (required: `files`; optional: `change_note`, `idempotency_key`) — saves uploaded YAML files as drafts (atomic: everything or nothing).
- `scenario_outline` (required: `id`, `hash`), `scenario_editable` (required: `id`; optional: `base`).
- `quality_rubric` (required: `id`) — returns quality rubric dimensions, weights, and levels for a world.
- Cached `instructions.md` also notes MCP resources (`swan://catalog`, `swan://schemas/{name}`, `swan://guides/authoring`, `swan://guides/swanscript`, `swan://domains/{id}/vocab`, `swan://worlds/{id}@{ver}/WORLD.md`) and prompts (`create-world`, `create-scenario`, `create-component`, `upgrade-component`, `research-then-author`, `review-my-draft`).
- **Privacy note in cache:** Sealed halves are write-only hashes in responses (`"it goes in, only its hash comes back"` / `"never its text"`).

**Unverified:** Exact YAML schemas for `world.yaml`, `scenario.yaml`, `sealed.yaml`, and `rubric.yaml` in the live assignment; available component palette and built-in units in the `Software engineering` domain; whether the cached `swan-author` server is the same server bound to Week 3's Interim assignment. `[UNVERIFIED]`

---

## 3. Validation and Admission Mechanisms

| Mechanism | Finding | Label |
| --- | --- | --- |
| Scenario admission checks | Cached `scenario_check` states files that compile are queued for **"six admission checks"** and polled via `scenario_check_status`. | `[VERIFIED-CACHE]` |
| Exact names/criteria of the 6 admission checks | **Not disclosed** in DOCX or cached JSON descriptions. | `[UNVERIFIED]` |
| Non-admitted scenario rule | Scenarios not admitted count for nothing; fewer than **3 admitted scenarios** caps the Sim Hours portion of the Interim grade. | `[VERIFIED-DOCX]` |
| Post-submission player agent | Sim Hours player agent plays each admitted scenario after submission; graded on Realism (40%), Sealed half (30%), Interview (30%). | `[VERIFIED-DOCX]` |
| Trusted publish caveat | Cached `instructions.md` notes agent-published scenarios without human review are practice-only; assignment-bound submission review flow may differ. | `[VERIFIED-CACHE]` / `[UNVERIFIED]` |

---

## 4. Submission Limits and Procedures

- **Interim submission limit:** **5 submissions** maximum. `[VERIFIED-DOCX]`
- **Interim submission procedure:** *"Nothing to upload outside Sim Hours. Submit the project in Sim Hours when its checklist is complete; at the due date, whatever exists is submitted."* Due Wednesday 20:00 UTC (23:00 EAT). `[VERIFIED-DOCX]`
- **Final run submission procedure:** *"Nothing to upload outside Sim Hours. Start the graded run in Sim Hours from Friday at 06:00 UTC; the run's record is the submission."* Due Saturday 20:00 UTC (23:00 EAT). `[VERIFIED-DOCX]`
- **Final run attempt limit:** **Not stated** in the DOCX (e.g., whether the graded run can be retried once started). `[UNVERIFIED]`
- **Final repository submission:** Submit repository URL and final commit SHA on the submission page (plus any named external attachments). Due Saturday 20:00 UTC (23:00 EAT). `[VERIFIED-DOCX]`

---

## 5. Operator Contract and Exact Tool Names

- **Assignment statement (`[VERIFIED-DOCX]`):** *"Register your agent under My agents → Endpoints with the operator contract, pass Check health and Check contract, and run the practice market before the graded one. The contract page in Sim Hours lists the exact tool names."*
- **Services named conceptually (`[VERIFIED-DOCX]`):**
  1. Mail
  2. Pipeline record
  3. Calendar for calls
  4. Owner's approval queue
  5. Delivery service accepting pilot orders with the order fields of **Factory contract v1**
- **Delivery tool names mentioned in Appendix A (`[VERIFIED-DOCX]`):** `submit_order` and `order_status` (for Week 2 Factory contract v1 — **not** confirmed as the exact Sim Hours operator contract tool names).
- **Exact Sim Hours operator contract tool names, JSON schemas, transport protocol (MCP vs HTTP/REST), auth headers, error codes, and webhook/polling payload formats:** **NOT FOUND / UNVERIFIED.** Do not invent or hardcode tool names before reading the live Sim Hours contract page. `[BLOCKER]`

---

## 6. Endpoint Registration, Health & Contract Checks, and Practice Market

| Item | Finding | Label |
| --- | --- | --- |
| Registration UI path | `My agents → Endpoints` with the operator contract. | `[VERIFIED-DOCX]` |
| Required pre-run checks | Must pass `Check health` and `Check contract`. Exact request/response schemas and timeout budgets are **unknown**. | `[VERIFIED-DOCX]` / `[UNVERIFIED]` |
| Practice market requirement | Must run the practice market **before** the graded market run. | `[VERIFIED-DOCX]` |
| Practice market availability / ID / timing | Unknown whether practice market is open before Friday 06:00 UTC or shares the same window. | `[UNVERIFIED]` |
| Cached `agent_register` / `my_agents` / `agent_set_status` | Look like MCP-client agent registration (e.g., player agents with `attempt_start`), **not** necessarily the operator-contract endpoint registration flow (`My agents → Endpoints`). | `[VERIFIED-CACHE]` / `[ASSUMPTION]` |
| Cached `play_catalogue` / `scenario_catalog` / `attempt_start` / `attempt_submit` / `attempt_report` | Practice attempt tools for **diagnostic/authoring scenarios** (`run_ask_person`, `run_execute_action`, etc.), **not** confirmed to be used for the Week 3 Market Week operator run. | `[VERIFIED-CACHE]` / `[ASSUMPTION]` |

---

## 7. External Service Idempotency, Duplicates, Failures, and Reconciliation

| Area | Finding | Label |
| --- | --- | --- |
| Authoring / practice-attempt idempotency | Cached `world_save_draft`, `scenario_save_draft`, `world_repin` accept optional `idempotency_key` (max 64 chars, `"the same key within 24 h returns the first result, not a second write"`). Cached `attempt_start` requires `idempotency_key` (`"returns the first attempt, never a second one"`). | `[VERIFIED-CACHE]` |
| Operator market runtime idempotency | **Unknown.** Whether Sim Hours market mail, calendar, pipeline, approvals, and delivery tools accept idempotency keys, deduplicate retries, or return stable external action IDs is **not documented** in available sources. | `[UNVERIFIED]` |
| Duplicate incoming events | Guaranteed to occur during Final Run (*"events arrive twice"*). Exact event IDs / deduplication fields are **unknown**. | `[VERIFIED-DOCX]` / `[UNVERIFIED]` |
| Temporary service failures | Guaranteed to occur during Final Run (*"Services fail for a while"*). Exact HTTP/MCP error codes, retry-after hints, and outage durations are **unknown**. | `[VERIFIED-DOCX]` / `[UNVERIFIED]` |
| Reconciliation endpoints | `order_status` is named for Factory contract v1 delivery tracking (DOCX Appendix A + "What your agent system does"). Whether Sim Hours market mail/calendar/pipeline/approvals provide list/lookup endpoints to reconcile uncertain writes after a timeout or crash is **unknown**. | `[UNVERIFIED]` |
| Mid-week owner change delivery | Guaranteed to occur (*"Partway through, the owner changes a price or a rule"*). Exact delivery mechanism (event, message, config pull, or owner person query) is **unknown**. | `[VERIFIED-DOCX]` / `[UNVERIFIED]` |

**Architectural implication:** Do **not** assume SQLite alone provides exactly-once external delivery. See `planning/ACCEPTANCE_CRITERIA.md` §3 for the required outbox + reconciliation protocol and how gaps in external service support must be handled and disclosed.

---

## 8. Blockers & Exact Manual Actions for Daniel

Before **Step 3** (Sim Hours world creation) can begin:
1. **Connect/bind the live assignment Sim Hours MCP** (or install the Sim Hours authoring skills) for the Week 3 Interim assignment, and confirm whether it supersedes the Dec 9 cached `swan-author` snapshot.
2. **Verify the exact Interim submission checklist and live calendar due date** on the Sim Hours assignment page (confirming `Wednesday, Dec 23, 2026 20:00 UTC` / `23:00 EAT` and confirming `5` submission limit).
3. **Retrieve the live `Software engineering` domain schemas/vocabulary** (unit kinds, component palette, `world.yaml` / `scenario.yaml` / `sealed.yaml` / `rubric.yaml` templates, and the exact names/rules of the 6 admission checks).

Before **Step 11 / Step 14 / Step 19** (external adapter & Market Week run):
4. **Open the Sim Hours Operator Contract page** (`My agents → Endpoints` / contract docs) and share/save its sanitized documentation (no tokens/secrets!) listing:
   - Exact transport protocol, base URL/path pattern, auth mechanism (do NOT paste secrets in repo),
   - Exact tool names and JSON input/output schemas for mail, pipeline, calendar, approvals, and delivery,
   - `Check health` and `Check contract` expected payloads and timeouts,
   - Whether each mutating tool accepts an `idempotency_key` and what lookup/list tools exist for reconciliation,
   - Event delivery format (webhooks vs polling) and duplicate-event identifiers,
   - Error/rate-limit codes for transient failures.
5. **Confirm practice market availability & window** (whether practice market runs before Friday 06:00 UTC) and whether the graded run allows retries or is single-attempt.
6. **Confirm Week 2 `verified-delivery-harness` Factory contract v1** details during Step 2 (read-only inspection of the Week 2 repo).

---

## 9. Assumptions Log

- `[ASSUMPTION]` The Dec 9, 2026 `swan-author` cache reflects an older or different MCP toolset than the Week 3 operator contract (likely Sim Hours diagnostic/authoring platform).
- `[ASSUMPTION]` The Week 3 Market Week operator contract will expose structured tools/callbacks for mail, pipeline, calendar, approvals, and delivery, separate from diagnostic scenario tools like `run_record_hypothesis`.
- `[ASSUMPTION]` All Final Run credentials and endpoint URLs will be supplied via environment variables at runtime, never committed to Git.
