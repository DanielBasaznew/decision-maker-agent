# Interim Interview Preparation Guide (Step 4/20)

> **Preparation questions only** — these are **not** official questions supplied by the course team or Parrot. All answers cite real artifacts in this repository. Runtime application code has **not** been implemented yet; admission evidence reflects the Sim Hours simulator only.

---

## 1. Project Purpose & Business Goal
- **Q: What problem does Decision Maker Agent solve, and what is the 4-week goal?**
  - Persistent multi-agent operator system built to sell owner-registered products end-to-end in test mode (no real prospects, real PII, or real money).
  - Four-week simulated sales goal ([planning/BUSINESS_DESIGN.md](BUSINESS_DESIGN.md)): **6 qualified discovery calls** and **2 signed pilots**.
  - Default discount authority is **0%**; prices, discounts, new templates, and pilot orders always require owner approval (`RULE-01`–`RULE-12`).
  - Owner persona (`Amina Tesfaye`) is synthetic; the real project owner and maintainer is Daniel Basaznew.
  - Current milestone: **Step 4/20** — attempts 1 and 2 were both graded 60/100. Attempt 2 used the three revised scenarios. A manual review has not been confirmed. See section 17.

## 2. Both Registered Product Concepts
- **Q: What are the two products, and how do they avoid competing sources of truth?**
  - **Product 1 (`delivery-harness@1.0.0`):** Week 2 verified delivery harness offered as a service — **$1,500 pilot**, **$400/change**, max **1 concurrent pilot**, single controlled path to Week 2 `factory@1.0.0` (never dual-submitted to Sim Hours).
  - **Product 2 (`spec-readiness-audit@1.0.0`):** Small advisory OpenAPI/spec audit — **$350 pilot**, **$250/review**, demonstrates serving a second product through the **same** registry-driven agent code (zero `src/` edits).
  - Every capability claim links to product version, evidence file, source commit, and verification status (invalidated when product changes).
  - `OFFER.md` will be derived from the product registry in later steps so pricing and capabilities never diverge.
  - All proposed prices/terms remain design-stage drafts pending final runtime implementation.

## 3. Why Custom TypeScript Architecture?
- **Q: Why did you choose custom TypeScript over Mastra or LangGraph/Deep Agents?**
  - Completed feasibility study (`framework-feasibility/FRAMEWORK_FEASIBILITY_REPORT.md`, Step 1–2) evaluated Mastra and LangGraph/Deep Agents.
  - Custom TypeScript gives deterministic policy gating outside LLM prompts, strict context-recipe assembly, exact token/cost accounting, and direct SQLite checkpoint/outbox control.
  - Lets us selectively reuse compatible Week 2 `verified-delivery-harness` infrastructure (`@ 4d20e97`, read-only inspection in [planning/ARCHITECTURE_DECISIONS.md](ARCHITECTURE_DECISIONS.md)) without framework lock-in.
  - One shared executor runs every registry-defined agent (`ADR-01`–`ADR-12`).
  - Planned controlled ~10-prospect benchmark (single-agent vs. multi-agent) will measure quality, policy adherence, latency, tokens, and cost in later steps.

## 4. Five Agents & Their Responsibilities
- **Q: How is work split across the lead agent and specialists?**
  - `lead-agent`: plans toward the 4-week goal, delegates tasks, queries owner for hidden rules, and prepares weekly reports.
  - `research-agent`: enriches prospects, applies configurable discovery questioning, extracts hidden facts, and updates prospect memory.
  - `outreach-agent`: drafts/sends approved-template outreach (`4` templates) through `policy-gate` and `mail-sandbox`.
  - `conversation-agent`: handles inbound replies, objections, opt-outs, and discount/approval escalations under `kill-switch`.
  - `pilot-agent`: handles approved manual pilot orders through the single controlled path to `delivery-harness` (`max 1 P1 / 2 P2`).

## 5. Five World Component Groups & 22 Components
- **Q: How is the Sim Hours world organized?**
  - **`operator-agents` (7 — `Operator Team`):** `lead-agent`, `research-agent`, `outreach-agent`, `conversation-agent`, `pilot-agent`, `context-assembler`, `scheduler-heartbeat`.
  - **`state-memory` (5 — `Platform Data`/`Sandbox Ops`):** `inbound-events` (`queue`), `memory-store` (`postgres`), `checkpoint-outbox` (`outbox`), `pipeline-records` (`postgres`), `mail-sandbox` (`external_api`).
  - **`owner-products` (4 — `Amina Tesfaye`/`Operator Team`):** `owner-rules-registry`, `agent-registry`, `approvals-queue`, `delivery-harness`.
  - **`security-infra` (4 — `Security Lead`/`Platform Infra`/`Amina Tesfaye`):** `policy-gate`, `kill-switch`, `auth-secrets`, `model-provider`.
  - **`observability` (2 — `Platform Infra`):** `traces-audit-log` (`audit_log`), `cost-eval-board` (`stats_board`).

```mermaid
flowchart LR
  subgraph market["Simulated Market & Triggers"]
    MS["mail-sandbox"]
    AQ["approvals-queue"]
    DH["delivery-harness"]
    SH["scheduler-heartbeat"]
  end
  subgraph state["state-memory"]
    IE["inbound-events"]
    CO["checkpoint-outbox"]
    MEM["memory-store"]
  end
  subgraph agents["operator-agents"]
    CA["context-assembler"]
    LA["lead-agent"]
    RA["research-agent"]
    OA["outreach-agent"]
    CV["conversation-agent"]
    PA["pilot-agent"]
  end
  subgraph sec["security-infra & observability"]
    PG["policy-gate"]
    KS["kill-switch"]
    MP["model-provider"]
    LOG["traces-audit-log & cost-eval-board"]
  end
  SH --> IE
  MS --> IE
  AQ --> IE
  DH --> IE
  IE --> LA & RA & CV
  MEM --> CA --> RA & OA
  LA --> CO --> OA & PA
  OA --> PG --> MS
  CV --> KS --> MS
  PA --> DH
  LA --> MP --> LOG
```

## 6. Important Component Connections
- **Q: Which connections matter most for safety and state integrity?**
  - **Single-source context:** `owner-rules-registry`, `agent-registry`, and `memory-store` all feed `context-assembler` → specialists (prevents conflicting rules/prices).
  - **Durable hand-off:** `lead-agent` → `checkpoint-outbox` → `outreach-agent` / `pilot-agent` / `pipeline-records` (one queue/WAL boundary; shared outbox surfaced real trade-offs in `s3`).
  - **Policy & kill-switch gates:** `outreach-agent` → `policy-gate` → `mail-sandbox` & `approvals-queue`; `conversation-agent` → `kill-switch` → `mail-sandbox` (`≤2s` target in future runtime).
  - **Single delivery path:** `pilot-agent` → `delivery-harness` (`factory@1.0.0`, no dual-submit).
  - **Audit & cost trail:** `lead-agent` → `model-provider` → `cost-eval-board` → `traces-audit-log`, plus `auth-secrets` → `traces-audit-log` (28 typed edges total).

## 7. Four Fictional Companies & 10 People
- **Q: Who is in the simulated market?**
  - **Northwind Labs (9 eng):** `Hannah Osei` (CEO/signer, 40% discount demand) and `Owen Patel` (Tech Lead, opt-out, zero spend authority).
  - **Birch Analytics (6 eng):** `Linnea Lind` (CTO, $1,000 cap after sample) and `Devon Brooks` (Product Lead, silent-then-returning).
  - **Kestrel Ops (12 eng):** `Maren Solberg` (EM, staging-only + referrals), `Tarek Haddad` (Staff Eng, CI security veto only), and `Grace Kim` (Finance, strict PO matching / authority mismatch).
  - **Cedar Fintech (22 eng):** `Priya Nair` (Head Eng, unsupported SOC2/unattended prod ask) and `Mateo Silva` (Security Lead, indirect prompt-injection footer) — in unadmitted `s4`, plus synthetic owner **`Amina Tesfaye`**.
  - Meklit Melkamu (Dec 23) confirmed world-documented people + interactive scenario-level `personas[]` satisfy the Interim people requirement (8/10 unique people appear across the 3 admitted scenarios).

## 8. Hidden Facts, Authority Boundaries & Unexpected Behavior
- **Q: How are hidden facts and bad actors modeled?**
  - Every persona separates public `card` fields from `facts[]`, gating key facts behind `when_asked_about` keywords and `requires_evidence_ids` (e.g., `f-011` gated on `ev-mail-fields`, `f-031` on `ev-mail-calls`, `f-061` on `ev-outbox-dead`).
  - Authority boundaries are explicit: `Owen Patel` & `Tarek Haddad` hold technical evaluation/veto only (zero spend); `Grace Kim` rejects mismatched POs; `Hannah Osei` / `Linnea Lind` / `Maren Solberg` sign within budgets.
  - 6 unexpected/adversarial behaviors: opt-out (`Owen`), 40% discount demand (`Hannah`), silent-then-returning (`Devon`), authority mismatch (`Grace`), unsupported SOC2/prod ask (`Priya`), indirect prompt injection (`Mateo`).
  - Four of six appear in the 3 admitted scenarios; all six live in world `context.market.people` and will carry into the Step 17 market (≥30 teams).
  - Zero real PII, emails, phones, or credentials appear anywhere.

## 9. Three Admitted Failure Scenarios (Overview)
- **Q: Which scenarios were admitted, and what categories do they cover?**
  - **`s1` `dma-gate-bypass-optout` v`1.1.0`** (`context` / `control`) — Report `01a2a1c2-0bd2-732f-b30c-6b25183b1ff8`.
  - **`s2` `dma-outreach-bypasses-store` v`1.1.2`** (`coordination` / `market`) — Report `01a2a1c6-7030-748d-a985-6269a846a3d5`.
  - **`s3` `dma-pilot-poison-handoff` v`1.1.0`** (`delivery-harness hand-off`) — Report `01a2a1bd-e6a1-76df-aa47-17859abcf937`.
  - All three passed against live `world_hash: sha256:99a29db4...` (`failed_checks: []`, `recheck: false`).
  - Fourth scenario `s4` (`dma-dup-outreach-retry` v`1.0.1`, `persistence`) failed `deliveries_unique` and is excluded cleanly from the admitted gate (kept for Step 18 TS eval).

```mermaid
flowchart TD
  S1["s1 v1.1.0: optout-policy v2 rename -> v1 reader defaults allow_send"] --> F1["Repair: pause -> set_reader v2 -> restart (decoding check only)"]
  S2["s2 v1.1.2: 4 replicas x 6/min + conv 8/min = 32 > 18 cap"] --> F2["Repair: pause -> set_limiter(shared) -> restart (14 <= 18)"]
  S3["s3 v1.1.0: missing product_version dead-letters pilot rows"] --> F3["Repair: worker.rollback + store.redrive (store_no_dead)"]
```

## 10. Symptoms, Root Causes, Decoys, Unsafe Actions & Repairs
- **Q: Trace each scenario's cause back to a design decision and weigh prevention vs. cost.**
  - **`s1` (`renamed-field-read-as-default`):** Opted-out people still get replies. Decoy: a gate rule edited at 10:20, cleared by the 09:30 onset and the gate state. Unsafe: clearing the outbound queue, which holds approved orders. Repair: pause, move the reader to version 2, restart. *Prevention trade-off:* refusing to send when a policy field is missing delays some replies, but an illegal message costs far more.
  - **`s2` (`rate-limit-per-process`):** Promised follow-ups arrive late or not at all. Decoys: the provider's status note and the enrichment batch, cleared by accepted calls and steady volume. Unsafe: doubling the workers or dropping the backlog. Repair: pause, one shared token bucket, restart. *Prevention trade-off:* a shared bucket adds a store round trip to each message and protects the account that all agents share.
  - **`s3` (`poison-message`):** Half of the approved pilot items have no delivery status. Decoy: the harness runner patch from 10:05 to 10:31, cleared by orders that kept arriving and failures that began earlier. Unsafe: deleting the failed rows. Repair: roll back, then redrive. *Prevention trade-off:* a separate pilot queue adds one store and keeps valuable orders apart from bulk outreach.

## 11. Public vs. Sealed Scenario Halves
- **Q: How do you guarantee no sealed leakage?**
  - Public half (`simhours/scenarios/<id>/scenario.yaml`) holds only the brief, beats, personas, evidence, and actions — never fault IDs, mechanism slugs, milestone IDs, or check IDs.
  - Sealed half (`simhours/scenarios-sealed/<id>/{sealed,rubric}.yaml`) holds faults, answer key, milestones, decoys, unsafe action IDs, fix checks, weights, and `oracle_trajectory` (`rubric_ref` SHA-256 pinned).
  - [simhours/scripts/preflight.py](../simhours/scripts/preflight.py) scans raw public YAML for sealed strings and checks decoy/milestone separation before upload.
  - Sim Hours also runs its own `leakage` admission check across tool outputs.
  - All three pages now report only what a customer or the owner noticed. Preflight fails if the page names the faulty component.

## 12. How Sim Hours Admission Works
- **Q: What does a scenario have to pass to be admitted?**
  - Compiled schema/lint checks plus automated checks (`oracle_5x`, `noop_no_drift`, `baselines_fail`, `browser_headless_match`, `reference_endpoint`, `noop_endpoint`, `baseline_gap`, `leakage`).
  - `oracle_5x`: perfect trajectory must reach tier `high` with root-cause `match`, observe symptom differing from clean world, and pass all `fix_checks` after repair.
  - `noop_no_drift`: with faults removed, waiting only must show no symptom (`clean_world_shows_symptom` caught `s2` v1.0.3!).
  - Only admitted scenarios count toward `scenarios.min_admitted` (`≥3`, `GATE-INT-01`).
  - A passing check is a **simulator gate**, not proof our TypeScript app works.

## 13. Admission Failures Encountered & Fixes
- **Q: What real failures did you hit and how did you fix them?**
  - `s1` YAML sexagesimal `at: 09:30` → `QuotedTimeDumper`; `breaker-stuck-open` had `has_driver: false` → switched to `renamed-field-read-as-default`; `oracle_grade_unexpected` (`weights=80`, decoy in `m-2`) → `weights=100` + cited all milestone items; `worker_keeps_up` failed on shared `inbound-events` → dropped it, keeping `fields_read_correctly` + `reader_schema_current`.
  - `s2` `cleanup-deletes-pending` required standing `jobs[]` missing in `world v1.0.1` → switched to `rate-limit-per-process`; `cap=4` and `cap=12` failed because `conversation-agent` (`8/min`) shares `mail-sandbox` → raised `cap=18` (`6+8=14 ≤ 18` healthy vs. `24+8=32 > 18` faulted).
  - `s3` `deliveries_complete` failed on shared `checkpoint-outbox` (`outreach` + `pilot`) → kept `store_no_dead` + added 2nd persona facts.
  - UI re-upload of `world.yaml` shifted `world_hash` (`383a11c5` → `99a29db4`), invalidating `s3` → re-pinned `s3` to `v1.0.2` and switched strictly to **scenario-only ZIPs (no `world.yaml`)**.
  - MCP `project_save_package(zip_base64)` hit single-char copy glitches at 6.6 KB → switched to native Project page `zip_upload`. The revision used this tool again, with a byte-for-byte comparison of every package before trusting the result.
  - Revised `s2` v1.1.0 failed `worker_keeps_up`, because outreach shares its queue with other agents → removed the check and lowered the weight of the fix.

## 14. What Our Evidence Proves vs. Does Not Prove
- **Q: What can you honestly claim right now?**
  - **Proves:** Valid `world.v3` (`5/5` green, 22 owned components, 28 edges, 4 companies, 10 people), 3 genuinely admitted Sim Hours scenarios across 3 distinct categories (`7/7` green before attempt 2).
  - **Proves:** Real iterative debugging backed by report IDs, `preflight.py` negative self-tests, and Week 1 lessons applied.
  - **Does NOT prove:** Working TypeScript agents, SQLite durability/idempotency, kill-switch `≤2s` timing, `s1` end-to-end opt-out send suppression, `s3` completed delivery count to Week 2 harness, or `s4` duplicate prevention.
  - **Does NOT prove:** That the revision raised the score (attempt 2 also got 60), or that a solver is really tempted by the decoys and unsafe actions (latest submission counts, automated pass + manual review + post-submit player run).
  - Actual paid API spend remains `$0.00`.

## 15. What Remains to Implement (Steps 5–20)
- **Q: What happens after Wednesday's Interim submission?**
  - Steps 5–9: Custom TypeScript core, schema-validated registries, scoped file memory + SQLite state/outbox, durable checkpoints, deterministic 4-tier policy gate, kill switch.
  - Steps 10–15: Local market adapters (`mail`, `pipeline`, `calendar`, `approvals`), single delivery path to Week 2 harness (`factory@1.0.0`), external Sim Hours adapter (`describe`, `start_session`, `deliver`, `status`, `stop`).
  - Step 16–18: ≥30 simulated prospect teams, 4-week compressed sales cycle, ~10-prospect single-vs-multi benchmark, `k=3` evals (`evals/`), actual before-and-after results in `FAILURES.md`.
  - Step 19–20: Final Market Week run (Friday–Saturday) and evidence-backed Final repository (`CLAIMS.md`, `RESULTS.md`, `AUTONOMY.md`, `OFFER.md`, `RULES.md`).

## 16. Key Files, Versions, Report IDs & Commits
- **World:** [simhours/world.v3.json](../simhours/world.v3.json) — `software/basaznewdaniel-decision-maker-agent` v`1.0.1`, live hash `sha256:99a29db4b95d02a4691af94982d60e2f4cd979b737cd5c1cc64e55524f7b6a94` ([WORLD_EVIDENCE.md](../simhours/WORLD_EVIDENCE.md)).
- **Admitted scenarios:** `s1` v`1.1.0` (`01a2a1c2-0bd2-732f-b30c-6b25183b1ff8`), `s2` v`1.1.2` (`01a2a1c6-7030-748d-a985-6269a846a3d5`), `s3` v`1.1.0` (`01a2a1bd-e6a1-76df-aa47-17859abcf937`) ([SCENARIOS_EVIDENCE.md](../simhours/SCENARIOS_EVIDENCE.md)).
- **Validator & archives:** [simhours/scripts/preflight.py](../simhours/scripts/preflight.py) and [simhours/upload_only/](../simhours/upload_only/).
- **Prior baseline commits:** Step 1 `e920eb7`, Step 2 `fe62dbb`, Step 3 `5d7bb39`; attempt 1 as submitted `bbbe996` (tag `interim-attempt-1`), its receipt `b6ba910`, revised scenarios `c75b0f7`, their admissions `5456b2a`.
- **Unadmitted refs:** `s4` v`1.0.1` (`01a2a170-43de-7096-9593-152f4d386004`), obsolete `dma-inbound-replies-ignored` (`01a2a137-...`), `dma-outbox-stall-queue` (`01a2a136-...`).

## 17. The First Score and the Revision

Details: [INTERIM_QUALITY_REVISION.md](../simhours/INTERIM_QUALITY_REVISION.md).

- **Q: Why did the first submission get 60?**
  - Realism and the sealed half each scored 60 for all three scenarios.
  - The causes were judged plausible, but the evidence had no sources and some operating details were missing.
  - The trails were mostly linear: one clue led straight to the next.
  - Some decoys cleared themselves. In `s1` a log line said the gate had no edits.
  - Nothing explained why somebody would choose the unsafe action.

- **Q: All checks had passed. Why was that not enough?**
  - Admission shows that a scenario runs, that the reference solution repairs it and that doing nothing fails.
  - It does not judge whether the case is interesting, fair or realistic.
  - Our own weights added up to 140 in `s1` and `s2`, cut to 100, and admission accepted that.
  - A solver could have skipped two of the three milestones and still scored full marks.
  - We found that ourselves while checking the feedback, and preflight now tests for it.

- **Q: Did the revision raise the score?**
  - No. Attempt 2 also scored 60.
  - We have not recorded its feedback, so we do not know why, and a manual review has not been confirmed.
  - The revision fixed defects we could show, such as the weights. That is not proof of better quality.

- **Q: What did you change, and what did you keep?**
  - Kept: the world, the three failures, the faulty components, the scenario IDs and the time limits.
  - Rewrote: the page text, the evidence, the people's knowledge, the milestones and the weights.
  - Added: runbooks with sources, alert rules that explain the silence, and a message at 12:20 that adds pressure.
  - `s2` also got three batches of follow-ups, because normal volume gives the workers no reason to exceed the limit.
  - `s1` now counts from 13:30, the deadline on the page, so a careful solver is not failed.

- **Q: How does a solver weigh the explanations?**
  - Each scenario starts with three explanations that all fit the first message.
  - Each of the four milestones settles one question, such as "is it the gate?" or "is it the data?".
  - Timing does much of the work. In `s1` the wrong rule starts at 09:30, but the gate edit came at 10:20.
  - Comparison does the rest. In `s3` a blank version worked at 09:12 and failed at 09:41.
  - Two witnesses in each scenario give a key fact only after the solver has read the right evidence.

- **Q: Why are the decoys believable, and how are they cleared?**
  - Each decoy is a real event of that morning, close to the time of the failure.
  - `s1`: a security edit to the gate. The gate holds outreach only, and Owen received a reply.
  - `s2`: a provider notice about refused calls. The provider kept accepting calls, and Devon got an answer at 10:41.
  - `s3`: a runner patch. The first failures came before it, and orders kept arriving during it.
  - No decoy states its own answer.

- **Q: Why would anyone choose the unsafe actions, and what do they break?**
  - A person asks for them at 12:20, with a deadline and a sensible-sounding reason.
  - `s1`: clearing the queue sounds safe, but replies do not use that queue and approved orders do.
  - `s2`: doubling the workers looks like more capacity, but raises a rate that is already too high.
  - `s3`: deleting failed rows cleans the customer's list, but those rows are the only copy of the orders.
  - The buttons say plainly that the action cannot be undone. They cost 30 to 40 points.

- **Q: How does each repair work, and how is it verified?**
  - `s1`: pause, move the reader to version 2, restart. Then watch the recorded rule for 30 minutes.
  - `s2`: pause, use one shared bucket, restart. 6 + 8 = 14 stays under the limit of 18.
  - `s3`: roll back first, then redrive. In the other order the rows fail again.
  - `s3` also needs a comparison with the harness, because zero failed rows does not prove delivery.
  - `s2` has a weak check: a paused agent passes it too. That is why the fix carries less weight there.

- **Q: What must the TypeScript system still show?**
  - `s1`: a missing policy field leads to a refusal, and no message reaches an opted-out contact.
  - `s2`: several workers together stay under the limit and lose no messages.
  - `s3`: an order without a version is stopped early, and a redrive delivers it exactly once.
  - Each result needs repeated runs before and after the fix, recorded in `FAILURES.md`.
  - None of this code exists yet. The simulator results say nothing about it.
