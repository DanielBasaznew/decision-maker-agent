# Policy gate, approvals and kill switch

Decides what an agent may do, before it does it. The 14 rules come from [registries/rules.json](../../registries/rules.json) and the limits from `owner.json`; the code only knows how to recognise each condition. No model takes part in a decision.

**No real service was used so far.** Everything here was tried with local services. The owner answers with [`npm run owner`](../endpoint/README.md#the-owners-channel); the demonstrations use a stand-in.

```mermaid
flowchart TB
  M["Model proposes a tool call"] --> F["Fixed checks<br/>agent, tool, form"]
  F --> D{"decide()<br/>every rule"}
  D -->|deny| X["Refused, with the rule<br/>and the reason"]
  D -->|hold| H["Run waits for a free place<br/>(LangGraph interrupt)"]
  D -->|approval| Q[("approvals<br/>one exact proposal")]
  Q --> W["Run waits for the owner<br/>(LangGraph interrupt)"]
  D -->|allow| L["ActionRunner<br/>action ledger"]
  O["Owner's adapter signs"] --> B{"OwnerBoundary<br/>signature, age, owner"}
  B -->|refused| LOG[("owner_commands")]
  B --> DESK["OwnerDesk<br/>once for each command"]
  DESK --> Q
  DESK --> KS[("kill_switch")]
  W -->|woken: asks again| D
  H -->|woken: asks again| D
  L --> A{"authorize()<br/>every rule again, in the<br/>transaction that marks the send"}
  A -->|no| X
  A -->|yes, uses the approval up| S["Service"]
  KS -.->|checked by claim, model call,<br/>every write of a run, and send| L
  classDef lg fill:#dfe8ff,stroke:#3559c7,color:#111
  class W,H lg
```

Blue is LangGraph. Everything else is ours.

| File | Purpose |
| --- | --- |
| [gate.ts](gate.ts) | `decide()` before a tool runs, `authorize()` right before a send, `refresh()` for expired and outdated requests |
| [decision.ts](decision.ts) | Applies all rules to one act and gives a decision with its reasons |
| [conditions.ts](conditions.ts) | How each of the 15 conditions is recognised, and from which records |
| [market.ts](market.ts) | The same rules for acts in a Sim Hours market, where prices and approvals come from [its own owner](../market/README.md). An agent is judged twice: when it uses a tool of the market, and before each act that follows from it |
| [offers.ts](offers.ts), [store/offers.ts](../store/offers.ts) | Which terms a customer's agreement refers to |
| [text.ts](text.ts) | What a message says: prices, discounts, claims, unknown wording |
| [boundary.ts](../owner/boundary.ts), [desk.ts](../owner/desk.ts) | Who is the owner, and what only they can do |
| [approvals.ts](../store/approvals.ts), [kill-switch.ts](../safety/kill-switch.ts) | The two records |
| [operator.ts](../operator.ts) | Puts it together. The only place that builds a runner or a gate, so there is no second way to a service |

## A decision

| Outcome | Meaning | Tier in the registry |
| --- | --- | --- |
| `deny` | Never like this, whoever approves it | `never` |
| `hold` | Waits until the condition ends. The owner is told | `never` with `hold_and_notify_owner` |
| `approval` | Waits for the owner's answer to exactly this proposal | `await_approval` |
| `allow` | May happen now. With `notify`, the owner is told | `act`, `act_and_notify` |

The strictest finding decides, and all findings are kept. A decision names each rule that spoke, why, the records it rests on, all rules that were checked, and the registry versions. It never repeats what a prospect or a model wrote. Real output for 15 situations: [decisions.json](../../evals/unit/step-11/decisions.json). For example, a pilot order while the only place is taken:

```json
{ "outcome": "hold",
  "findings": [
    { "rule": "agent:pilot", "outcome": "approval", "explanation": "submit_pilot_order needs the owner's approval in this agent's record" },
    { "rule": "RULE-05", "outcome": "approval", "explanation": "a pilot order needs the owner's approval" },
    { "rule": "RULE-13", "outcome": "hold", "explanation": "1 of 1 pilot places of delivery-harness are taken" } ],
  "checked": ["runtime", "RULE-05", "RULE-08", "RULE-09", "RULE-10", "RULE-11", "RULE-13"] }
```

**It fails closed.** A rule whose condition the code does not know, or cannot judge for that kind of act, stops the program at the start. An error during a check runs nothing. Before any rule, fixed checks compare the act with its run, its event, its identity and the registry's price and version. No registry entry can switch those off.

**Text.** The registry's own passages are taken out first. In what is left only a short courtesy or a plain question is harmless. A sentence about a product in the agent's own words is refused, and a sentence that no pattern understands goes to the owner. So the check is wrong on the strict side more often than on the loose one.

## An approval

1. The request stores the whole proposal and its SHA-256: act, content, recipient, service, agent, event, registry versions and the authority it needs.
2. The run waits. The owner's adapter signs a command that names the request **and** the hash, so a yes covers nothing the owner has not seen.
3. The command is checked for signature, owner, age (one hour) and form. Its ID counts once. Each attempt is logged, also a refused one.
4. The run is woken and the gate is asked again. **Nobody's answer travels through the LangGraph interrupt**: the gate reads the approval from the database.
5. Right before the send all rules are applied again and the approval is used up, in one transaction.

| What happens meanwhile | Result |
| --- | --- |
| No answer, or a yes that is not used, for `approval_valid_hours` | `expired`. The act needs a new request |
| Price, rules or another record behind it changes | `superseded`, and asked again if it is still allowed |
| Opt-out, taken place, withdrawn agreement, paused agent, kill switch | Refused or held, in spite of the yes |
| The owner says no | The agent is told, with the reason and without the owner's name. The same proposal is not asked again |
| Another run proposes the same act with other content | Refused while the first request is open |

**Clock.** 72 hours of business time (`DEC-11`), which is the market's virtual time while a session runs, and never the time of this computer. The first 72 hours are for the owner's answer, the second for the use of a yes. The clock only moves forward, so a late event cannot make an old yes valid again. Whatever the clock says, every rule is applied again right before the act.

## Contacts and offers

**RULE-07.** A reply is free when it is the first answer to one stored message of theirs, goes to whoever wrote it or to the team, and comes from a tool that the catalog marks with `replies`. `send_message`, the tool for outreach, is not marked, so marketing cannot pass as an answer. Everything else counts. The pause between two messages runs from our last one, a free reply included.

**News about an order** is exempt too (`DEC-18`), only for the tool that the catalog marks with `transactional`. The gate checks that the order is on record as placed by this customer, that its present state is the news, and that the text is exactly our phrase for it. The act is named after order and news, so each goes out once. An opt-out still stops it. It does not use up the limit, and a reminder keeps its distance to it.

**Phrases with a condition.** `only_after` in [messages.json](../../registries/messages.json) names what has to be on record first: a plain acceptance that nothing has put in doubt since and that has no order yet, or our report to the owner. Without it the message is refused, whoever approves it.

**RULE-14.** When a message with a price is sent, its terms are stored as an offer. A customer's agreement names a product version:

| The customer agreed to | The order states |
| --- | --- |
| The current version, and the last offer they had received states the same | The current price |
| An older version that was offered, accepted while the offer was valid | **The price of that offer** |
| An offer that had ended | Nothing yet. The yes is refused as an acceptance, and the agent answers with a new offer at the price of today, which the owner approves (`DEC-20`). The customer accepts that one. |
| An older offer without a validity on record | The price of that offer, and the owner is asked to review it |
| Another version than their last offer states | The price of the version they named, and the owner is asked to review it |
| Terms that no message on record has offered | Nothing. The order is refused |

Every order still needs the owner's approval (RULE-05), for exactly that content: the gate [makes the order again](order.ts) from the records and compares, also right before the send. An answer may ask a customer to accept "the offer as stated" only while they hold one, or when the same message states the price. An agent can repeat an offer that is still held as `{{OFFER-…}}`; `{{PRICE-…}}` is always the current price. An offer is valid for `offer_valid_days` from the authorized send, in business time (`DEC-13`). A later change of that number does not touch offers already made.

## The kill switch

- **Anybody who runs the operator can stop it. Only a signed command of the owner starts it again**, and it must name the stop in force, so an old command cannot end a new stop.
- While it is on, no job is claimed, no model is called, no run writes and nothing is sent. Running work is cut off and given back without losing an attempt.
- The `stop` of the simulation sets it too, and also ends its session for good.
- It is a row in the database, so every process sees it and a restart changes nothing. If it cannot be read, it counts as on.
- Status, open requests and notices can still be read. `lookUp` asks a service what became of an unclear act and sends nothing.
- An approval that arrives while it is on is kept, and checked again after the owner resumes.

A working process gave its run back 127 to 159 ms after the command in five measurements ([evidence](../../evals/unit/step-11/kill-switch.txt)). The owner's limit is 2 seconds.

## Framework and own code

| Part | From |
| --- | --- |
| Pausing a run inside a tool call and continuing there | LangGraph `interrupt` and its checkpoints, in our saver |
| Rules, approvals, owner's identity, kill switch, last check before a send | Ours |
| LangChain's human-in-the-loop middleware | Not used. It passes the answer through the resumed graph, which would make the graph state an authority |

## Limits

- **An opt-out that the agent overlooks** is found by English word patterns ([opt-out.ts](opt-out.ts)). It blocks the team until it is recorded, or until the owner says with `lift-opt-out` that the message was none. An unusual wording that neither the pattern nor the agent recognises is missed.
- **After the act is marked as being sent, nothing can call it back.** An opt-out or a stop in that moment comes too late for this one send.
- The text check uses English word patterns. It can refuse a harmless sentence: a discovery question of the real model with the words "without supervision" is denied under RULE-12. It could also miss a claim in unusual words, if the sentence still looked like a plain question or a courtesy.
- Of 40 harmless sentences an agent might write itself, 6 passed, 23 would wait for the owner and 11 would be refused. The phrases in [messages.json](../../registries/messages.json) are the way around it ([measured](../../evals/unit/step-14/README.md#how-often-a-harmless-message-waits)).
- A summary that an agent writes is not checked for truth.
- `refresh()` runs before each job and each command, and at least once a second while the endpoint runs.
- The key proves only that somebody could read the owner's key file. A stored event with the source `owner` is trusted too. The endpoint never uses that name.
- An approval's proposal is deleted when the prospect asks to be forgotten. A hash of its wording stays.
