# decision-maker-agent

A persistent, multi-agent operator system being designed and built to sell owner-registered products, starting with the Week 2 verified delivery harness.

- **Owner:** Daniel Basaznew
- **Technical lead:** ChatGPT
- **Repository:** `decision-maker-agent` (private GitHub backup + local branch `main`)
- **Architecture direction:** Lightweight custom TypeScript architecture (selected after the completed Mastra vs. LangGraph/Deep Agents feasibility study)

## Current Status

**Step 4 of 20 — Interim attempt 1 graded 60/100. Revised scenarios admitted, attempt 2 not submitted.**

- Saved `world.v3` draft `software/basaznewdaniel-decision-maker-agent` v`1.0.1` (live `source: ui` `world_hash: sha256:99a29db4...`; earlier `source: api` `sha256:383a11c5...` — local JSON/YAML roundtrip verified `True`) bound to Week 3 Interim (`bb5a9d03-fb9b-4576-a2a2-f1f652448824`). All 5 `world.*` checks pass (`22` owned components, `5` groups, `28` connectors, `4` fictional companies, `10` fictional people, `6` unexpected/adversarial behaviors).
- **3/3 admitted scenarios** across **3 distinct failure categories** (`context`/`control`: `s1` v`1.1.0`; `coordination`/`market`: `s2` v`1.1.2`; `delivery-harness hand-off`: `s3` v`1.1.0`), `3/3` complete sealed halves, 7/7 checklist items green, **`can_submit: true`**, **`4/5` submission attempts left**. Unadmitted `s4` v`1.0.1` (`persistence`) and 2 obsolete drafts remain excluded from the gate per `GATE-INT-01`.
- No application code, registries, agents, adapters, simulated market runner, or tests have been implemented yet.
- Actual paid API spend stays `$0.00` unless Daniel explicitly authorizes paid spend.
- Simulator admission and documentation checks do **not** prove working application software.

## Design & Planning Documents

- [simhours/INTERIM_QUALITY_REVISION.md](simhours/INTERIM_QUALITY_REVISION.md) — Attempt 1 score and feedback, the correction for each point, admission results, sources, and what is still unproven.
- [simhours/SCENARIOS_EVIDENCE.md](simhours/SCENARIOS_EVIDENCE.md) — Step 4 admitted scenarios (`s1` v`1.1.0`, `s2` v`1.1.2`, `s3` v`1.1.0`), report IDs, troubleshooting history, Meklit Melkamu Dec 23 clarification, Week 1 lessons, limitations, and future `FAILURES.md` eval plan.
- [simhours/WORLD_EVIDENCE.md](simhours/WORLD_EVIDENCE.md) — Step 3/4 Sim Hours world v`1.0.1` evidence, live 7/7 checklist, counts, connections, and exact source [simhours/world.v3.json](simhours/world.v3.json).
- [planning/INTERIM_INTERVIEW_GUIDE.md](planning/INTERIM_INTERVIEW_GUIDE.md) — Interim interview preparation questions (not official) with concise, evidence-cited bullet answers and diagrams.
- [ARCHITECTURE.md](ARCHITECTURE.md) — System architecture (≤2 pages, design-stage): agents, hand-offs, shared executor, registries, persistence, 4 policy tiers, kill switch, and service boundaries.
- [CONTEXT.md](CONTEXT.md) — Single-source fact map, three memory scopes (provenance, replace, forget), per-agent context recipes, token budgets, and commitment-preserving compaction.
- [planning/BUSINESS_DESIGN.md](planning/BUSINESS_DESIGN.md) — Approved owner goal, two registered products (`delivery-harness` & `spec-readiness-audit`) with version/commit-pinned evidence & invalidation lifecycle, approved pricing, single pilot delivery path, and `RULE-01`–`RULE-12`.
- [planning/ARCHITECTURE_DECISIONS.md](planning/ARCHITECTURE_DECISIONS.md) — `ADR-01`–`ADR-12`, read-only Week 2 compatibility findings (`@ 4d20e97`), unresolved risks, and 10-prospect benchmark plan.
- [planning/INTERIM_WORLD_BLUEPRINT.md](planning/INTERIM_WORLD_BLUEPRINT.md) — Conceptual Step 3 blueprint: 5 groups, 22 owned components, 4 companies, 10 people (6 bad/unexpected behaviors), and candidate Step 4 failure categories.
- [planning/REQUIREMENTS.md](planning/REQUIREMENTS.md) — Extracted assignment requirements, all twelve persistent-agent properties, deadlines, security constraints, grading rubrics/gates, optional guidance, and traceability matrix mapped to the 20-step roadmap.
- [planning/ACCEPTANCE_CRITERIA.md](planning/ACCEPTANCE_CRITERIA.md) — Measurable acceptance criteria (separating assignment-mandated thresholds from proposed engineering targets), idempotency/reconciliation analysis, evaluation strategy, and evidence-tracking conventions.
- [planning/SIM_HOURS_DISCOVERY.md](planning/SIM_HOURS_DISCOVERY.md) — Read-only live discovery of Sim Hours MCP capabilities, verified contracts, remaining blockers, and manual actions required.
- [planning/MASTER_ROADMAP.md](planning/MASTER_ROADMAP.md) — Approved 20-step master roadmap preserved verbatim, plus separately documented proposed clarifications awaiting owner approval.

## Source Materials (External to This Repository, Unmodified)

- `/home/daniel/10academy/Week-3/week-3-technical challenge.docx` — Authoritative Week 3 assignment specification.
- `/home/daniel/10academy/Week-3/MASTER_ROADMAP.md` — Approved 20-step project roadmap.
- `/home/daniel/10academy/Week-3/framework-feasibility/FRAMEWORK_FEASIBILITY_REPORT.md` — Completed feasibility report comparing Mastra, LangGraph/Deep Agents, and custom TypeScript.

## Working Agreement (Steps 5–20)

- **Progressive commits & milestone pushes:** Make meaningful, logical, independently reviewable local Git commits throughout every implementation step (do not bundle an entire step into one giant commit). Push completed milestones to the authorized private remote (`DanielBasaznew/decision-maker-agent`) with bounded network timeouts and no force-push. Do not rewrite history, backdate commits, or fabricate intermediate commits.

## Boundaries

- Test mode only: no real prospects, no real personal data, no real money.
- The Week 2 `verified-delivery-harness` repository is not modified by this project.
- All future reused code and libraries must be explicitly credited here with project-authored parts clearly marked.
