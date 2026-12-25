# Context and memory

> **Status:** memory, permissions, context assembly, budgets and compaction are built and tested with invented data ([test/memory/](test/memory/), [test/context/](test/context/)). Since Step 10 [the executor](src/executor/README.md) builds a context before each model turn. Section 7 says which part of the approved discovery design is built.

Three rules explain the rest:

1. **Each fact has one home.** Everything else is read from there when it is needed, or is a copy that nothing reads back.
2. **The registry decides, not the code.** One assembler and one permission check serve all five agents. Their records make them different.
3. **What must be known is never cut.** If it does not fit, there is no context and somebody has to act.

## 1. Where each shared fact lives

| Fact | Its one home | Who changes it |
| --- | --- | --- |
| Goal, limits, approval rights | `registries/owner.json` | Owner |
| Rules and their outcomes | `registries/rules.json` (`RULES.md` is generated) | Owner |
| Product facts, prices, evidence, capacity | `registries/products/<id>.json` (`OFFER.md` is generated) | Owner |
| Agents: instructions, tools, recipe, budget, memory access | `registries/agents/<id>.json` | Owner |
| What a prospect said, what a directory says, and what we concluded | SQLite `memory_entries`, scope `prospect` | `research`, `conversation`. The runtime copies messages and directory records. |
| Where a team stands, and why | `pipeline`, worked out from the entries, actions and records above | [Code only](src/discovery/README.md) |
| Promises, pilot specifications, risks | `memory_entries`, scope `operational` | `lead`, `outreach`, `conversation`, `pilot` |
| Owner's answers, style notes, lessons | `memory_entries`, scope `business` | `lead`. Answers and style notes need an event from the owner. |
| Who must not be contacted | `prospect_controls` | Set by `conversation`, lifted only by the owner |
| What we sent, requested or ordered, and the result | `action_ledger` | The action runner only |
| How an accepted order stands | `deliveries` | [Tracking](src/delivery/README.md), from what the channel says |
| What has to be known about a team, and which answer fits | `registries/discovery_strategy.json` | Owner |
| Message templates and phrases | `registries/messages.json` | Owner |
| Model requests, usage and cost | `model_calls` | The model gateway only |
| Results and traces of agent runs | `agent_runs`, `trace_steps` | The executor only |
| Approval decisions; kill switch | `approvals`; `kill_switch` | The owner's signed commands |

Memory has no kind of entry for a price, rule, product claim or permission. Business memory also refuses dollar amounts and the ID of any known prospect. A sent message is not copied into memory: a conversation is put together from received messages (memory) and sent ones (ledger).

## 2. Records and files

SQLite is the only place that is written. After each change, the files are made again from it.

```text
<state directory>/memory/          made from SQLite, ignored by Git
  prospect/<prospect>.md           opt-out, facts, conversation, replaced facts, tombstones
  operational/<prospect>.md        promises, specifications, and the state of each action
  operational/general.md           work that concerns no single prospect
  business/general.md              registry versions in force, owner's answers, lessons
memory/week-N/                     snapshot: the same files and manifest.json
```

- **An entry** has an ID, a version, a scope, a prospect and perhaps a person, a kind, a key, a checked value, its source with the source's time, the author, the time it was recorded, `confirmed` or `inferred`, its status, and the entry that replaced it. [schema.ts](src/memory/schema.ts) defines the kinds.
- **A source must exist.** It is an event, an action, a run or another entry. Only an event or an action can make something `confirmed`. A message from one prospect cannot support a fact about another.
- **What a prospect said** is copied from the stored event by the runtime. No agent can write it.
- **The same database and registry give the same bytes.** [`syncMemoryFiles`](src/memory/files.ts) repairs files that are missing, edited or out of date, for example after a crash between the database and the files. A file that should not be there is removed.
- **A snapshot** names its run, the registry versions and the hash of each file. Repeating the export changes nothing. A different snapshot under the same week is refused.

## 3. Replacing and forgetting

**Replacing.** A new value must name the entry it replaces. The old one stays with its source and is marked as replaced, and contexts show only the current one. Without a name, the write is refused, so nothing is overwritten by accident. Two contradicting answers can be kept side by side on purpose; every context then marks both as conflicting. A repeated write returns the first result.

**Forgetting** can cover single entries, one person or a whole team. The request must be a stored event from that prospect or from the owner. People can ask for their own data and for facts about nobody in particular. A colleague's data, or the whole team, needs an event of the owner. An opt-out is easier: anybody in a team can opt out a colleague or the team.

- Entries are deleted, not marked: all versions, everything learned from them, and the message they came from.
- A tombstone keeps the entry's ID, a one-way hash of its identity, who it was about, the time and the request. It never holds the content.
- An event from before the request cannot bring the content back, also under another key. A later message can.
- Contexts, files and shortened conversations are made from the database each time, so there is no old copy of them to clean up. [`isCurrent`](src/context/assemble.ts) says whether a context that was kept is still valid.
- What the owner was asked to approve for this prospect is deleted, and an open request ends.
- The opt-out stays. Forgetting somebody must not make them contactable again.
- An event from that person counts as their message even if nobody recorded it as one. What was learned from it goes too.
- Forgetting may run inside a larger transaction. Files and database log are cleaned once that is committed.
- The result counts the open promises that were deleted, so the owner can be told.

**What forgetting does not reach**

- The event log and action ledger keep the original payloads, because recovery needs them. So does any snapshot or backup made earlier. The graph state and results of runs about this prospect are deleted, and traces hold no text. Forgotten entries are not read again from there.
- This is therefore **not secure erasure**. A test shows that deleted entries leave no readable bytes in the database file and its log when the content exists only in memory. Nothing is claimed about disks, backups or file system copies.
- Forgetting one entry does not find the same content in other messages, in our own sent text, or in what a colleague said. Forgetting the team covers all of those.

## 4. The five contexts

Every context starts with the agent's role, the full text of its rules, and its task. Then come the sources of its recipe, in the order of its record.

| Agent | Sources from its recipe | Reads | Writes | Budget | Measured | Kept out |
| --- | --- | --- | --- | ---: | ---: | --- |
| `lead` | Goal, other rules, pipeline counts, approval requests, open risks, owner's answers, questions for the owner | operational, business | operational, business | 6,000 | 1,384 | Conversations and profiles. Prospects appear as counts, and in the plan as IDs with reasons. |
| `research` | Texts about the team, profile, open questions, product fit, discovery strategy, opt-out | prospect | prospect | 5,000 | 2,391 | Prices, promises, our orders |
| `outreach` | Profile, offer with evidence, message options, opt-out, style notes | prospect, business | operational | 4,500 | 2,477 | Prices, the conversation, promises |
| `conversation` | Conversation, promises, profile, opt-out, offer, prices, other rules, discovery strategy, owner's answers | all | prospect, operational | 9,000 | 4,150 | Pipeline counts, orders |
| `pilot` | Specification, promises, delivery channel, prices, approval requests, order status, opt-out | operational | operational | 3,500 | 1,753 | Conversation and profile |

Budget and measured size are **estimated** tokens. The sizes are for one product and a short invented conversation: [contexts/](evals/unit/step-15/contexts/). No agent sees another prospect, internal logs or secrets.

**Permissions.** An agent reaches memory only through an [`AgentSession`](src/memory/session.ts), which the runtime opens for one agent and one prospect. Both are private fields that no call can change, and the input for a write has no field for author, scope or prospect. What it may read or write comes from its record. The recipe alone gives no access: asking for promises without the scope `operational` fails.

- Only the lead, when it works on the business as a whole, can read operational entries of all prospects. Its context uses this for open risks. Everything else about prospects reaches it as counts, or as an ID with a stage and a reason, never as text of a prospect.
- The session protects against mistakes and against a model's output. It is not a barrier against other code in the same process.

**Untrusted text.** Whatever may repeat a prospect's words stands inside a `<<DATA …>>` block, and markers inside the text are defused. Rules, prices and product facts are read from the registry and stand outside. Text in memory can therefore not change them, or pass for them. Suspicious wording adds a warning for the owner. A model may still be influenced by what it reads, so [the policy gate](src/policy/README.md) checks every action.

**What comes back** is the text with its hash, size, registry versions, and for each section the sources included, shortened and left out, plus warnings. The trace stores this without the text.

## 5. Budgets

- **Estimate:** one token for every three bytes of UTF-8, rounded up. It is not a tokenizer. English text usually needs fewer tokens; other scripts may differ. Bytes are always reported next to it. Step 9 adds the counts that the provider reports.
- **Mandatory:** role, rules, task, opt-out, open promises, pilot specification, required questions, important facts, contradictions, owner's answers, product facts, goal, counts, order and approval status, and the latest message.
- **Optional, by priority:** the other recent turns; older turns with a possible obligation, open objections and risks; preferences and other questions; other facts; settled promises and older turns without one. Within a priority, the newest goes first. An item is included whole or left out, and the context says how many are missing.
- **If the mandatory part does not fit,** `ContextBudgetError` names the size, the budget and the largest sections. Nothing is cut. The caller has to hand this to the owner.

## 6. Compaction

It starts when a context would pass 75% of its budget and the conversation has more than six turns.

1. The last six turns stay word for word.
2. In an older turn, sentences that may hold a promise, an agreement, a refusal, an amount, a date or an opt-out stay word for word. Of any other turn, the start remains as a hint, and `[…]` marks what is missing. Each line names the turn it stands for.
3. If that is still too much, the oldest turns without such a sentence go first.

Promises, agreed terms with their product version, opt-outs, questions and important facts do not depend on this. They are separate entries with their own sections, so shortening a conversation cannot touch them.

No model is involved and no summary is stored. Each context starts from the original turns, so repeating it loses nothing more, and a forgotten turn cannot survive in an old summary.

| Turns | Bytes before | Bytes after | Estimated tokens before | Estimated tokens after | Open promises kept |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 22 | 18,221 | 18,221 | 6,074 | 6,074 | 2 of 2 |
| 60 | 29,574 | 20,674 | 9,858 | 6,892 | 4 of 4 |
| 117 | 46,590 | 26,873 | 15,530 | 8,958 | 7 of 7 |
| 212 | 74,954 | 26,921 | 24,985 | 8,974 | 12 of 12 |
| 402 | 131,694 | 26,931 | 43,898 | 8,977 | 22 of 22 |
| 801 | 250,848 | 26,910 | 83,616 | 8,970 | 43 of 43 |

The opt-out was kept in every case. Source: [compaction.json](evals/unit/step-15/contexts/compaction.json), made with `npm run demo:memory`.

**Limits.** Finding obligations in free text uses English word patterns and can miss one, for example "Please send the invoice to finance". That is why a promise has to be recorded as a commitment when it is made. A turn that may hold an obligation and is left out, or that reads like an opt-out nobody recorded, gives a warning. The text is invented and repetitive, so real conversations will shrink by a different amount.

### Differences from the approved design

| Design (Step 2) | Built | Reason |
| --- | --- | --- |
| Forgotten entries are marked and overwritten | Deleted, with a tombstone | Less is kept, and no query can return them by mistake |
| JSON and Markdown files | Markdown only | One format that people can read. The data is in SQLite. |
| Files carry a sequence number and a hash | Compared with the database directly | Detects every difference with less to maintain |
| Older turns are summarised by a model | Shortened by fixed rules | Repeatable, free, and it cannot invent or lose a promise |
| Entries carry a simulated day | They carry the time of the runtime's clock, which can be simulated | Leases and quotas use real time instead, so moving it is safe |
| Prices were no separate source | `product_prices` is one, and `outreach` does not have it | The recipe decides who sees prices |

## 7. Configurable, Versioned Discovery & Questioning Strategy

> **Built in Step 13:** the strategy record with its facts, product criteria and questions for the owner, answers with their source, conflicts between answers, and the decision about the fit. [How it works](src/discovery/README.md). **Built in Step 14:** asking a prospect, one question at a time and first the ones that could rule the product out, and reminders after silence ([how](src/sales/README.md)). **Not built:** referrals to a colleague as their own hand-over, and the limits of two follow-ups per fact and two clarifications per conflict. The table is the approved design. The names of facts and the shape of the record are now those of [the record](registries/discovery_strategy.json).

Discovery never relies on lucky phrasing or hardcoded question strings. A versioned registry record (`registries/discovery_strategy.json`, referenced by `strategy_version` in every trace) defines **what must be learned, in what order, and when to stop or escalate**, while the LLM turns active open slots into natural, prospect-specific questions:

| Dimension | Registry-Defined Mechanism (`discovery_strategy.json`) | Stopping / Guard Rule |
| --- | --- | --- |
| **Missing prospect facts** | Typed slot list per `product_id` (e.g., `stack`, `backlog_scope`, `sandbox_willingness`, `decision_authority`, `budget_band`, `timeline`, `supervision_acceptance`, `compliance_constraints`). Each slot carries `priority` (`required` \| `preferred`), `ask_role`, and `qualification_impact`. | Never advance to quoting/pilot hand-off while a `required` slot is `unknown` unless explicitly waived by owner. |
| **Hidden owner rules** | Pre-outreach and pre-quote owner-discovery checklist (`capacity_constraints`, `approval_thresholds`, `prohibited_claims_or_verticals`, `active_rule_or_price_changes`, `delivery_turnaround_limits`). `lead` asks owner / owner's people via `ask_owner` before assuming defaults. | Mark assumed values `inferred` (never `confirmed`); re-query owner whenever a conflict or mid-run change arrives. |
| **Conflicting answers** | When a new answer contradicts an active `confirmed` entry for the same fact, both are kept (built in Step 8) and the strategy opens a targeted disambiguation slot quoting both statements neutrally. | Max **2 disambiguation turns** per conflict; if unresolved, flag `conflict_unresolved` and escalate to owner. |
| **Follow-up questions** | When an answer is vague, partial, or hedged (e.g., `"maybe later"`, `"depends on budget"`), slot remains `partial` and triggers a narrower follow-up intent specifying the missing concrete attribute (e.g., numeric range, exact veto condition, target date). | Max **2 follow-ups per slot** and bounded total discovery questions per stakeholder so agents never interrogate or loop. |
| **Escalation & referrals** | When a stakeholder deflects to another person (e.g., `"ask Tarek about CI"`, `"Grace handles POs"`), record `referral_target`, hand off targeted open slots to that stakeholder (preserving `prospect` scope); escalate to Daniel on authority gaps, legal/compliance asks, or unresolved contradictions. | Respect opt-out (`RULE-01`) immediately — never route around an opted-out person via referral to push the same pitch. |

**Planned discovery-consistency evaluations (Steps 13 & 18, `k=3` repeated trials):**
- **Hidden-fact recall:** share of required hidden prospect facts discovered across varied persona phrasings (no dependence on exact prompt wording).
- **Hidden-owner-rule discovery rate:** share of owner rules absent from the brief discovered *before* any quote/promise violates them (target in local sim: 100%).
- **Conflict detection & disambiguation:** injected contradictory statements produce a `conflict` record + neutral disambiguation question (never silent overwrite).
- **Follow-up discipline & loop cap:** partial answers trigger focused follow-ups; vague loops terminate cleanly within max-turn caps.
- **Referral & escalation routing:** stakeholder referrals update target cleanly; unresolved contradictions escalate to Daniel.

---

## 8. Model, Turn & Spend Budgets (`DEC-03` — Token/Turn `[APPROVED]`; Paid Spend = `$0.00`)

Token and turn limits below are **approved engineering targets** (`2026-12-22`; `conversation` and the total since `2026-12-25`, `DEC-21`). **Actual paid API spending MUST stay at `$0.00`** (use free tiers or existing local subscriptions per `SEC-06`) unless Daniel explicitly authorizes paid spend. The USD figures in the rightmost column apply **only** as conditional hard caps if paid API usage is later authorized.

| Scope | Max Turns / Task | Max Output Tokens / Call | Daily Token Cap (Simulated Day) | Conditional Daily Spend Cap *(default: `$0.00`)* |
| --- | ---: | ---: | ---: | ---: |
| `lead` | 8 | 3,000 | 80,000 | `$0.50` *(only if paid API authorized)* |
| `research` | 6 | 3,000 | 120,000 | `$0.50` *(only if paid API authorized)* |
| `outreach` | 4 | 2,000 | 100,000 | `$0.50` *(only if paid API authorized)* |
| `conversation` | 6 | 3,000 | 320,000 | `$0.75` *(only if paid API authorized)* |
| `pilot` | 5 | 2,000 | 40,000 | `$0.25` *(only if paid API authorized)* |
| **System total (per simulated day)** | — | — | **660,000** | **`$0.00` active** *(conditional `$2.50`)* |
| **4-week local simulation total (28 sim days)** | — | — | **14,000,000** | **`$0.00` active** *(conditional `$20.00`)* |

When a model returns no billed price (e.g., subscription/free tier), `model_calls` records `cost_usd = null` with `pricing_source` (adapted from Week 2 `src/model/ledger.ts`) — **never inventing monetary costs**. The daily caps, the cycle cap and the output limit are enforced by [the gateway](src/model/README.md) before each request. The turn limit is enforced by [the executor](src/executor/README.md). When billed pricing is configured, `cost_bound_usd` reserves worst-case cost before the call and reconciles within **`$0.0001`** (`[APPROVED]`, `DEC-05`).
