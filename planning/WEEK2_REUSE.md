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
| `src/store/jobs.ts` | [src/store/queue.ts](../src/store/queue.ts) | Leases, a token per claim, refunded attempts | Keyed by run. Run and job change together. Jobs that keep stopping workers end. A run can wait until a known time. Its stage checkpoints were used until Step 10 and then replaced by LangGraph. |
| `src/store/messages.ts` | [src/store/queue.ts](../src/store/queue.ts) | One row per ID, repeat count | The same ID with other content is refused. An event creates its run in the same transaction. Payloads are not encrypted. |
| `src/store/actions.ts` | [src/store/actions.ts](../src/store/actions.ts), [runner.ts](../src/actions/runner.ts) | Stable keys, request fingerprint, stored result | Week 2 repeated interrupted and failed actions. Here an unknown result is reconciled first, or waits for the owner (`DEC-06`). |
| `src/jobs/worker.ts` | [src/jobs/worker.ts](../src/jobs/worker.ts) | Lease renewal, fenced writes, backoff | No orders, pipelines or kill switch. A run can wait. No polling loop yet. The loop over stages was removed in Step 10. |

`src/jobs/transient.ts` was not needed: adapters say whether a request was applied, so nothing is guessed from error messages.

## Ported in Step 8

| Week 2 file | Here | Changed |
| --- | --- | --- |
| `src/discovery/untrusted.ts` | [src/context/untrusted.ts](../src/context/untrusted.ts) | The patterns look for what a prospect might try, such as a claimed approval or a new price. Text is no longer clipped inside a block. The flags are a signal; the policy gate decides. |

Week 2 has no scoped memory, so the rest of Step 8 is new.

## Adapted in Step 9

| Week 2 file | Here | Kept | Changed |
| --- | --- | --- | --- |
| `src/model/gateway.ts` | [gateway.ts](../src/model/gateway.ts), [http.ts](../src/model/http.ts) | Reserve before each attempt, retry and fallback rules, no redirects | Tools and tool results. Limits from the registry, for each agent and simulated day. The transport is separate. |
| `src/model/ledger.ts`, `ratelimit.ts` | [ledger.ts](../src/model/ledger.ts) | Known, reserved and estimated amounts stay apart. Limits survive a restart. | One table and one transaction for tokens, money and provider limits, instead of two databases. Agent, run and simulated day replace order and stage. |
| `src/model/structured.ts` | [structured.ts](../src/model/structured.ts), [proposals.ts](../src/model/proposals.ts) | Check, tell the model what is wrong, ask once more | The model sees the schema. An answer that was cut off is not repeated. |
| `src/model/errors.ts` | [errors.ts](../src/model/errors.ts) | One class for each cause | Split by whether trying later can help. The provider's words are kept out of messages. |
| `src/model/catalog.ts` | [registries/models.json](../registries/models.json) | Model, price and fallbacks as configuration | Part of the versioned registry, with the owner's approval |
| `test/fake-gateway.ts` | [mock-provider.ts](../test/support/mock-provider.ts) | A scripted local server | Tool calls |

**Left out:** the Codex, Claude Code and Antigravity clients, the metering proxy, the Anthropic format, and everything for the coding-agent sandbox. If Daniel approves a subscription instead of the free tier, only a `Transport` for it has to be added.

## Step 10

No code was copied. The executor is new and uses LangChain and LangGraph. The Week 2 repository was not changed.

## Adapted in Step 11

| Week 2 file | Here | Kept | Changed |
| --- | --- | --- | --- |
| `src/safety/kill-switch.ts` | [src/safety/kill-switch.ts](../src/safety/kill-switch.ts) | A stop in SQLite that survives a restart and that every process sees | Only a signed command of the owner ends it, and it must name the stop in force. The record is append-only. Environment settings, the stop of one run and listeners were left out: queue, ledgers and worker read the one record. |

The policy gate, the approvals and the owner desk are new.

## Deferred

| Week 2 component | Step | What must change first |
| --- | --- | --- |
| `SecretBox`, `src/secrets.ts` | First stored credential | Nothing is encrypted at rest yet. The key label names the Week 2 project and must change. |
| Tracing, `src/observability.ts` | 10 | Its audit is built from Week 2 orders. Use the pattern, not the code. |
| Factory contract v1, `src/contract/schemas.ts`, `src/http/auth.ts` | 15, 19 | The schemas fit. Week 2 is the server; Week 3 needs a client. |
| Relay and MCP, `src/relay/`, `src/mcp/` | 12, 19 | Waits for the operator contract (`BLK-01`). |

**Not reused:** the coding-agent runners, product repositories, deployment and examiner code, `@earendil-works/pi-coding-agent`, and any Week 2 credential or GitHub App.
