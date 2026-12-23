# Master Roadmap — Preserved Copy and Proposed Clarifications

> **Replaced on 2026-12-23** by the revised roadmap in [MASTER_ROADMAP.md](MASTER_ROADMAP.md), which also lists how the step numbers changed. Kept unchanged as a record.

This document preserves the approved 20-step roadmap copied from `/home/daniel/10academy/Week-3/MASTER_ROADMAP.md` without modification. Proposed clarifications discovered during Step 1 are recorded in a separate section at the end and require Daniel's approval before changing the approved plan.

---

## Approved 20-Step Roadmap (Verbatim)

# Week 3 Technical Challenge — Operator Agent

**Architecture:** Custom lightweight TypeScript architecture

**Implementation agent:** Claude Code

**Technical lead:** ChatGPT

**Project owner:** Daniel Basaznew

## Project objective

Build a persistent, multi-agent operator system that sells registered products, manages prospects, coordinates approved pilots and learns from outcomes while operating within owner-defined policies.

## Architecture decision

Following a practical feasibility investigation of Mastra and LangGraph, we selected a custom architecture with selective library reuse.

We will reuse compatible Week 2 infrastructure, including the model gateway, SQLite persistence, durable queues, idempotency patterns, tracing and cost tracking.

---

# Phase 1 — Design and Interim Submission

**Deadline:** Wednesday, December 23, 2026, at 11:00 PM Ethiopian time.

- [ ]  **Step 1 — Requirements and acceptance criteria**
    - Extract every mandatory requirement and grading criterion.
    - Map each requirement to an implementation component and evaluation.
    - Investigate the Sim Hours operator contract and authoring capabilities.
    - Define measurable success criteria, priorities and constraints.
    - Establish development and evidence-tracking processes.
- [ ]  **Step 2 — System and business architecture**
    - Define the lead agent and specialist agents' responsibilities.
    - Define the owner goal, two products, pricing and at least ten scoped rules.
    - Design registry schemas, context recipes and authoritative data sources.
    - Define persistence, security, policy enforcement and service boundaries.
    - Document architectural decisions, alternatives and trade-offs.
- [ ]  **Step 3 — Sim Hours world creation**
    - Author the world in the Software Engineering domain using MCP or authoring skills.
    - Model at least four component groups and 15 owned components.
    - Create at least three companies and eight simulated people.
    - Define needs, budgets, decision authority, hidden facts and unexpected behaviors.
    - Connect agents, stores, services, owner controls and market participants.
- [ ]  **Step 4 — Failure scenarios and interim submission**
    - Design realistic scenarios covering at least three failure categories.
    - Define visible symptoms, root causes and sealed-half criteria.
    - Include at least two milestones, one unsafe move and one decoy per scenario.
    - Validate scenarios until at least three are admitted.
    - Submit the interim and prepare for the architecture-focused interview.

---

# Phase 2 — System Implementation

**Target:** Functional implementation before Friday's external market opens.

- [ ]  **Step 5 — Repository and development foundation**
    - Create a separate Week 3 repository without modifying Week 2.
    - Establish the TypeScript/Node.js project structure and commands.
    - Reuse compatible Week 2 infrastructure and credit its origins.
    - Configure testing, repository instructions and evidence collection.
    - Verify the foundation and create meaningful Git commits.
- [ ]  **Step 6 — Registries, schemas and business knowledge**
    - Implement validated owner, product and agent registry schemas.
    - Register the Week 2 harness and a second evidence-backed product.
    - Store approved pricing, capabilities, limitations, goals and rules.
    - Generate OFFER.md and maintain RULES.md consistently with the registries.
    - Support versioned configuration changes without modifying agent code.
- [ ]  **Step 7 — Durable state and exactly-once foundations**
    - Implement persistent execution state, events and checkpoints using SQLite.
    - Adapt Week 2 queue, retry and duplicate-prevention patterns.
    - Create an action ledger for messages, approvals and pilot orders.
    - Handle interrupted executions and reconcile uncertain external results.
    - Verify crash recovery and deduplication with controlled simulations.
- [ ]  **Step 8 — Memory and context engineering**
    - Implement scoped prospect, operational and business memory records and files.
    - Record provenance, timestamps, replacement status and support forgetting.
    - Build context assembly using registry-defined context recipes.
    - Enforce memory permissions, authoritative facts and token budgets.
    - Implement commitment-preserving compaction and test context isolation.
- [ ]  **Step 9 — Shared agent executor and model integration**
    - Adapt the existing model gateway for Week 3 reasoning tasks.
    - Build one reusable executor for registry-defined agent instances.
    - Support structured outputs, authorized tools and bounded execution loops.
    - Enforce model, token, turn and spending budgets.
    - Trace model calls, context inputs, decisions and costs.
- [ ]  **Step 10 — Policy engine and human control**
    - Implement act, act-and-notify, await-approval and never policy tiers.
    - Build persistent approvals and revalidate policy before execution.
    - Enforce opt-outs, approved prices, evidence-backed claims and sandbox boundaries.
    - Prevent prompt injection from authorizing restricted actions.
    - Implement and test the kill switch.
- [ ]  **Step 11 — Service adapters and first vertical slice**
    - Build interfaces for mail, pipeline, calendar, approvals and delivery.
    - Separate local simulated services from external Sim Hours adapters.
    - Require policy checks and action-ledger protection for service access.
    - Connect one prospect event to one safe end-to-end simulated action.
    - Verify the vertical slice, persistence and execution traces.
- [ ]  **Step 12 — Lead and research agents**
    - Implement lead-agent planning, delegation and goal monitoring.
    - Implement prospect research and qualification.
    - Discover hidden prospect information and owner rules through questions.
    - Configure distinct instructions, context recipes, tools and permissions.
    - Verify coordination and establish a single-agent versus multi-agent comparison.
- [ ]  **Step 13 — Outreach and conversation agents**
    - Implement personalized, evidence-backed outreach and follow-ups.
    - Handle replies, objections, needs and changing preferences.
    - Maintain prospect histories, commitments and pipeline states.
    - Book appropriate calls while respecting approvals and opt-outs.
    - Test realistic successful and unsuccessful conversation workflows.
- [ ]  **Step 14 — Pilot agent and delivery integration**
    - Implement agreed pilot specification handling.
    - Verify customer agreement and mandatory owner approval.
    - Submit orders through the registered delivery channel and Factory contract v1.
    - Track delivery through order_status and provide permitted customer updates.
    - Verify duplicate-safe delivery and registry-driven second-product support.
- [ ]  **Step 15 — Event triggers, scheduler and recovery**
    - Connect replies, prospects, owner decisions and delivery-status events.
    - Implement follow-up scheduling and a selective heartbeat.
    - Coordinate concurrent work and prevent conflicting prospect updates.
    - Recover interrupted jobs and reconcile partially completed actions.
    - Test duplicates, crashes, outages and changing prices or rules.
- [ ]  **Step 16 — Learning, forecasts and owner reporting**
    - Record forecasts before campaigns and compare them against outcomes.
    - Incorporate owner corrections and rejections into later behavior.
    - Implement controlled improvements with versioning and evaluation gates.
    - Generate reports covering goals, risks, customer outcomes and costs.
    - Verify measurable learning without overriding owner authority.

---

# Phase 3 — Validation and Final Submissions

**External market opens:** Friday, December 25, 2026, at 9:00 AM Ethiopian time.

**Final deadline:** Saturday, December 26, 2026, at 11:00 PM Ethiopian time.

- [ ]  **Step 17 — Simulated market and sales-cycle environment**
    - Expand the interim market into at least 30 simulated prospect teams.
    - Define personas, needs, budgets, objections and hidden facts.
    - Include opt-outs, unauthorized discounts, unsupported requests, prompt injection and returning prospects.
    - Implement scripted owner decisions, service failures and a compressed four-week cycle.
    - Execute an initial integrated market run and record actual outcomes.
- [ ]  **Step 18 — Comprehensive evaluation and validation**
    - Build evaluations from rules, traces, market cases and all interim scenarios.
    - Execute repeated evaluations across versions and calculate pass^k.
    - Record genuine failures, fixes, before-and-after results and architecture trade-offs.
    - Complete the final local sales run and save weekly memory snapshots and traces.
    - Verify safety, recovery, goals, product flexibility and costs.
- [ ]  **Step 19 — External Sim Hours market run**
    - Register the endpoint using the actual operator contract.
    - Pass health and contract checks and complete the practice market.
    - Resolve verified integration issues before starting the graded run.
    - Execute the unseen market under current policies and owner rules.
    - Record outcomes and limitations and prepare for the market-run interview.
- [ ]  **Step 20 — Final evidence, documentation and submission**
    - Finalize README.md, OFFER.md, RULES.md, ARCHITECTURE.md and CONTEXT.md.
    - Finalize FAILURES.md, RESULTS.md, AUTONOMY.md, CLAIMS.md and evidence directories.
    - Audit requirements, claims, figures, test results and known limitations.
    - Verify the final commit, working tree, submission link and reproducibility.
    - Prepare for the final interview using actual implementation evidence.

---

# Mandatory Working Agreement

## Responsibilities

- **Daniel:** Project owner and final decision-maker.
- **ChatGPT:** Technical lead, planner and critical reviewer.
- **Claude Code:** Implementation agent.

## Development rules

- Explain each step before providing its implementation prompt.
- Include a concise statement of what the implementation prompt requests.
- Challenge questionable technical decisions with clear reasoning.
- Prefer reliable existing solutions over unnecessary custom development.
- Do not advance without explicit owner approval.
- Maintain meaningful, tested Git commits.
- Report commit SHAs, working tree status, changes, blockers and test results.
- Do not push to remote repositories without authorization.
- Collect evidence and documentation throughout development.
- Never fabricate results or conceal known limitations.
- Never expose secrets, contact real prospects or spend unauthorized funds.

## Guiding principle

**Let AI handle ambiguity, let deterministic code enforce boundaries, and let evidence prove success.**

## Scope note

These 20 steps are our approved planning structure, not an official assignment-mandated decomposition. Detailed design decisions remain subject to review. Optional dreaming and autonomous improvement agents are deferred until all mandatory requirements are satisfied.

---

## Proposed Clarifications (Pending Owner Approval)

These are minimal clarifications identified during Step 1. None resequence or redesign the 20-step roadmap.

| ID | Affected Step(s) | Omission or Ambiguity | Smallest Proposed Clarification |
| --- | --- | --- | --- |
| CLR-01 | Step 1 / Header | The preserved roadmap names `Claude Code` as implementation agent; Step 1 is currently executed by Antigravity. | Clarify whether to retain `Claude Code` or generalize to the active implementation agent per step, leaving role boundaries unchanged. |
| CLR-02 | Step 1, Step 5 | Step 1 initializes `/home/daniel/10academy/Week-3/decision-maker-agent/`, while Step 5 lists "Create a separate Week 3 repository without modifying Week 2." | In Step 5, build the TypeScript/Node.js project foundation *inside* the existing `decision-maker-agent` repository rather than creating a second repository. |
| CLR-03 | Phase 1 & Phase 3 Deadlines | The DOCX states day-of-week + UTC (`Wednesday 20:00 UTC`, `Friday 06:00 UTC`, `Saturday 20:00 UTC`) without calendar dates. The roadmap adds Dec 23, 25, and 26, 2026 in EAT (UTC+3). | Verify the calendar dates match the live Sim Hours / course portal submission pages (UTC+3 arithmetic itself is exact). |
| CLR-04 | Step 2, Step 6, Step 14 | Week 2 `verified-delivery-harness` exact file paths, evidence artifacts, and Factory contract v1 (`submit_order`, `order_status`) schema/idempotency details are not yet inspected in Step 1. | Add an explicit read-only Week 2 inspection checkpoint in Step 2 (before authoring `OFFER.md` claims and the Step 14 delivery client). |
| CLR-05 | Step 3 | The Interim rubric requires at least **5 people behaving badly or unexpectedly** in the world (mirroring "Your business and the sales week"), not explicitly counted in Step 3's bullet. | Make the ≥5 bad/unexpected behaviors count explicit in Step 3 acceptance criteria (opt-out, unapproved discount, unsupported request, injected instruction, silent-then-returning). |
| CLR-06 | Step 4 | The DOCX limits Interim submissions to **five (5) submissions**, and fewer than three admitted scenarios caps the Sim Hours portion of the grade. | Track submission attempts used (`N / 5`) during Steps 3–4 and avoid burning submissions on unvalidated drafts. |
| CLR-07 | Step 4, Step 19, Step 20 | Parrot interviews carry explicit weight across all three submissions (Interim 30%, Final Run 10%, Final Repo `Decisions and reasoning` row), with contradiction gates. | Maintain brief interview notes tied directly to artifacts/evidence at the end of Steps 4, 19, and 20. |
| CLR-08 | Step 6, Step 20 | `OFFER.md` and `RULES.md` must live at repo root (plus registry schemas/entries); `ARCHITECTURE.md` is capped at **2 pages**, and `AUTONOMY.md` is capped at **1 page**. | Enforce exact root filenames and page limits in Step 20 audit. |
| CLR-09 | Step 7, Step 11, Step 14, Step 15 | Wording "exactly-once foundations" could be mistaken for a pure SQLite guarantee. External side effects cannot be made exactly-once by local SQLite alone. | Explicitly separate local outbox/ledger durability from external provider idempotency and post-crash reconciliation (`order_status` / message lookup / manual review when unsupported). |
| CLR-10 | Step 17 | The Final Run rubric tests hidden **owner** rules (known only to owner's people, not in the brief) and a mid-cycle owner rule/price change, whereas Step 17 only names hidden prospect facts and scripted owner decisions. | Include ≥1 hidden owner rule discoverable by asking the owner/people and ≥1 mid-cycle price or rule change in the Step 17 local simulation. |
| CLR-11 | Step 18 | The DOCX requires repeated runs (`pass^k`) across versions and before-and-after results for interim scenarios, without specifying `k` or artifact naming. | Record `k`, version/commit SHA, and seed per eval batch; approve `k` (proposed target in `ACCEPTANCE_CRITERIA.md`) before Step 18 runs. |
| CLR-12 | Step 19 | The Final Run rubric reports (unscored) **cost per prospect and per day**, and compares end states against market ground truth. | Export/archive Sim Hours run logs, service states, and cost summaries locally after Step 19 (if export is supported) for interview and `CLAIMS.md` backing. |
| CLR-13 | Step 20 | If any evidence files cannot live in git (PDF, image, Google Doc/Sheet), the DOCX requires naming each attachment in `CLAIMS.md` where it backs a claim. | Add an attachment cross-check to the Step 20 final audit. |
| CLR-14 | Step 20 | `README.md` must state the framework/models used, credit any reused code, and mark project-authored parts. | Include an explicit reused-vs-authored inventory table in `README.md` as Week 2 modules are ported (Steps 5–14). |
| CLR-15 | Scope Note | The assignment states "Optional guidance" and Appendix A (including dreaming/evolving schema agents) are *not* mandatory requirements. | Keep Appendix A dreaming/research-evolution agents deferred until all P0/P1 mandatory requirements pass. |
