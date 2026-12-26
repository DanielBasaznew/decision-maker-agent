# Durable state

One SQLite file holds everything the operator must remember to continue after a crash. [The executor](../executor/README.md) runs agents on it. [The policy gate](../policy/README.md) decides what may be sent. [The endpoint](../endpoint/README.md) brings in the events. [The market desk](../market/README.md) holds the adapter for the services of a market.

| Table | Holds |
| --- | --- |
| `inbound_events` | Everything that starts work, once per `(source, event_id)`, with a count of repeats |
| `runs` | One unit of work per event, and its state |
| `jobs` | The queue. Each job is one turn at moving a run forward, with its lease and attempts |
| `agent_runs` | Which agent works on a run, and its result |
| `graph_checkpoints`, `graph_writes` | LangGraph's position in an unfinished run, with hashes. Deleted when the run succeeds |
| `trace_steps` | What each run did and why: names, counts and reasons, no text. Append-only |
| `retired_stage_checkpoints` | Progress recorded before Step 10. Nothing uses it |
| `action_ledger` | Every external effect we intend: messages, approval requests and pilot orders. Acts in a Sim Hours market have the kind `market` |
| `action_history` | Every change of an action, written in the same transaction |
| `memory_entries`, `memory_tombstones` | What we remember, and that something was forgotten. [CONTEXT.md](../../CONTEXT.md) explains both. |
| `prospect_controls` | Opt-outs and the owner's decisions to lift them. Append-only |
| `model_calls`, `model_blocks` | Every request to a model with its reservation, usage and cost, and models that are closed for now. [The gateway](../model/README.md) explains both. |
| `approvals` | Each proposal the owner was asked about, its hash, the answer and its use |
| `owner_commands` | Every command that claimed to come from the owner, also refused ones. Append-only |
| `kill_switch` | Every stop and every resume. Append-only |
| `closed_pilots` | Pilots whose place the owner has freed |
| `sessions` | Each simulation that opened a session, its time, and the sealed token of its world while it is open |
| `market_facts` | What is known about the market of the open session, emptied with it. [The market desk](../market/README.md) explains it. |
| `contract_answers` | The first answer to each `start_session`, `deliver` and `stop` |
| `endpoint_messages` | What arrived over a transport, stored before it was acknowledged, and our answer |
| `offers` | Prices that a message stated, as they were sent |
| `deliveries`, `delivery_history` | How each accepted order stands, as its channel last said, and every change of it. [Delivery](../delivery/README.md) explains the states. |
| `reviews` | Orders that the owner completes: the documents, the report and who released it |
| `sightings` | Which directory record belongs to which team, with one-way hashes of its name and domain |
| `pipeline`, `pipeline_history` | Where each team stands and why, and every change of it. [Discovery](../discovery/README.md) explains the stages. |
| `owner_notices` | What the owner was told without asking, once for each cause |
| `schedule_state`, `heartbeats` | Where the cycle began, which records were seen last, and each look at the goal. [The scheduler](../schedule/README.md) explains them. |
| `forecasts`, `owner_reports` | What the lead expected each week, what came, and the weekly report |
| `schema_migrations` | Which migrations were applied, and their hashes |

[queue.ts](queue.ts) owns the first three, [agent-runs.ts](agent-runs.ts) and [actions.ts](actions.ts) own theirs, [memory.ts](../memory/memory.ts) owns the memory tables, [ledger.ts](../model/ledger.ts) owns the model tables, and [worker.ts](../jobs/worker.ts) and [runner.ts](../actions/runner.ts) use them. Migrations are append-only: a changed one, or a database from newer code, is refused.

## A run

```mermaid
stateDiagram-v2
  [*] --> queued: event accepted
  queued --> running: claimed
  running --> queued: retry, worker stopped, or shutdown
  running --> waiting: needs the owner, or a quota that opens later
  waiting --> queued: settled
  waiting --> running: the known time has come
  running --> succeeded: work finished
  running --> failed: attempts used up, or trying again cannot help
  failed --> queued: redrive after the repair
```

- An event, its run and its first job are stored together. The same event again returns the first run. The same ID with other content is an error.
- A claim carries a fresh token and a time limit, which the worker renews while it works. Every write to the run checks the token in its own transaction, so a worker that was overtaken cannot change it. One thing is still accepted from such a worker: a clear answer from a service about the send it made, because that is a fact.
- Failures use up attempts, with a growing pause. A service that says when it takes messages again (`retryAfterMs`) uses up none: the run waits until then. A stopped worker does not, but after 11 stops the run fails, so one bad job cannot block the queue for ever.
- A failed run keeps its event, graph state and actions. Nothing deletes it. This is the lesson of interim Scenario C, where clearing failed rows would have deleted the only copy of approved orders.

- **Two clocks.** Events, runs, memory and actions carry business time, which is the `virtual_now` of the current session. It stands still until the session has said it. Jobs, leases, model quotas and the waiting times of a service use real time. A simulated week therefore ends no lease, refills no quota and proves nothing about a lost request.
- **Later, and one at a time.** A job can be given a business time before which it does not start. Two runs about the same prospect never work at once; a waiting one keeps nobody out.

## A workflow

The worker gives a workflow one run and its lease. The workflow keeps its own progress and may be started again at any time. What it returns is saved together with the end of the run. Agents use [the executor](../executor/README.md), whose progress is LangGraph's.

**What to send must be fixed before it is sent.** For agents the model's answer is saved before its tools run, so a repeat sends the same text. Different text for the same act is refused by the ledger as a conflict.

## An action

```mermaid
stateDiagram-v2
  [*] --> pending: intent stored
  pending --> in_progress: allowed, then sent
  in_progress --> succeeded: confirmed
  in_progress --> pending: certainly not applied
  in_progress --> failed: refused
  in_progress --> uncertain: timeout, lost answer or crash
  uncertain --> succeeded: found by lookup
  uncertain --> pending: lookup proves it was not applied
  uncertain --> in_progress: same key again, where the service recognises it
  uncertain --> needs_owner: no safe way to find out
  needs_owner --> succeeded: owner, it happened
  needs_owner --> pending: owner, it did not
  needs_owner --> failed: owner, give up
```

The action ID comes from its kind, scope and business key, and is also the idempotency key sent to the service. The same ID with other content, or through another service, is refused.

`ActionRunner` needs an `authorize` function and has no default. It runs before every send, in the transaction that marks the action as in progress. That is [`PolicyGate.authorize`](../policy/gate.ts). If a rule forbids repeating an act whose result is unknown, the act goes to the owner and is not called undone.

## What happens after a crash

| The process dies | Lookup | Idempotency keys only | Neither |
| --- | --- | --- | --- |
| Before the action is marked as in progress | Sent once | Sent once | Sent once |
| After that, before the request leaves | Lookup says no, then sent | Sent with the same key | Waits for the owner |
| After the service accepted it | Found, not sent again | Sent with the same key, applied once | Waits for the owner |
| After the result is stored | Not sent again | Not sent again | Not sent again |

"Not found" counts as proof only after the time the adapter states, because a slow request may still arrive. A key is repeated only while the service still remembers it.

If lookup stays unavailable until the attempts are used up, the run fails and the action stays `uncertain`. A redrive asks the service again.

## What is guaranteed

**Proven here**, with real files, separate processes and SIGKILL ([test/recovery/](../../test/recovery/)):

- An accepted event is not lost and starts one run.
- A job has one valid holder at a time.
- A completed action is never sent again.
- An unknown result is never treated as a failure, and never repeated blindly.

**Depends on the service.** SQLite cannot make an outside effect happen exactly once. That needs lookup or idempotency keys at the other side, and an adapter that describes them truthfully. Without either, we only promise not to send again after an unclear result. The owner decides. Our own services are local ones. The market's tools take a key, except `ask_person`, and [wire.ts](../market/wire.ts) says so.

**Limits**

- Leases use this machine's clock, and the file must be on a local disk. Several machines are not supported.
- SIGKILL was tested. Power loss was not; there we rely on SQLite's `synchronous = FULL`.
- `resolve()` needs a proof that only [the owner boundary](../owner/boundary.ts) can make.
- A caller that gives one business act two different keys gets two actions. The runtime builds the keys, and the gate refuses any other.
- Forgetting deletes memory entries only. Events and actions keep their payloads, so a tool must read what a prospect said from memory and not from the event. The graph state of runs that may have used it is deleted too.
- Payloads are not encrypted, except messages of the endpoint until they are answered. Only invented data belongs here.
- A new session empties the tables of the one before and leaves a copy in `sessions/`. The copies are never deleted by the program.
- [WorkLoop](../jobs/loop.ts) polls the queue while the endpoint runs. What starts by itself is decided by [the scheduler](../schedule/README.md).
