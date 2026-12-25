# Operator endpoint

What Sim Hours talks to: the five tools of [operator contract v1](../../planning/OPERATOR_CONTRACT.md), over the relay or over signed HTTPS. **Registered over the relay, and it [passed the official check](../../planning/OPERATOR_CONTRACT.md#the-official-check-2026-12-24): healthy, and all 10 rules.**

```mermaid
flowchart LR
  SH["Sim Hours"] <-->|relay: we connect out| RW["relay/worker.ts"]
  SH -->|https, signed| FD["front-door.ts"]
  RW --> RC["reception.ts<br/>store, then answer"]
  FD --> RC
  RC --> EP["endpoint.ts<br/>five tools"]
  EP --> DB[("SQLite<br/>session, event, first answer")]
  DB --> WL["Work loop"]
  WL --> MK["Market event"] -->|reader for its kind| MS["Message of a prospect"] --> AG["Agent"]
  AG --> PG["Policy gate"] --> AR["ActionRunner and ledger"] --> LS["Local services"]
  OW["npm run owner"] -->|signed command| DB
```

## The five tools

A tool only writes to our database and answers. The work is done afterwards by the loop.

| Tool | What it does | A repeat |
| --- | --- | --- |
| `describe` | Contract, name, version, models and products | |
| `start_session` | Ends the session before it, opens a new one with an empty business, and moves business time to `virtual_now` | First answer for this `run_id` |
| `deliver` | Stores the event, its work and the answer in one transaction | First answer for this `event_id` in this session |
| `status` | `stopped`, `working` when something is due or running, otherwise `idle` | |
| `stop` | Sets the kill switch before anything else, ends the session, waits up to 5 s for the current job, counts acts with an unclear result | First answer for this `stop_id` |

The contract names four results of `deliver` and does not define them. We use them like this:

| Status | Meaning here |
| --- | --- |
| `handled` | Done. A `tick` only moves the time, which makes planned work due. |
| `accepted` | Stored, and work is queued |
| `deferred` | Stored. Nothing works on it now: the operator is stopped, or cannot read this kind yet |
| `ignored` | Not stored: no session is open, or this one is over |

`ack`, `usage`, `in_flight`, `memory_version`, `capabilities` and `repo_url` are optional and the contract does not say what they hold, so they are left out.

## What is kept safe

- **Stored before acknowledged.** The relay does not offer an acknowledged message again, so after a restart we go on with what has no answer, and send answers that did not arrive.
- **Late calls.** A `start_session` after its deadline is refused, because it could end the session that replaced it. A late event is stored, and a late stop always counts.
- **Sessions share nothing.** Before a new one starts, the database is copied to `sessions/` in the state folder and the business tables are emptied. The kill switch, the owner's commands and the count of requests to the model provider stay.
- **Stopped stays stopped.** After `stop` the owner has to resume. Even then the stopped session does not go on; only a new one starts work.
- **The token of the world** is sealed in the database, deleted when the session ends, never logged and never sent. `start_session` records why an address cannot be used ([destination.ts](../world/destination.ts)): anything but `https` on the Sim Hours host under `/api/` is refused. A session without a usable token opens too, as the official check needs it to; the reason is logged as a warning and shown by `npm run owner -- status`.
- **Other secrets of a session** are not stored. The market also sends `inbound_secret` and `webhook_secret`, which the contract does not name.
- **An event decides nothing for the owner.** Its source is always `simhours`. `approval.decided` is stored and approves nothing.

## The owner's channel

`npm run owner -- status`, `requests`, `notices`, `approve`, `reject`, `stop`, `resume`, `weekly` and more ([runbook](../../RUNBOOK.md)); without a command it lists them. It signs with `owner.key` in the state folder, which is made on first use and which only your user can read. **Whoever can read that file is the owner.** No agent, tool or event gets it. It works while the operator runs.

## Where the real market will fit

| Boundary | Now | Later |
| --- | --- | --- |
| [`EventReader`](../jobs/market.ts): payload of one kind of event to a prospect's message | None in the program. The tests use an invented form. An event that nobody can read is stored, its form (never its content) is logged, and the owner is told once. | One for each kind, once real payloads have been seen. `RunQueue.resume("reader:<kind>")` then releases the stored events. |
| [`Services`](../services/local.ts): mail, calendar, approvals | Local services with their own records | A [`WorldService`](../world/client.ts) with one `WorldToolBinding` for each tool, which states only what that tool guarantees |
| Pipeline | Our own database | The same, plus an adapter if the market keeps one |
| Models | The gateway's transport, only with `DMA_OPERATOR_MODEL=on` and the owner's approval | The same |

A call invitation will be a message through the calendar service, so every rule about messages covers it and the ledger needs no new kind for it.

When a session opens with a usable token, the program asks its world for the list of tools and keeps the answer in `evidence/` of the state folder. It calls none of them. It asks up to ten times, because the token may not work at once. With `DMA_OPERATOR_CAPTURE=on` the program also keeps every call and begins no work at all ([runbook](../../RUNBOOK.md#first-practice-session-only-record)).

## Limits

- One real session has come over the relay, [only recorded](../../evals/simhours/practice-1/README.md). No agent has worked in one yet.
- A repeated event with a later `virtual_now` gets its first answer and does not move business time. The next new event does.
- After a crash, a message that the relay had just handed out comes again only after 30 seconds. A `status` or `describe` in that moment misses its 5 seconds.
- If our database fails three times during a call, the caller gets an error and may repeat it.
- The key that seals the token lies in the same folder. It protects copies of the database, not the machine.
- One endpoint for each state folder. A second one does not start.
- A stop does not call back what a service has already been sent.

`npm run demo:endpoint -- <new file>` runs the real program through 14 calls, a killed process and a stop. Result: [evals/contracts/operator-v1/](../../evals/contracts/operator-v1/).
