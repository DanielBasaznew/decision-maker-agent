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

## Deferred

| Week 2 component | Step | What must change first |
| --- | --- | --- |
| Action ledger, `src/store/actions.ts` | 7 | It repeats `started` and `failed` actions and trusts the remote service to remove duplicates. Week 3 must look up the result first, or stop as `ambiguous_needs_owner` (`DEC-06`). |
| Job queue and retries, `src/store/jobs.ts`, `src/jobs/worker.ts`, `src/jobs/transient.ts` | 7, 15 | Leases and fencing tokens fit. Jobs are keyed by order, and the worker depends on Week 2 orders and pipelines. |
| Duplicate event store, `src/store/messages.ts` | 7, 15 | Generalize the transport name. |
| `SecretBox`, `src/secrets.ts` | First stored credential | Nothing is encrypted at rest yet. The key label names the Week 2 project and must change. |
| Untrusted text fencing, `src/discovery/untrusted.ts` | 8, 10 | Add sales patterns. Its flags are a signal only; the policy gate decides. |
| Model gateway, `src/model/gateway.ts`, `catalog.ts`, `ratelimit.ts`, `errors.ts`, `structured.ts` | 9 | The gateway imports the Codex, Claude Code and Antigravity clients. Keep the HTTP client, limits and budgets, and drop those. |
| Cost ledger, `src/model/ledger.ts` | 9 | Replace order and stage columns with agent, simulated day and trace. Known, reserved and unpriced costs stay separate. |
| Tracing, `src/observability.ts` | 9 | Its audit is built from Week 2 orders. Use the pattern, not the code. |
| Kill switch, `src/safety/kill-switch.ts` | 10 | Rename the settings and add an owner resume for the global switch. |
| Factory contract v1, `src/contract/schemas.ts`, `src/http/auth.ts` | 14, 19 | The schemas fit. Week 2 is the server; Week 3 needs a client. |
| Relay and MCP, `src/relay/`, `src/mcp/` | 19 | Waits for the operator contract (`BLK-01`). |

**Not reused:** the coding-agent runners, product repositories, deployment and examiner code, `@earendil-works/pi-coding-agent`, and any Week 2 credential or GitHub App.
