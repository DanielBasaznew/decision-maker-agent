# Durable state

One SQLite file holds everything the operator must remember to continue after a crash. The agents, the policy gate and the real service adapters are not built yet: this is the layer they will run on.

| Table | Holds |
| --- | --- |
| `inbound_events` | Everything that starts work, once per `(source, event_id)`, with a count of repeats |
| `runs` | One unit of work per event, and its state |
| `jobs` | The queue. Each job is one turn at moving a run forward, with its lease and attempts |
| `checkpoints` | The output of each finished stage. Append-only |
| `action_ledger` | Every external effect we intend: messages, approval requests and pilot orders |
| `action_history` | Every change of an action, written in the same transaction |
| `memory_entries`, `memory_tombstones` | What we remember, and that something was forgotten. [CONTEXT.md](../../CONTEXT.md) explains both. |
| `prospect_controls` | Opt-outs and the owner's decisions to lift them. Append-only |
| `model_calls`, `model_blocks` | Every request to a model with its reservation, usage and cost, and models that are closed for now. [The gateway](../model/README.md) explains both. |
| `schema_migrations` | Which migrations were applied, and their hashes |

[queue.ts](queue.ts) owns the first three, [checkpoints.ts](checkpoints.ts) and [actions.ts](actions.ts) own theirs, [memory.ts](../memory/memory.ts) owns the memory tables, [ledger.ts](../model/ledger.ts) owns the model tables, and [worker.ts](../jobs/worker.ts) and [runner.ts](../actions/runner.ts) use them. Migrations are append-only: a changed one, or a database from newer code, is refused.

## A run

```mermaid
stateDiagram-v2
  [*] --> queued: event accepted
  queued --> running: claimed
  running --> queued: retry, worker stopped, or shutdown
  running --> waiting: only the owner can settle it
  waiting --> queued: settled
  running --> succeeded: last stage finished
  running --> failed: attempts used up, or trying again cannot help
  failed --> queued: redrive after the repair
```

- An event, its run and its first job are stored together. The same event again returns the first run. The same ID with other content is an error.
- A claim carries a fresh token and a time limit, which the worker renews while it works. Every write to the run checks the token in its own transaction, so a worker that was overtaken cannot change it. One thing is still accepted from such a worker: a clear answer from a service about the send it made, because that is a fact.
- Failures use up attempts, with a growing pause. A stopped worker does not, but after 11 stops the run fails, so one bad job cannot block the queue for ever.
- A failed run keeps its event, checkpoints and actions. Nothing deletes it. This is the lesson of interim Scenario C, where clearing failed rows would have deleted the only copy of approved orders.

## A stage

A finished stage is not repeated. An interrupted one starts again from its beginning. Its local changes go in `commit`, which is saved together with the checkpoint.

**Decide in one stage and send in the next.** The text to send is then fixed by a checkpoint. If one stage did both, a repeat could write a different text, and the ledger would refuse it as a conflict.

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

`ActionRunner` needs an `authorize` function and has no default. It runs before every send, in the transaction that marks the action as in progress. The policy gate (Step 11) goes there.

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

**Depends on the service.** SQLite cannot make an outside effect happen exactly once. That needs lookup or idempotency keys at the other side, and an adapter that describes them truthfully. Without either, we only promise not to send again after an unclear result. The owner decides. The mock services are ours: no real service has been tested.

**Limits**

- Leases use this machine's clock, and the file must be on a local disk. Several machines are not supported.
- SIGKILL was tested. Power loss was not; there we rely on SQLite's `synchronous = FULL`.
- A caller that gives one business act two different keys gets two actions.
- Anyone who can call `resolve()` can settle an action. Checking that it is the owner is part of Step 11.
- Forgetting deletes memory entries only. Events, checkpoints and actions keep their payloads, so a stage must read what a prospect said from memory and not from the event.
- Payloads are not encrypted. Only invented data belongs here.
- Nothing polls the queue yet. `Worker.runNext()` handles one job; the scheduler is Step 16.
