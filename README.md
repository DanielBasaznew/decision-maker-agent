# decision-maker-agent

A persistent, multi-agent operator system being designed and built to sell owner-registered products, starting with the Week 2 verified delivery harness.

- **Owner:** Daniel Basaznew
- **Technical lead:** ChatGPT
- **Repository:** `decision-maker-agent` (local only, branch `main`)
- **Architecture direction:** Lightweight custom TypeScript architecture (selected after the completed Mastra vs. LangGraph/Deep Agents feasibility study)

## Current Status

**Step 1 of 20 — Requirements and Acceptance Criteria (planning only).**

- No application code, registries, schemas, agents, adapters, simulated market, or tests have been implemented yet.
- No Sim Hours world, scenario, or endpoint has been created or registered.
- No live model calls or external actions have been run.
- Documentation checks verify internal document completeness only; they do **not** verify working software.

## Planning Documents

- [planning/REQUIREMENTS.md](planning/REQUIREMENTS.md) — Extracted assignment requirements, all twelve persistent-agent properties, deadlines, security constraints, grading rubrics/gates, optional guidance, and traceability matrix mapped to the 20-step roadmap.
- [planning/ACCEPTANCE_CRITERIA.md](planning/ACCEPTANCE_CRITERIA.md) — Measurable acceptance criteria (separating assignment-mandated thresholds from proposed engineering targets), idempotency/reconciliation analysis, evaluation strategy, and evidence-tracking conventions.
- [planning/SIM_HOURS_DISCOVERY.md](planning/SIM_HOURS_DISCOVERY.md) — Read-only discovery of Sim Hours MCP capabilities, local cached schema findings, unverified operator contract items, blockers, and manual actions required.
- [planning/MASTER_ROADMAP.md](planning/MASTER_ROADMAP.md) — Approved 20-step master roadmap preserved verbatim, plus separately documented proposed clarifications awaiting owner approval.

## Source Materials (External to This Repository, Unmodified)

- `/home/daniel/10academy/Week-3/week-3-technical challenge.docx` — Authoritative Week 3 assignment specification.
- `/home/daniel/10academy/Week-3/MASTER_ROADMAP.md` — Approved 20-step project roadmap.
- `/home/daniel/10academy/Week-3/framework-feasibility/FRAMEWORK_FEASIBILITY_REPORT.md` — Completed feasibility report comparing Mastra, LangGraph/Deep Agents, and custom TypeScript.

## Boundaries

- Test mode only: no real prospects, no real personal data, no real money.
- The Week 2 `verified-delivery-harness` repository is not modified by this project.
- All future reused code and libraries must be explicitly credited here with project-authored parts clearly marked.
