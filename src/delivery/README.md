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
| Work | The harness | The owner adds the customer's documents. Code prepares the [report](report.ts): a recommendation, the changes in their order, and what OpenAPI requires apart from our advice. |
| Delivered | The harness says `live` | The owner released the report, named by its hash |
| Repeat | Never sent blindly, see below | The same row |

The owner's commands are `deliveries`, `report`, `document`, `release`, `decline` and `continue` (`npm run owner`).

## When nobody knows whether the order arrived

- **It is looked up, and never sent again by us.** If the harness knows it, everything goes on.
- If the harness says "unknown" for 6 minutes, the owner has to look: `settle <order> happened | did_not_happen | give_up`. Until then nothing is sent. "Unknown" is no proof, because how old a request may be is a setting of the harness (1 second to 1 hour), and it checks that before it stores the order.
- After `did_not_happen` the order goes out with the same `order_id`, `run_id` and `webhook-id`. Within one `run_id` the harness returns its first answer to a repeat, so a first copy that arrives late is still one order. That holds for the version we read (`4d20e97`) and while it keeps its database. We cannot see either from outside, so we do not rely on it without the owner.
- If the run has ended meanwhile, tracking goes on looking every 10 minutes. The owner sees the order under "has to look" and can settle it.
- A question about the status that gets no answer changes nothing.

## Try it

`npm run demo:delivery -- <new folder>` plays both ways offline with a scripted model and a stand-in for the harness: handover, rejected order, no free place, repeats, a lost answer and a killed process. `node demo/delivery/compatibility.ts <folder of Week 2>` compares that stand-in with the real front door on a temporary database, without building anything. Results: [evals/unit/step-15/](../../evals/unit/step-15/README.md).

## Limits

- **The harness cannot be ordered from yet.** Each order needs access to a world of Sim Hours, which only Sim Hours issues with a Factory run. Until then [program.ts](../program.ts) connects no access, no order is started, and the owner sees why.
- What the harness builds with a real model and a real world was not tested. With a scripted model and a stand-in for the world, an order went through a copy of the whole harness, from the door to the delivery: [evidence](../../evals/readiness/README.md#product-1-the-week-2-harness), made with `node demo/delivery/factory-lifecycle.ts <folder of Week 2> <new folder>`.
- A customer hears three things about an order: that it is placed, delivered, or has a problem. The last one is sent after the owner has the report under `notices`. That says nothing about whether the owner has read it.
- The customer's document reaches the owner by hand. Files in a message have no known form yet.
- The report covers the eight checks of the [demonstration](../../demo/openapi-audit/README.md), JSON only. What stands in another file, a callback or a webhook is listed as not checked, and a document without an operation is never called ready. It is the owner who judges what matters.
- A document that seems to hold a credential is refused and not stored, and so is a document beyond the number that the price covers.
- A pilot's place stays taken until the owner closes it, also after delivery.
