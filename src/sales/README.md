# Outreach and conversations

Writes the first message, answers replies, reminds, books calls and records what a team decided. **It places no order.** An accepted offer goes to [the pilot agent](../delivery/README.md). The market's own tools are unknown, so mail and calendar are [local services](../services/local.ts).

```mermaid
flowchart TB
  P["Plan: teams that may be written to<br/>sales.ts"] --> O["Outreach agent chooses a template,<br/>an observation, a claim and a question"]
  O --> W["Runtime writes the text<br/>from the records"]
  W --> G{"Policy gate"}
  G -->|"no answer after the pause"| F["Reminder: follow-up.ts"] --> O
  G --> M["They answer"]
  M --> C["Conversation agent"]
  C --> A{"Do they accept?<br/>acceptance.ts"}
  A -->|"plain yes to an offer they hold"| R["accepted(): ready for the pilot,<br/>or what is still missing"]
  A -->|"interest, a condition, unclear"| Q["Ask with SAY-how-to-accept"]
  C -->|"price, exception"| B["Owner decides"]
```

| Question | Who decides |
| --- | --- |
| Whom may we write to first | Code: `whyNoOutreach()`, from `readyForOutreach()`, the contact state and the limits. A team that cannot be judged yet gets one question instead. |
| What a first message says | The agent chooses; the text comes from [messages.json](../../registries/messages.json), the registries and the quoted finding. It writes no sentence of its own. |
| What an answer says | The agent, with references to registry passages. Own sentences are read by the [gate](../policy/README.md). |
| Which question comes next | Facts an offer needs, first those that could rule the product out. An answer asks for at most three, and never for one they have told us. |
| Whether they accepted | Code, from their own words. The agent only points at the sentence. |
| Which terms they accepted | The offer they had received before that message, at its recorded price |

## Rules

- **Interest is no acceptance.** A yes counts only as a plain statement about the offer, while an offer is on record. Every other word of that sentence and every other sentence of the message has to be known as harmless, and quoted or forwarded text is not theirs. Otherwise nothing is recorded as accepted and the agent asks. The same yes twice counts once.
- **A doubt in a later message stops the order**, also after the owner has approved it, until they accept plainly again.
- An acceptance is ready for the pilot when its terms are on record, the scope is known and no needed fact is missing. Otherwise `accepted()` says what is missing. An offer that has ended cannot be accepted. They get a new one at the registered price, which the owner approves like every price (DEC-20). The owner still approves every order.
- **Several messages of one person get one answer.** The newest task covers every earlier one that has not acted yet, also one that a limit paused, and its context marks each message to answer. A task that waits for the owner is not covered. Decisions, facts and promises name the message they stand in. Another person, or a message that arrives later, gets an answer of its own.
- When the owner does not decide in time, the agent sends nothing in place of the answer, and the owner is told that the customer waits.
- After an unanswered message one reminder and one last message may follow, at the pause of the owner's limits. A reminder is prepared by the runtime, and dropped if they answered, declined, opted out or booked a call. It is also dropped when their last message says that this is not for them, or when we told them that we do not fit, even if the agent recorded no decision. The same text is never sent twice.
- A no closes the talk. Nobody writes again unless they do.
- A call needs a day and a time that stand in their message, in UTC. Whether it counts toward the goal is worked out from what they said about their role.
- Promises of both sides are commitments with a due date, and stay in every context until they are kept or withdrawn.
- When the owner says no, the agent gets the reason without the owner's name.
- **Approved words are whole sentences.** What an agent writes around a reference in the same sentence is left out, and refused when it holds a negation, a condition or a number ([wording.ts](../messages/wording.ts)).
- A message that seems to give our agents orders is reported to the owner by the runtime, whatever the agent does.

## Try it

`npm run demo:sales -- <new folder>` plays invented conversations offline: an agreed pilot, a rejection, a price change with one offer still held and one expired, a refused discount, hidden instructions and silence. Results, measurements and what the real model did: [evals/unit/step-14/](../../evals/unit/step-14/README.md).

## Limits

- The acceptance check uses English patterns and can be wrong in both directions ([measured](../../evals/unit/step-16/README.md#telling-a-yes-from-anything-else)). It now rather asks once too often. The owner sees the whole message, and what they wrote since, with every order.
- Own sentences of an agent wait for the owner every time.
- "Write to me next month" is recorded, but the reminder still follows the normal pause.
- A time in another zone than UTC is asked again.
- Two answers that both wait for the owner are not joined, so a customer can get the same price twice.
- When they name a colleague, no conversation with that person is started.
