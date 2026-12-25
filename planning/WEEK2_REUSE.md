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

## Ported in Step 12

| Week 2 file | Here | Kept | Changed |
| --- | --- | --- | --- |
| `src/relay/connection.ts`, `limits.ts` | [connection.ts](../src/relay/connection.ts), [limits.ts](../src/relay/limits.ts) | One session with its own sockets, a limit on opening it, rate limits, backoff | Only the client's name |
| `src/relay/items.ts` | [items.ts](../src/relay/items.ts) | The form of an item as seen in real traffic | Fields that were never seen are not read |
| `src/relay/worker.ts` | [worker.ts](../src/relay/worker.ts) | Store, acknowledge, handle, reply; polling is never held up; recovery | Moves messages only. An error of ours is tried again. |
| `src/store/messages.ts` | [inbox.ts](../src/store/inbox.ts), [reception.ts](../src/endpoint/reception.ts) | The first answer to a message is kept and sent again | No processing state, because every call is idempotent. Used by both transports. |
| `src/http/auth.ts`, `server.ts`, `replay.ts`, `src/mcp/server.ts` | [signature.ts](../src/endpoint/signature.ts), [front-door.ts](../src/endpoint/front-door.ts) | Signature over the exact bytes, before parsing | The five operator tools, one tolerance, no batches |
| `src/secrets.ts` | [secrets.ts](../src/secrets.ts) | AES-256-GCM | Own key label. The key is made on this machine. |
| `src/world/client.ts` | [client.ts](../src/world/client.ts), [market/wire.ts](../src/market/wire.ts) | Connecting to the world's tools, and reading the envelope of an answer | Written anew after its pattern. What a refusal, an outage and a lost answer mean is decided for each tool |
| `src/world/destination.ts` | [destination.ts](../src/world/destination.ts) | Where a token may be sent | One fixed host, and the expiry is part of the check |
| `test/fake-relay.ts` | [fake-relay.ts](../test/support/fake-relay.ts) | The simulated relay with outages and half-open connections | Deadlines of the operator contract |

`@modelcontextprotocol/sdk` 1.32.2 is the version of Week 2. `undici` is 6.29.2 instead of 6.21.2, which has published security problems. **Week 2 still uses the old one.**

## Used in Step 15, not copied

[factory.ts](../src/delivery/factory.ts) is a new client for Factory contract v1. The fields, errors and the meaning of a repeat were read in `src/contract/schemas.ts`, `src/services/orders.ts`, `src/http/{server,replay}.ts` and `src/mcp/server.ts` at `4d20e97`, and compared with the running code ([result](../evals/unit/step-15/week2-compatibility.json)). `demo/delivery/stand-in-harness.ts` imitates that behaviour. Week 2 and its model settings are unchanged.

## Deferred

| Week 2 component | Step | What must change first |
| --- | --- | --- |
| Tracing, `src/observability.ts` | 10 | Its audit is built from Week 2 orders. Use the pattern, not the code. |

**Not reused:** the coding-agent runners, product repositories, deployment and examiner code, `@earendil-works/pi-coding-agent`, and any Week 2 credential or GitHub App.
