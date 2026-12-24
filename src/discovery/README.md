# Discovery and qualification

Finds teams, learns whether a registered product can help them, and says which may be written to. **It sends no message and places no order.** The directories are invented until the form of a real one has been seen.

```mermaid
flowchart TB
  D["Listing of a directory"] --> I["Who is it about?<br/>intake.ts, identity.ts"]
  I -->|"half a match"| O["Owner decides"]
  I -->|"opted out or forgotten"| X["Closed, not stored"]
  I --> P["Plan: goal, orders, free places, fit<br/>discovery.ts"]
  P --> L["Lead agent gives teams to research"]
  L --> R["Research agent reads the texts<br/>and quotes what they state"]
  R --> C["Quotes are checked<br/>quotes.ts"]
  C --> F["Code compares the facts with the criteria<br/>assess.ts"]
  F --> Q["Qualified: ready for Step 14"]
  F --> N["Insufficient or rejected, with the reasons"]
  M["A message of the team<br/>(read by the agent that answers it)"] --> C
```

| Question | Who decides |
| --- | --- |
| What has to be known, and which answer fits | [discovery_strategy.json](../../registries/discovery_strategy.json), which quotes each criterion of the product records and which the owner approved (`DEC-14`). |
| What a text says | The research agent, for each fact with the words that show it |
| Whether that is really written there | Code: the text belongs to this team, the quote stands in it word for word, and it states the number |
| Whether the team fits, and which product is best | Code, from the current facts. A required criterion that is known not to fit rejects a product; a preferred one, such as the team size, never does. Among products that fit, the preferred profile counts first, then how much of what an offer needs is known to fit, then the owner's `first_choice` with a free place. |
| Who is researched first | Code: teams that answered, then those with signals for the product that lacks most pilots and qualified teams and has a free place |

## Rules

- **Nothing is merged on half a match.** Only the same record, or the same domain with the same name, is the same team. Otherwise it is a possible duplicate, and nobody works on it until the owner says `same` or `different`.
- **Every conclusion is worked out again** from the current entries, orders and records. `pipeline_history` records each change of stage and is read by nobody who decides.
- **Research reads directories. The agent that answers a message records what it states**, so nobody reads the same message twice.
- **A range or an unsure sentence ("maybe", "we might") shows nothing**, also when the quote leaves the doubt out.
- **A task is named after the team, its texts and the list of facts.** Giving the same work twice starts nothing. A new text makes new work.
- **What the team says itself outweighs a directory.** Two answers of equal weight that lead to different results are a conflict, until a later message settles it.
- **Nothing is learned from a text that gives instructions or claims an approval.** The owner is told to look.
- **An opt-out of the team, or a request to forget it, closes it.** New listings of that record are not stored.
- The lead sees IDs, counts and reasons, and never what a team wrote. Research sees one team and no other.
- Step 14 writes only to teams that `readyForOutreach()` returns.

What only the owner knows is asked with `ask_owner`, in the words of the strategy. The owner sees all of it with `npm run owner -- pipeline` and answers with `answer` and `duplicate`.

## Try it

`npm run demo:discovery -- <new folder>` runs an [invented market](../../demo/discovery/market.ts) with traps offline: rejection, too little evidence, two products, duplicates, an opt-out, an injection and a contradiction. What a careful reader finds was written down apart from what the agents see. Results: [evals/unit/step-13/](../../evals/unit/step-13/).

## The comparison of one agent with several (prepared, not run)

For Step 18. Both sides use the invented market, its [score](../../demo/discovery/market.ts), the same model, tools, limits and code. Only registry records differ: [`singleAgentRegistry()`](../../demo/discovery/setup.ts) gives the lead everything the research agent has, with the same daily tokens (one less) and the sum of both context budgets.

1. Fix the commit, the model and the number of requests before the first run. Run each side three times, in turns.
2. Compare right decisions, correct, wrong and missed facts, requests, tokens and time. Report every run, also failed ones.
3. With a script in place of the model both sides give the same result. That only shows that both work.

## Limits

- Code cannot tell whether a quote really means yes or no, or whether a number is about engineers. A wrong reading with a genuine quote is stored, as `inferred` when it comes from a directory.
- A fact that the model misses stays unknown. If it would rule a product out, that product can be recommended until the fact is asked, which has to happen before an offer. The [live check](../../evals/unit/step-13/README.md) shows such a case.
- The search for instructions uses English patterns. It can miss one, and an innocent sentence can look like one. The policy gate does not depend on it.
- Two records of one company under different names and domains are not recognised.
- One planning task a day follows new listings. A heartbeat, and planning again when research is done, come in Step 16. Booked calls are not counted before Step 14.
- Asking a prospect a discovery question means writing to them, so `ask_discovery_question` belongs to Step 14.
