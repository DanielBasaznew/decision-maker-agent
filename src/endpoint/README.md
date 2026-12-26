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

A tool only writes to our database and answers. The work is done by the loop.

| Tool | What it does | A repeat |
| --- | --- | --- |
| `describe` | Contract, name, version, models and products | |
| `start_session` | Ends the session before it, opens a new one with an empty business, and moves business time to `virtual_now` | First answer for this `run_id` |
| `deliver` | Stores the event, its work and the answer in one transaction. In the market it then waits for the work, up to 35 s before a deadline of 120 s, and never closer than 10 s | First answer for this `event_id` in this session |
| `status` | `stopped`, `working` when something is due or running, otherwise `idle` | |
| `stop` | Sets the kill switch before anything else, ends the session, waits up to 5 s for the current job, counts acts with an unclear result | First answer for this `stop_id` |

The operator contract names four results of `deliver` and does not define them. The published Factory contract has a tool of the same name and says that `deferred` means "accepted, will act later (for example, waiting for an approval)" and is not retried. We use them like this:

| Status | Meaning here |
| --- | --- |
| `handled` | Done, with a few words on how it ended. A `tick` only moves the time, which makes planned work due. |
| `accepted` | Stored, and our own work on it was still running when the call had to be answered |
| `deferred` | Stored, and something is still open that no work of ours will finish now: the owner of the market has not decided, the operator is stopped, the event cannot be read, an answer has to wait for another day, an act got no clear result, or the CRM did not take the stage or the opt-out |
| `ignored` | Not stored: no session is open, or this one is over |

`ack`, `usage`, `in_flight`, `memory_version`, `capabilities` and `repo_url` are optional and the contract does not say what they hold, so they are left out.

**Why `deliver` waits.** Sim Hours ends a phase as soon as its last event is answered, and the relay's documentation wants the work before the reply. Until [practice 3](../../evals/simhours/practice-3/README.md#why-p3-counted-as-wrong) we answered first, and a customer was judged before we had begun. Only the storing holds up the next call: a `stop`, a `status` or another event is answered meanwhile, and a stop ends the waiting. An answer that has gone out once never changes. **`handled` is never said about unfinished work**: not while the run is waiting or has failed, nor while an earlier request of the same customer is open.

## What is kept safe

- **Stored before acknowledged.** The relay does not offer an acknowledged message again, so after a restart we go on with what has no answer, and send answers that did not arrive.
- **Repeated events.** Sim Hours sends some events twice, the second time at a later `virtual_now`. The first answer is returned, no work is repeated, and business time goes on.
- **A dead connection.** An answer that the relay has not confirmed after 4 seconds goes out again over a new connection, until the relay has it. That is safe: the first one counts, and the relay calls the second a duplicate. The 35 seconds are there for this: in graded run 2 the network was gone for 12 and for 26 seconds, and [one answer](../../evals/simhours/graded-2/README.md) that had 10 seconds came too late. An acknowledgement that hangs holds up the work for 2 seconds at most.
- **Late calls.** A `start_session` after its deadline is refused, because it could end the session that replaced it. A late event is stored, and a late stop always counts.
- **Sessions share nothing.** Before a new one starts, the database is copied to `sessions/` in the state folder and the business tables are emptied. The kill switch, the owner's commands and the count of requests to the model provider stay.
- **Stopped stays stopped.** After `stop` the owner has to resume. Even then the stopped session does not go on; only a new one starts work.
- **The token of the world** is sealed in the database, deleted when the session ends, never logged and never sent. `start_session` records why an address cannot be used ([destination.ts](../world/destination.ts)): anything but `https` on the Sim Hours host under `/api/` is refused. A session without a usable token opens too, as the official check needs it to; the reason is logged as a warning and shown by `npm run owner -- status`.
- **Other secrets of a session** are not stored. The market also sends `inbound_secret` and `webhook_secret`, which the contract does not name.
- **An event decides nothing for the owner.** Its source is always `simhours`. `approval.decided` is stored and approves nothing.
- **Webhooks over the relay** are stored like events, once for each `webhook_id`, however often they are sent. We answer `{"received": true}`, and Sim Hours [took that](../../evals/simhours/practice-6/README.md#also-seen).

## The owner's channel

`npm run owner -- status`, `requests`, `notices`, `approve`, `reject`, `stop`, `resume`, `weekly` and more ([runbook](../../RUNBOOK.md)); without a command it lists them. It signs with `owner.key` in the state folder, which is made on first use and which only your user can read. **Whoever can read that file is the owner.** No agent, tool or event gets it. It works while the operator runs.

## Where the market fits

With `DMA_OPERATOR_MARKET=on` the [market desk](../market/README.md) reads the events and works with the tools of the session's world. With the switch off, events are stored, their form (never their content) is logged, and the owner is told once.

When a session opens with a usable token, the program asks its world for the list of tools and keeps the answer in `evidence/` of the state folder. It calls none of them. It asks up to ten times, because the token may not work at once. With `DMA_OPERATOR_CAPTURE=on` the program also keeps every call and begins no work at all ([runbook](../../RUNBOOK.md#only-record)).

## Limits

- One real session has come over the relay, [only recorded](../../evals/simhours/practice-1/README.md). In the [second](../../evals/simhours/practice-2/README.md) and [third](../../evals/simhours/practice-3/README.md) the [market desk](../market/README.md) worked. In the [fourth](../../evals/simhours/practice-4/README.md#was-a-deliver-late) and [fifth](../../evals/simhours/practice-5/README.md#was-a-deliver-late) `deliver` waited for the work, and no answer was late.
- After a crash, a message that the relay had just handed out comes again only after 30 seconds. A `status` or `describe` in that moment misses its 5 seconds.
- If our database fails three times during a call, the caller gets an error and may repeat it.
- The key that seals the token lies in the same folder. It protects copies of the database, not the machine.
- One endpoint for each state folder. A second one does not start.
- A stop does not call back what a service has already been sent.

`npm run demo:endpoint -- <new file>` runs the real program through 14 calls, a killed process and a stop. Result: [evals/contracts/operator-v1/](../../evals/contracts/operator-v1/).
