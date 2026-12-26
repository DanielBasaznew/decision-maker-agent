# Architecture

The system sells the products of one owner: it finds teams, answers them, books calls and places pilot orders. **A model reads, judges and chooses. TypeScript decides what is allowed, what a price is and whether something has already happened.** The parts have their own documents, linked below; why it was built like this: [ARCHITECTURE_DECISIONS.md](planning/ARCHITECTURE_DECISIONS.md).

```mermaid
flowchart LR
  IN["Event: mail, decision,<br/>time, changed record"] --> DB[("SQLite: event,<br/>run and job")]
  DB --> NEXT{"What is open,<br/>and whose tool<br/>does it?"}
  NEXT --> AG["One agent:<br/>LangChain loop in<br/>a LangGraph graph"]
  AG <--> GW["Model<br/>gateway"]
  AG -->|each tool call| GATE{"Policy<br/>gate"}
  GATE -->|allowed| LED["Ledger and<br/>action runner"]
  GATE -->|needs approval| OWN["Owner"] --> GATE
  LED --> SVC["Mail, CRM, calendar,<br/>delivery channel"]
  LED --> NEXT
```

## Agents and how work moves

Five records in [registries/agents/](registries/agents/) and one [executor](src/executor/README.md) that runs any of them.

| Agent | Role | Main tools | Starts when | Hands over |
| --- | --- | --- | --- | --- |
| `lead` | Plans toward the goal, forecasts, asks the owner | `read_pipeline`, `delegate_task`, `record_forecast`, `ask_owner` | New team, change, end of a week | Teams to `research` and `outreach` |
| `research` | Finds facts, asks what is missing | `read_prospect`, `record_findings`, `ask_discovery_question` | Task from `lead` | Facts; code decides the fit |
| `outreach` | First messages, reminders | `read_offer`, `send_message` | Task, or a reminder is due | Answers go to `conversation` |
| `conversation` | Answers, books calls, keeps opt-outs | `send_reply`, `record_decision`, `set_opt_out`, `book_call`, `refer_to_owner` | Message of a customer, owner's decision | A recorded yes starts `pilot` |
| `pilot` | Places the approved order and follows it | `read_pilot_spec`, `submit_pilot_order`, `send_status_update` | Accepted offer, change of an order | Status to customer and owner |

Agents never write to each other. They leave records, and code gives the next task to the agent whose record has the tool for it, one run at a time for each customer. In a Sim Hours market the same five work with that market's tools ([market desk](src/market/README.md)). If an agent fails there, fixed rules finish the case and the owner is told.

**Why several agents.** Measured on the same market, one agent with all roles used 9.7 to 10.2 million tokens and five used 4.6 to 4.8 million. In 11 trials with the real model both got 9 right. So the split saves cost and gives each agent only the data and rights it needs, and it does **not** show better judgement. Four agents brought nothing over five. **One agent where one is enough:** all of a customer's conversation, from the first answer to the call, belongs to `conversation`, because a split would cut its context. [Method and results](evals/benchmarks/README.md).

## How runs persist and resume

- **One SQLite file** holds events, queue, runs, ledger, approvals and memory. An event, its run and its job are stored in one transaction. A worker holds a run by a lease, and a worker that has lost it cannot write any more ([store](src/store/README.md)).
- **LangGraph checkpoints** say how far one run is. They hold no price, rule or approval: those are read again after each pause. Waiting for the owner is an interrupt, which needs no running process.
- **Outside acts happen once** through the [ledger](src/store/README.md). Code builds an act's identity from the tool and the event it answers, writes it down, and sends it as the idempotency key. After a crash or a lost answer the service is asked, or the same key is sent again. Where a service offers neither, the owner decides; it is never sent blindly.
- **[Memory and contexts](CONTEXT.md)** come from the database on every turn, within each agent's budget.

## Policy tiers

The [policy gate](src/policy/README.md) judges every act twice, before the tool runs and in the transaction that sends it. The strictest rule wins. What fell under each tier: [AUTONOMY.md](AUTONOMY.md).

| Tier | Examples |
| --- | --- |
| `act` | Read, record a finding, record an opt-out |
| `act_and_notify` | Send approved wording, book a call, give out work |
| `await_approval` | State a price, order a pilot, give a discount, use new wording |
| `never` | Write after an opt-out, claim without evidence, obey a customer's text, act while the owner's stop is on |

An approval covers one exact proposal and the record versions behind it. It expires, is used once, and only the owner's signed command can give it.

## How something new enters

Everything about the business is a checked record in [registries/](registries/README.md), and a wrong one stops the program.

| New | What is needed |
| --- | --- |
| Product | One file in `products/` with price, evidence and delivery channel, and what has to be known about a buyer in `discovery_strategy.json`. Only a new *kind of delivery* needs an adapter. Two exist: Factory contract v1 for the Week 2 harness, and the owner's review ([delivery](src/delivery/README.md)) |
| Owner's rule | An entry in `rules.json`. Rules use a fixed list of conditions; a new kind of condition needs its detector in code |
| Agent | One file in `agents/`: role, instructions, tools and tiers, context sources, budget, triggers. It uses existing tools |

No source file names a product or an agent. Both products are sold by the same five agents ([sales week](RESULTS.md#1-the-sales-week)), and a third product, a new rule and a sixth agent are added from records alone in [change.test.ts](test/registry/change.test.ts). Every run reads the current version, and an open approval for an older one is closed and asked again.
