# The agent executor

Runs all five agents with the same code. Which agent, with which instructions, tools, context and limits, comes from the event and the registry. LangChain runs the loop of model and tools, LangGraph keeps the run's position, and everything that decides, sends or remembers is ours.

**Nothing here reaches a prospect.** The tools exist only as mocks ([demo/agents/](../../demo/agents/)), and the policy gate of Step 11 is missing. Its place is taken by `closedGate`, which lets an agent read and write our own records and refuses everything else.

```mermaid
flowchart TB
  EV["Event with a task"] --> Q
  subgraph OURS["Ours: SQLite, one file"]
    Q["Queue and lease<br/>jobs/worker.ts"]
    REG["Registries<br/>agent, rules, products"]
    CTX["Context and memory<br/>context/, memory/"]
    GW["Model gateway<br/>limits, ledger, checks"]
    CP[("Graph state<br/>saver.ts")]
    AL["Action ledger<br/>ActionRunner"]
    TR[("Trace")]
  end
  subgraph LG["LangGraph: one thread for each run"]
    direction TB
    subgraph LC["Node agent: LangChain createAgent"]
      M["Model turn"] --> T["Tool calls"]
      T --> M
    end
    LC --> R{"Node review<br/>claimed = happened?"}
    R -->|no, once| LC
    R -->|yes| E["Result"]
  end
  Q -->|start or resume| LG
  REG --> CTX
  CTX -->|built again for each turn| M
  M <--> GW
  GW <--> G["Gemini 3.5 Flash-Lite"]
  T --> GATE{"Tool gate<br/>closed until Step 11"}
  GATE -->|allow: read or record| CTX
  GATE -->|allow: act| AL
  GATE -.->|wait: interrupt| Q
  AL --> SV["Service adapters<br/>mocks until Step 12"]
  LG <-->|only under the lease| CP
  E --> Q
  LG --> TR
  classDef lc fill:#d5f0e3,stroke:#1b7f5c,color:#111
  classDef lg fill:#dfe8ff,stroke:#3559c7,color:#111
  classDef own fill:#fff3d6,stroke:#a87900,color:#111
  class M,T,LC lc
  class R,E,LG lg
  class Q,REG,CTX,GW,CP,AL,TR,GATE own
```

Green is LangChain, blue is LangGraph, yellow is ours.

| File | Purpose |
| --- | --- |
| [executor.ts](executor.ts) | Entry point. Gives the worker a workflow, checks the task, starts or continues the run |
| [agent-run.ts](agent-run.ts) | One agent at work: context, tools, limits, review, trace. Knows nothing about LangChain or LangGraph |
| [graph.ts](graph.ts) | All LangChain and LangGraph wiring, with the type casts it needs |
| [saver.ts](saver.ts) | LangGraph's checkpoints in our database, written only under the job's lease |
| [gate.ts](gate.ts) | Where the policy of Step 11 decides. `closedGate` until then |
| [tools.ts](tools.ts) | The three kinds of tool, and the check against the catalog |
| [trace.ts](trace.ts) | Exports a run's trace, joined with the model ledger |

## A run

1. The worker claims the job. The executor loads the registry, opens the agent's memory session and checks the trigger.
2. Before **each** model turn the lease and the turn limit are checked and the context is built again. So a price or opt-out that changed during a pause is seen.
3. The gateway asks the model and checks the form of every proposal.
4. Each tool call goes through [`AgentRun.useTool`](agent-run.ts), one after another in the model's order: lease, agent has the tool, form, gate, then the tool. No other path exists: the functions LangChain holds only throw.
5. The agent ends with `finish`. The review compares the acts it names with those that happened. One correction is allowed; what is still untrue is stored as `unconfirmed`.
6. The result, the end of the run and the deletion of the graph state are one transaction.

| Tool | Does | After a crash |
| --- | --- | --- |
| `read` | Looks up. Only the question is saved; the answer is read again for every turn | May run again |
| `record` | Changes our records in one transaction under the lease | May run again, so a repeat must change nothing |
| `act` | Describes an outside act. `ActionRunner` carries it out | Never sent twice after a clear result. An unclear one is looked up, or waits for the owner |

## When a run stops

| Cause | What happens |
| --- | --- |
| The gate says `wait` | LangGraph interrupt. The run is `waiting` until `queue.resume(waitFor)`. Then **the gate is asked again**; being woken is no approval |
| Provider quota or our own rate limit | `waiting` until a known moment of **real** time, stored with the job. Simulated time does not end it. No attempt is used and nobody asks meanwhile. After 30 such waits the run fails |
| Result of an act unknown and nothing to look up | `waiting` for the owner |
| Turn, token or context limit reached | `failed` at once, with the reason. Not tried again by itself |
| Provider down, or another passing error | Tried again with growing pauses, from the saved position. Then `failed` |
| Lease lost | The worker stops and writes nothing |
| Saved graph state damaged or forgotten | Discarded, and the run starts again from its event. If it has already sent something it is `failed` instead: the model might name the same act differently, and the ledger would not recognise it |

A failed run keeps its graph state, and `queue.redrive()` continues it.

## Limits for each run

- Turns, output tokens and tokens a day from the agent's record. In the last turn only `finish` is offered.
- 8 tool calls an answer, 12,000 bytes a read result (refused, not cut), 1 correction.
- The gateway tries a request 4 times. The worker gives the job its own number of attempts.

## What the graph state may hold

The messages of the run: what the model wrote, which tools it called, and short results. Never the instructions, the context, a price, an approval, or the text of a read. It is deleted when the run succeeds, and when somebody whose data the run may have used asks to be forgotten.

## For Step 11

- Implement [`ToolGate.decide`](gate.ts). It is asked before every execution, also after a pause or crash. Only an explicit `allow` runs a tool.
- Put the last check into `ActionRunner`'s `authorize`. It runs in the transaction that marks the act as in progress. Throw `NotAuthorizedError` to refuse.
- Tie an approval to the exact input of the call. The gate gets the same input again after the pause.
- Connect the kill switch to the job's signal. An aborted run stops before the next model call, tool or send.

## Two framework behaviours to know

- **`maxConcurrency: 1` loses tool calls** in LangGraph 1.8.2: only the first call of an answer runs, without an error. We do not set it and keep the order ourselves. A test covers this.
- LangGraph saves a finished call while the next one already starts. A kill in that moment repeats a read or a record.

Tracing to LangSmith is switched off in code, whatever the environment says.

## Try it

`npm run demo:agents -- <new folder>` runs five agents offline, with a pause for the owner, a killed process and a used-up quota, and writes traces. Results: [evals/unit/step-10/](../../evals/unit/step-10/). Recovery tests: [test/recovery/](../../test/recovery/).

## Limits of this version

- Tested with mock tools and services. No real service, no real approval.
- With the real model, three of five agents finished their task. See [MODEL_ACCESS.md](../../planning/MODEL_ACCESS.md).
- The mock tools take an act's key from the model (`purpose`). Two runs, or two calls of one run, that choose different names send twice. The real tools have to build the key from the business act (Step 12).
- One tool call at a time and one run per worker. Two runs about the same prospect can still overlap (Step 12).
- Traces hold names, counts and reasons, no text. To see what a model wrote, look at the ledger or at memory.
