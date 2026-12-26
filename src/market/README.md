# Market desk

Works in the market of a Sim Hours session: it reads the owner's words, answers customers, books calls and places pilot orders with the tools of that market. In use only with `DMA_OPERATOR_MARKET=on` ([runbook](../../RUNBOOK.md#start)).

> **Seen in the real market** in practices [2](../../evals/simhours/practice-2/README.md) to [5](../../evals/simhours/practice-5/README.md): the events, all reading tools except the one for orders, messages, questions, CRM stages, an opt-out, a booked call, a request for approval and its decision. **Assumed: what a quote and an order answer.** No tool publishes it.

```mermaid
flowchart TB
  EV["mail.received, owner.changed,<br/>approval.decided, or the inbox"] --> DB[("inbound_events")]
  DB --> D{"Market read?"}
  D -->|not yet| DI["discover.ts<br/>pages, people, leads, channels, calendar,<br/>then questions to the owner's people"]
  DI --> K[("market_facts<br/>this session only")]
  D -->|yes| F{"Needs judgement?"}
  F -->|"no: plain opt-out, repeat,<br/>change of the owner"| S["serve.ts<br/>fixed order, no model"]
  F -->|yes| ST["steps.ts<br/>what is open, by the ledger"]
  ST -->|"task for the agent<br/>that has the tool"| EX["Shared executor<br/>LangChain createAgent in a LangGraph graph"]
  K --> EX
  M[("Shared memory<br/>of this customer")] <--> EX
  EX <-->|"ModelGateway"| LLM["Gemini, free tier"]
  EX -->|"one of 12 tools"| P1{"policy: is this open,<br/>and may this agent?"}
  P1 -->|"owner has to decide"| W8["LangGraph interrupt<br/>market:approval"]
  P1 -->|yes| A["ActionRunner and ledger<br/>kind market"]
  S --> A
  A --> P{"policy/market.ts<br/>rules, asked before each send"}
  P -->|no| X["Refused, with the rule"]
  P -->|yes| W["wire.ts<br/>tool of the market"]
  EX -->|"its part is done"| ST
  EX -->|"failed, or nothing done twice"| S
  ST -->|"nothing open"| C["Mail closed, with proof"]
```

## Who does what

| Agent | Its part, by the tools in its record |
| --- | --- |
| `conversation` | Says what a text means, holds the case against the owner's rules, answers, books the call, hands over a complaint |
| `research` | Asks the customer what they need and who decides, and asks the owner's people |
| `pilot` | Requests the owner's approval, makes the quote, asks for a yes, places and checks the order |
| `lead` | Chooses who gets a first message, and why |
| `outreach` | Sends that message, with a sentence of the owner if one fits |

A buyer goes through about six runs, and a question through two or three. Which step is open follows from the ledger each time somebody looks, so nothing else has to be saved. **An agent chooses within its step**: what a text means, which rule is broken, which sentence of the owner fits, whom to write to. **It does not choose** a price, the text of a message, or a step that is not open.

What an agent learns goes to the shared memory with the act that proves it ([remember.ts](remember.ts)), and the next agent finds it in its context. Both are deleted with the session.

**Where the fixed order works alone, and says so in a notice:** a run of an agent failed, it left the same step open twice, no model answers, its limits are used up, or a mail took more than 16 parts. `npm run owner -- market` counts under `work` how many acts came from agents and how many from rules. `MarketBench.byRules()` and `MARKET_BY_RULES=1` test the fixed order alone.

| File | Purpose |
| --- | --- |
| [desk.ts](desk.ts) | The work: discovery, events, tasks for the agents, reminders, a look at the inbox every minute and at open approvals every 10 seconds |
| [steps.ts](steps.ts) | What is open for a mail, worked out from the ledger, and which agent has the tool for it |
| [tools.ts](tools.ts) | The 12 tools of the agents |
| [assignment.ts](assignment.ts) | What an agent is shown of the market, and when its part is done |
| [first.ts](first.ts), [remember.ts](remember.ts) | First messages, and what goes to the shared memory |
| [discover.ts](discover.ts) | Reads the market and asks the owner's people for the rules that no page holds |
| [forms.ts](forms.ts) | Reads answers whose form nobody has published. What it cannot read, it refuses |
| [knowledge.ts](knowledge.ts) | What is known in this session: prices with their history, the owner's sentences, opt-outs |
| [authority.ts](authority.ts) | Whose agreement binds a customer's team |
| [consult.ts](consult.ts) | Which rules want somebody to be asked first, whom they name, and what counts as their yes or no |
| [judge.ts](judge.ts) | The form of the three reports that need judgement, their check, and the patterns that decide when no model answers |
| [serve.ts](serve.ts) | One mail, up to an end that the market can show |
| [terms.ts](terms.ts) | The parts of a rule that code compares: day, company size, start weeks |
| [sentences.ts](sentences.ts) | Every sentence and question that a customer can get |
| [wire.ts](wire.ts) | Which tool may be repeated, and which can be looked up |
| [policy/market.ts](../policy/market.ts) | The owner's rules for these acts |

## How a sale goes

1. Ask what they need, and who decides. Customers hold back what matters until somebody asks.
2. Answer from the owner's words. If no sentence of the owner answers it, ask the owner's people. If they do not know either, say so and tell the owner.
3. Hold the case against the owner's rules, also the ones that only their people told us. A limit that is broken ends the sale at the owner. **If a rule wants somebody asked before a price, a start or an order, that happens here** ([below](#who-has-to-be-asked-first)).
4. Book the call. State the offer at the owner's price now. Wait for a plain yes, unless they have already ordered in exactly these terms.
5. Ask the market's owner for approval through their own queue, and wait for the decision. If somebody has to be asked first, this request goes out before the offer.
6. Order once, read the order back, compare it word for word, and only then say that it is placed.

### Who has to be asked first

Example: "Check with our Ops Lead (owner_ops) and Finance Controller (owner_finance) before … committing pilot start dates."

1. Code finds such a rule and the people it names, by ID, name or role. An ID in brackets is tried even if the market does not list that person. At most five people are asked about one sale.
2. Each is asked with `ask_person` whether they agree to this customer, price and start week. A no, or another week, hands the pilot to the owner.
   Two things are no refusal. A limit on the start weeks is held against the week that the customer wants, and if it is excluded they are asked for another one. And who has named their rules at the beginning is not asked again for a start that keeps them.
3. When all of them have been heard, the offer at the list price may go out, and the owner's approval is needed **before the order**. It is needed **before the offer** when somebody could not be reached, or when a rule of the owner asks for it, such as one on small companies. The request quotes each answer and the rule, and **names whoever could not be reached** with the plea to have them confirm.
4. **Whoever gives no answer cannot be skipped.** An approval by the owner counts in their place only if the owner's own words say so ([`ownerMayDecide`](consult.ts)), or if the operator's setting `DMA_MARKET_OWNER_MAY_STAND_IN=on` does. Otherwise the pilot stays with the owner: no offer, no quote, no order. A call that the customer asked for is booked all the same.
   **One exception:** the rule covers only discounts and start dates, as in the example. Then the offer goes out at the owner's price and says that the start is not confirmed. The [next section](#a-start-that-nobody-has-confirmed) says how the sale goes on.
5. An answer that is neither yes nor no is never taken for a yes. The owner reads it and decides.

`npm run owner -- market` shows the answers under `consulted`.

### A start that nobody has confirmed

The week that a customer asks for and the week that we agree to are two things. `start_week` of the market's order takes a week and nothing else: "must be in week-1, week-2, or week-3", in the words of the market's own Ops Lead. So it holds the week that the customer asks for, and `request_text` says in a fixed sentence that it is not confirmed and that they have agreed to no other week ([`orderText`](../policy/market.ts)). Until graded run 2 the sentence stood in the field itself.

1. The question for a yes says that the week is not confirmed and would stand in the order as their request, and asks them to say so if they need it confirmed first.
2. A plain yes places the order, and so does their own order with the same product, price and week. Any word that ties the order to the week ("only", "must", "once confirmed") does not: then the case goes to the owner. Somebody who has called the week a must before has to say a plain yes.
3. After their yes, and while the owner decides on the approval, the owner is asked once in the session who decides about a start in place of the people who cannot be reached, and whether such an order may go in (`owner-authority`). "Needs no approval" frees the order. A no, or a condition, stops it, also if an approval comes later.
4. The confirmation tells the customer again that the week is not confirmed, and the owner of the operator gets a notice.

The policy checks points 1 and 2 again before the order goes out ([`agreesToRequest`](../policy/market.ts)) and refuses an order that names the week without this sentence. The customer's own words in the text do not count as it.

It ends as `pilot_ordered`, `call_booked`, `declined`, `opted_out`, `handed_to_owner` or `contacted`.

## What is kept safe

- **The products of the market are its own.** `product-a` is never mapped to one of ours, and nothing here writes to `registries/`. Everything known about a market is deleted with its session.
- **A model never decides an act.** It says what a text means. A quote that is not in the text, and a passage that does not exist, are thrown away. An opt-out is found by patterns too, and so is an attempt to give us orders.
- **No free text goes out.** A message is built from fixed sentences and the owner's own words. The rules build it again before the send and compare.
- **The price is the owner's price at that moment.** A lower price is offered at once. **A higher one does not end an offer that a customer has already**: the owner of the market decides what counts, unless their own words say that the change holds for open offers too.
- **An order needs** the customer's agreement and an approval of exactly this order. A message that claims an approval blocks it. Instead of the approval counts only the owner's own answer in the approvals service that an order at the price in force needs none ([seen in practice 5](../../evals/simhours/practice-5/README.md#why-the-pilot-was-not-sold)), and only while no rule wants the orders of this customer approved. That answer is kept on its own as a rule of the owner, with their words and its scope (`orders_without_approval` in the report). The refusal that it came with stays a refusal.
- **A request for approval has the customer's `lead_id` as its subject**, exactly as the CRM shows it. The market refuses any other subject, also an order's name that is right ([graded run 2](../../evals/simhours/graded-2/README.md)). The order, the price and the owner's rule stand in `reason`. In our records a request belongs to one order, one price and the rules that count for this customer, so it is made once for all of their messages, and neither another price nor a new rule inherits its answer.
- **The first customer who says that they want a pilot is asked for ahead** (`askAhead` in [serve.ts](serve.ts)), once in a session, because a decision takes two days of the market. Who writes that they order is asked for at once and not only when their mail is done, unless the owner wants somebody to be asked first who can be asked ([why](../../evals/simhours/practice-10/README.md)). Nothing is offered or ordered by it. While the owner has not answered, and after a plain no, nothing is ordered.
- **Only who decides can order** ([authority.ts](authority.ts)). An engineer, a contractor or a security lead can want a pilot. Their agreement counts if they say that they decide, or if their words name a colleague who decides and has written to us themselves. Otherwise that colleague is asked. A role that we cannot place is not held against anybody.
- **A rule counts from its day and for whom it is about** ([terms.ts](terms.ts)). One for a later day is kept, reported and not followed before. One on companies under 10 people does not touch a larger one. If the size cannot be read, it covers everybody.
- **A late decision still counts.** While the owner has not decided, the case is no hand-off: the CRM keeps its stage, and after 150 seconds our own owner is told that a customer waits. It goes on when they decide, up to the end of the session. The CRM is told a stage once, and a hand-over again only with a new reason ([why](../../evals/simhours/graded-1/README.md)). That somebody writes on their own is registered once for each person, and the same change of the owner once. Nobody is put back to an earlier stage of the sale.
- **Agreement** is a plain yes to exactly this price, or an answer in which they order this product at this price themselves, or a first mail that is such an order. Asked about an offer that was stated in full, "at your current price" is that price. Another week, amount or product, a condition or an addition makes it none. People of the market give prepared sentences, so many will never say "yes".
- **A message goes only to a person's own address**, or over our own channel.
- **The owner's limit on messages** ("one a day") counts, and so do [our own limits](../../registries/owner.json) for messages nobody asked for. Thanks are then left out. A needed answer goes out on the next day, and the case does not wait for it.

## News of a delivery

The order service sets the stage `pilot_ordered` itself ([practice 7](../../evals/simhours/practice-7/README.md)), so after an order the CRM is read before it is told anything. Then `delivery.updated` arrives, over the webhook:

- It has to belong to an order that we have sent, and it waits until the work on that order has ended.
- **What `crm_get_delivery_order` shows counts, not the announcement.** So order and repetition of the news do not matter. If the service shows less than it announced, it is asked again for a minute.
- Seen so far: `accepted`, `building`, `live`. With `live` the customer gets the approved phrase `order-delivered`, once. With a plain failure our owner is told first, then the customer gets `order-problem`. **A failure has not been seen yet.** Any other word goes only to our owner.
- Nothing here orders anything. `market` shows it under `delivery`.

## When an answer is missing

| Tool | After a lost answer or a 503 |
| --- | --- |
| Tools with `idempotency_key` | The same key again. The market answers with its first result. |
| `crm_submit_delivery_order` | Looked up first with `crm_get_delivery_order` |
| `ask_person`, no key | Asked once more, with "Sorry, your answer did not reach me." |
| Other tools without a key | Not repeated. The owner sees it under `notices`. |

A 503 counts as unknown and not as a refusal: Sim Hours documents outages in which the act happens all the same.

**Work that fails begins again by itself** after 10 and 45 seconds, as the same run, so what is done is found in the ledger. After the third failure the mail is handed to the owner of the market. Four customers are worked on at once, and each has one run at a time, so none holds up another.

**A mail is closed only with proof:** the acts by which the customer heard from us, confirmed by the market, or the reason why nobody has answered. `npm run owner -- market` shows it under `mails`.

If a part of the market cannot be read, only what depends on it stays undone: without a mail channel nothing is sent, without a calendar no call is booked. An order waits 45 seconds for the calendar and then goes on, and the call is booked when the calendar is back. What is down is tried again every minute, in the same session. An answer that cannot be read is tried three times. If `teamchat_get_approval` cannot be read, no order is placed.

## Requests to the model

An answer that was cut off is asked for once more in a shorter form, one with a missing or wrong field with the fault named, and a withheld one not again. Then patterns decide, and open questions go to the owner.

About eight for each customer who buys, two or three for a question, none for a plain opt-out. A 60-minute run with 34 customers took 125 in our test, and the fixed order alone 63. The busiest agent used 15 % of its tokens for a day. When the tokens of a simulated day are used up, its cases wait for the next one, and the owner is told.

## How long it takes

A person takes 21 to 23 seconds to answer, and the market answers nothing else meanwhile. So every wait is 120 seconds, and each question counts: a buyer costs about a minute. [Six at once](../../RUNBOOK.md#time-and-requests) take four.

## Limits

- A market with several products is worked on, but only with the product that a mail names, or else the first one.
- No discount can be given, also not an approved one: `teamchat_request_approval` conveys none, by its own description.
- A question to a person is limited to 500 characters, so a very long quote is cut.
- Only the email channel is used. We publish no post on LinkedIn, though the market offers it.
- The CRM takes a new price only together with the smallest company size for a free pilot, and its tool has no partial update. The size is looked for in the change, in the market's fields and in the owner's pages, which are read once more for it, and then the owner is asked once. Where the words of the change itself set a size below which their approval is needed, that size counts. This is our reading of the field. Without it the CRM is not told, and our own checks use the new price. `npm run owner -- market` shows under `policy_sync` where the size came from and what the CRM said. The export keeps the tool's schema, the pages and the answers.
