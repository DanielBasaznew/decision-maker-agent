# decision-maker-agent

A persistent, multi-agent operator system being designed and built to sell owner-registered products, starting with the Week 2 verified delivery harness.

- **Owner:** Daniel Basaznew
- **Technical lead:** ChatGPT
- **Repository:** `decision-maker-agent` (private GitHub backup + local branch `main`)
- **Architecture direction:** Lightweight custom TypeScript architecture (selected after the completed Mastra vs. LangGraph/Deep Agents feasibility study)

## Current Status

**Step 2 of 20 — System and Business Architecture (closed, design-stage only).**

- No application code, registries, schemas, agents, adapters, simulated market, or tests have been implemented yet.
- No Sim Hours world, scenario, or endpoint has been created or registered.
- No live model calls or external actions have been run.
- All approved targets (business goal, pricing, 0% default discount, 12 owner rules, `k=3`, `≤2 s` kill switch, `~10`-prospect benchmark, `$0.0001` cost tolerance, `ambiguous_needs_owner` halt, and initial token/turn limits) are recorded. **Actual paid API spend stays `$0.00`** unless Daniel explicitly authorizes paid spend.
- Documentation checks verify internal consistency only; they do **not** verify working software.

## Design & Planning Documents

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

## Boundaries

- Test mode only: no real prospects, no real personal data, no real money.
- The Week 2 `verified-delivery-harness` repository is not modified by this project.
- All future reused code and libraries must be explicitly credited here with project-authored parts clearly marked.
