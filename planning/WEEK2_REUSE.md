# Week 2 reuse record

**Source:** Daniel's Week 2 repository `verified-delivery-harness` at commit `4d20e97`, read only. Paths below are relative to it.
The first assessment is in [ARCHITECTURE_DECISIONS.md §2](ARCHITECTURE_DECISIONS.md). This file records what was copied and what is still waiting.

## Copied in Step 5

These three files have no npm dependencies. Every ported file starts with its origin and changes.

| Week 2 file | Here | Changes, each covered by a test |
| --- | --- | --- |
| `src/store/db.ts` | [src/store/db.ts](../src/store/db.ts) | A failed transaction reports the original error even when SQLite has already rolled back. Before, "cannot rollback" replaced it. |
| `src/log.ts` | [src/log.ts](../src/log.ts) | Numeric token counts (`tokens_in`, `budget_tokens`) are no longer redacted, dates are kept, and an object that appears twice is no longer reported as circular. |
| `src/util.ts` | [src/util.ts](../src/util.ts) | Dates are written into `canonicalJson()`. Before, two requests that differed only in a date had the same fingerprint, which would break duplicate detection. |

One case in `test/log.test.ts` is adapted from `test/redaction.test.ts`. The `tsconfig.json` options and the use of `node:test` with type stripping also follow Week 2.

Step 6 copied no code. It added `zod` 4.6.7, the version Week 2 uses, and cites Week 2 files as product evidence by commit and hash.

## Adapted in Step 7

These follow the Week 2 design but are rewritten, because Week 2 keys everything by order.

| Week 2 file | Here | Kept | Changed |
| --- | --- | --- | --- |
| `src/store/db.ts` | [src/store/db.ts](../src/store/db.ts) | Everything | Several processes can open a new file together. Before, some failed with "database is locked". |
| `src/store/migrations.ts` | [src/store/migrations.ts](../src/store/migrations.ts) | Append-only list | One transaction for all; changed or unknown migrations are refused. The tables are new. |
| `src/store/jobs.ts` | [src/store/queue.ts](../src/store/queue.ts), [checkpoints.ts](../src/store/checkpoints.ts) | Leases, a token per claim, refunded attempts, skipping finished stages | Keyed by run. Run and job change together. Jobs that keep stopping workers end. A damaged checkpoint is repeated. |
| `src/store/messages.ts` | [src/store/queue.ts](../src/store/queue.ts) | One row per ID, repeat count | The same ID with other content is refused. An event creates its run in the same transaction. Payloads are not encrypted. |
| `src/store/actions.ts` | [src/store/actions.ts](../src/store/actions.ts), [runner.ts](../src/actions/runner.ts) | Stable keys, request fingerprint, stored result | Week 2 repeated interrupted and failed actions. Here an unknown result is reconciled first, or waits for the owner (`DEC-06`). |
| `src/jobs/worker.ts` | [src/jobs/worker.ts](../src/jobs/worker.ts) | Lease renewal, fenced writes, backoff | No orders, pipelines or kill switch. A run can wait. No polling loop yet. |

`src/jobs/transient.ts` was not needed: adapters say whether a request was applied, so nothing is guessed from error messages.

## Ported in Step 8

| Week 2 file | Here | Changed |
| --- | --- | --- |
| `src/discovery/untrusted.ts` | [src/context/untrusted.ts](../src/context/untrusted.ts) | The patterns look for what a prospect might try, such as a claimed approval or a new price. Text is no longer clipped inside a block. The flags are a signal only; the policy gate (Step 11) decides. |

Week 2 has no scoped memory, so the rest of Step 8 is new.

## Deferred

| Week 2 component | Step | What must change first |
| --- | --- | --- |
| `SecretBox`, `src/secrets.ts` | First stored credential | Nothing is encrypted at rest yet. The key label names the Week 2 project and must change. |
| Model gateway, `src/model/gateway.ts`, `catalog.ts`, `ratelimit.ts`, `errors.ts`, `structured.ts` | 9 | The gateway imports the Codex, Claude Code and Antigravity clients. Keep the HTTP client, limits and budgets, and drop those, unless the approved model access turns out to need one of them. |
| Cost ledger, `src/model/ledger.ts` | 9 | Replace order and stage columns with agent, simulated day and trace. Known, reserved and unpriced costs stay separate. |
| Tracing, `src/observability.ts` | 10 | Its audit is built from Week 2 orders. Use the pattern, not the code. |
| Kill switch, `src/safety/kill-switch.ts` | 11 | Rename the settings and add an owner resume for the global switch. |
| Factory contract v1, `src/contract/schemas.ts`, `src/http/auth.ts` | 15, 19 | The schemas fit. Week 2 is the server; Week 3 needs a client. |
| Relay and MCP, `src/relay/`, `src/mcp/` | 12, 19 | Waits for the operator contract (`BLK-01`). |

**Not reused:** the coding-agent runners, product repositories, deployment and examiner code, `@earendil-works/pi-coding-agent`, and any Week 2 credential or GitHub App.
