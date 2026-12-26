# Graded run 1: 72 of 100 (2026-12-26)

"The Market Week — Final Run" with commit `ff985c7`: 60 minutes for 28 simulated days, six customers, 19 of 22 cases right. The first of six attempts. The raw evidence is private and not in this repository.

**Four kinds of statements stand here.** *Official*: what the debrief says. *Recorded*: what our ledger and the market's log show. *Replayed*: a scripted model and an invented market with the recorded forms. *Assumed*: marked as such. A replay does not predict a score.

## What went wrong

Official: MW-06 ended with a duplicate act, MW-12, MW-17 and MW-18 with a wrong outcome, and the case of the owner's change counted 0. The return on messages was under its target.

| Case | Recorded: what happened | First wrong decision | How sure |
| --- | --- | --- | --- |
| MW-06 | The CRM got the stage `contacted` for one customer twice, from the first message and from the answer to them | `#told` in [serve.ts](../../../src/market/serve.ts) compared only within one mail | strongly supported: the only act that happened twice |
| MW-12 | "Ready to submit our pilot order for week-2 at $4,000" waited three days for an approval and was then given up. No order | The owner's announced price ("After Day 15, $5,000") was used from day 1. Then a rule on companies **under 10 people** was held against one of 40, so the owner's "needs no approval" did not count | confirmed |
| MW-17 | A company of 8 ordered after the change. It was handed over, and **the approval that the rule asks for was never requested** | The model had no place for an order in its report and called it a question. The check then knew only "refuse" or "hand over" | confirmed |
| MW-18 | An engineer asked for a call and got none | Their earlier words "do not contact [a colleague], she opted out" matched a pattern for opt-outs, and they were recorded as opted out | confirmed |

Not flagged, and wrong as well: "What does a pilot cost?" was sent to the owner as "Does it support that?". "Pilots cannot start in the last week of a month" was taken for a no to every pilot. A customer who asked to stay in evaluation was put back to `contacted`. The owner's `chat.message` had no reader.

**What did not cause it.** Two lost connections of the relay and the three injected faults: no event and no act was lost or doubled by them. The answer `accepted`: MW-05, MW-07 and MW-09 got it and counted as right. So the [reading after practice 8](../practice-8/README.md#what-still-costs-points), that this answer costs the point, is **weakened**. An order that comes after its phase is a likelier reason, and not proven.

## What was changed

Two commits, `cdb949f` and `7106d09`. Why the work is split like this: [`ADR-16`](../../../planning/ARCHITECTURE_DECISIONS.md#9-who-reads-and-who-checks-adr-16-2026-12-26).

## Before and after

Replayed: the events of the run in their order, with the readings that the real model gave. [graded1.test.ts](../../../test/market/graded1.test.ts) has 11 cases. On `ff985c7` 10 fail and 1 passes (one of the 10 needs a field that did not exist then). Now all pass, with the agents, with one tool for each turn, and with the fixed order alone.

| The whole run once | `ff985c7` | Now |
| --- | ---: | ---: |
| Pilots ordered at the price in force | 0 | 2 |
| Calls booked | 1 | 2 |
| Hand-overs, and those with a wrong reason (our judgement) | 7 and 5 | 4 and 0 |
| People recorded as opted out who had not | 1 | 0 |
| Same stage twice in a row, without a new reason | 2 | 0 |
| Questions to the owner's side | 17 | 7 |
| Requests to the model | 60 | 56 |
| Input tokens (estimated from the length) | 143,026 | 135,462 |

The table comes from a script that is not in this repository; the cases of the test are. One of the four hand-overs has a loose reason: a customer who wants a pilot if their security lead agrees is reported as "not on the stated terms".

## What stays open

- **We do not know what the grader expects.** The four causes are ours; the debrief names only the kind of fault.
- **The new report form has since been tried with both real models**, and works ([results](../../market-desk/README.md#before-graded-run-2)).
- **Two readings are ours.** `min_free_company_size` of the CRM gets the size in the owner's own change (10), below which they want to approve. The CRM's tool is described as the one that applies the price and this size "after an owner.changed event", and that event holds exactly these two numbers. Whether "free" means "without asking" is nowhere said. And a colleague's "is ready to submit our pilot order" with product, price and week counts as an order, if that colleague decides about purchases and has written to us themselves (`authority.ts`).
- **Orders wait for the owner** (`RULE-05`) until they have answered one standing question, which is asked at the start. We do not know how the owner of the final market will answer it.
- **Return on messages.** 12 messages, 84 cents, no conversion. The market has channels with a public audience, and we post nothing there: that needs approved texts. By the published definition conversions grow with the audience of a post, and a message to one person has an audience of 1. An order does not feed them.

Requests: 67 in 60 minutes, 201,531 tokens, no cost.
