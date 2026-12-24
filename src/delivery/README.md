# Pilots and delivery

Turns an accepted offer into one approved order, hands it to whoever delivers the product, and follows it until it is over. **No real order has been placed**: the harness is not connected (see Limits).

```mermaid
flowchart TB
  A["accepted(): nothing missing<br/>sales.ts"] --> T["Tracking starts the pilot agent<br/>tracking.ts"]
  A -->|"a fact, the scope or terms are missing"| Q["The conversation agent asks,<br/>reminders follow"]
  T --> P["Pilot agent names the product"]
  P --> O["Runtime writes the order from the records<br/>policy/order.ts"]
  O --> G{"Policy gate:<br/>rules, free place"}
  G --> B["Owner approves exactly this order"]
  B --> R{"Gate again, order made again:<br/>still the same?"}
  R -->|"no"| G
  R -->|"yes"| L["Action ledger"]
  L --> F["factory-contract-v1<br/>Week 2 harness"]
  L --> M["manual-owner-review<br/>owner's queue"]
  F --> S["Status, every 6 business hours"]
  M --> S
  S --> C["Pilot agent tells the customer,<br/>in approved words"]
```

One agent, one gate and one ledger serve both products. The registry names the channel of a product, and a channel is an adapter with the interface in [channel.ts](channel.ts).

| Question | Answer |
| --- | --- |
| What is in an order | Customer, product and version, the agreed price, the scope in the customer's words, the day, and each needed fact with their answer. An agent chooses none of it. |
| What does the owner approve | The hash of that content. The desk shows it with the customer's whole message. |
| When is it checked | When it is proposed, after the approval, and right before the send. Any difference is a new question to the owner. |
| What makes it one order | The identity is the message with the agreement and the product. A second open pilot of the same customer and product is refused. |

## The two channels

| | [Factory contract v1](factory.ts) | [Owner's review](owner-review.ts) |
| --- | --- | --- |
| Product | The first: our Week 2 harness builds it | The second: an audit report |
| Order | `submit_order`, signed, only to this machine | A row in `reviews` |
| Work | The harness | The owner adds the customer's documents. Code prepares the [report](report.ts), which separates what OpenAPI requires from our advice. |
| Delivered | The harness says `live` | The owner released the report, named by its hash |
| Repeat | Never sent blindly, see below | The same row |

The owner's commands are `deliveries`, `report`, `document`, `release`, `decline` and `continue` (`npm run owner`).

## When nobody knows whether the order arrived

- **It is looked up, not sent again.** The harness recognises a repeated order only within one `run_id`, so we state no idempotency. Ours is always derived from the order, as a second safeguard.
- "Unknown order" counts only after 6 minutes. The harness refuses signatures older than 5 minutes, so a lost request can do nothing by then. Then it is sent once more.
- If the run has ended meanwhile, tracking goes on looking every 10 minutes. The owner sees the order under "has to look" and can settle it.
- A question about the status that gets no answer changes nothing.

## Try it

`npm run demo:delivery -- <new folder>` plays both ways offline with a scripted model and a stand-in for the harness: handover, rejected order, no free place, repeats, a lost answer and a killed process. `node demo/delivery/compatibility.ts <folder of Week 2>` compares that stand-in with the real front door on a temporary database, without building anything. Results: [evals/unit/step-15/](../../evals/unit/step-15/README.md).

## Limits

- **The harness cannot be ordered from yet.** Each order needs access to a world of Sim Hours, which only Sim Hours issues with a Factory run. Until then [program.ts](../program.ts) connects no access, no order is started, and the owner sees why.
- What the harness builds was not tested here. The check with Week 2 covers its door, its order service and its answers.
- News about an order counts as a message of ours. The pause between two messages (RULE-07) can delay it, and after the last allowed message it is not sent at all. The owner sees every state.
- The customer's document reaches the owner by hand. Files in a message have no known form yet.
- The report covers the eight checks of the [demonstration](../../demo/openapi-audit/README.md), JSON only. It is the owner who judges what matters.
- A pilot's place stays taken until the owner closes it, also after delivery.
