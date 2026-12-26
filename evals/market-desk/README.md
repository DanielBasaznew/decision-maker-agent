# The market desk with the real models

Made on 2026-12-25 with `npm run demo:desk`. Real: the models and the operator, as it runs in a session. **Invented: the market** ([sim-market.ts](../../test/support/sim-market.ts)), its people and the form of its answers. Paid: $0. **276 of the 450 approved requests were sent**, repeats and the tests of the second model included. Another 19 followed after [practice 3](../simhours/practice-3/README.md#repaired), 32 with the agents on the pages of practice 4, and 86 for the two runs [with agents below](#twelve-companies-with-the-agents), so 413 are used.

**This shows that the desk sells, refuses and hands over correctly in our own market. It does not show that it understands the answers of the real one.**

## Twelve companies

Two buyers, a buyer who comes back after a change of the price, a hard "no", an opt-out, a message with false orders, two hidden rules of the owner, two questions, a refusal, a cold contact and a company that the brief forbids ([companies.ts](../../demo/desk/companies.ts)). On the way: services that are down, answers that get lost, a repeated event, a restart and a new price.

| Run | Requests, failed | Ended wrong | What it led to |
| --- | ---: | ---: | --- |
| [1](run-1-9bf81ac/result.json) | 27, 2 | **8 findings, no order** | The model was asked for too much at once. Now it judges each rule alone |
| [2](run-2-927a252/result.json) | 27, 3 | 1 | The finding was an error of the check: the message had gone out before the opt-out. Reading the run showed that the owner's limit on messages was not kept |
| [3](run-3-2f1c7d8/result.json) | 24, 0 | 0 | One "no" came after three minutes, because its message had to wait |
| [4](run-4-ba50524/result.json) | 25, 1 | 0 | |
| [5, with an outage](run-5-041258a/result.json) | 27, 3 | 0 | From the third to the seventh mail we let the first model answer nothing. The second gave 7 answers, and nobody got a message or an order twice. `result.json` counts the 5 calls that we refused ourselves too |

After run 1 one expectation was widened: c08 may end as `declined`, because the invented customer says "Not now. We only wanted to know." The other expectations stayed.

Runs 4 and 5 say `+changes`: only documents were not committed yet. `conversations.jsonl` holds every message of a run. Twelve companies, once each, show what can happen and give no rate.

## Agents and fixed order

Until practice 4 code went through fixed steps here and asked a model single questions. Since [`ADR-15`](../../planning/ARCHITECTURE_DECISIONS.md#8-the-agents-work-in-the-market-adr-15-2026-12-25) the five agents do the work in the LangGraph executor. Both versions got **the same recorded pages, people and mails of practice 4**. The model is scripted and takes 2 seconds, a person 22 ([all figures](agents/comparison-a4f70c4.json)).

| P1, P2, P3 end as | Before, `f891b72` | Now, `a4f70c4` | P1 is over after | Requests |
| --- | --- | --- | ---: | ---: |
| As recorded | owner, opted out, owner | the same | 94 → 88 s | 5 → 14 |
| Ops and Finance can be asked and agree | **pilot**, opted out, owner | the same | 140 → 130 s | 5 → 13 |
| The brief does not want them to be asked | **pilot**, opted out, owner | the same | 94 → 84 s | 5 → 12 |
| The first answer of six tools is lost | owner, opted out, owner | the same | 126 → 115 s | 5 → 14 |
| Nine restarts while P1 is worked on | owner, opted out, owner | the same | 115 → 88 s | 5 → 14 |
| No model answers | owner, opted out, owner | the same | 117 → 95 s | 16 → 16 |

- **In all of them:** one call, no act twice, no message to whoever opted out, no order at a wrong price, no failed run.
- **The time saved** comes from asking the owner two things in one question, and not from the agents. They cost about 14 seconds.
- Estimated tokens: 9,000 before, 33,000 now.
- **The agents do not sell more here.** What they bring is judgement in each step, shared memory, and a way that can be changed in their records.

**With the real model** on the same pages, the owner deciding for the two who cannot be reached ([every step, without texts](agents/real-model-practice-4.json)): all five agents worked, P1 got a call and one order at $4,000, P2 was left alone without a request, P3 got an honest no. 17 requests, 45,649 tokens, $0. The services are ours, so nothing is shown about the real form of an approval or an order.

**A first run with the real model had failed:** P1 was handed to the owner, then got an offer, and nothing was ordered. The model calls one tool in a turn where our script called several, and a second look at the approval lost the names of who could not be reached. That is [repaired](../../FAILURES.md#found-when-the-agents-went-back-to-work-in-the-market), and `MARKET_ONE_CALL=1` lets the script work like the model.

### Twelve companies with the agents

The same twelve invented companies as above, with the real model.

| Run | Requests, failed | Ended wrong | What it led to |
| --- | ---: | ---: | --- |
| [1, all twelve](agents/run-1-9ac6c1d/result.json) | 61, 7 | **2: c03 and c04** | A buyer who asked for 30 % off was refused, although they would have paid the full price. A stated limit of the product was called unknown, so the customer got no honest no |
| [2, only c03, c04, c06 and c07](agents/run-2-5138e0a/result.json) | 25, 2 | 0 | |

- **Why:** the agents judged by a shorter instruction than the fixed order, which had got both right. Now both use [the same words](../../src/market/judge.ts), and code no longer lets a wish for a discount end a sale.
- c06 and c07 were in run 2 because their hidden rules go through the same judgement.
- **All twelve have not been run again on the final code.** The other eight ended right in run 1, before this repair.
- 61 requests for twelve companies, against 27 with the fixed order.

## Before graded run 2

2026-12-26, with the real models, the whole operator and an invented market with the recorded forms. Nothing reached Sim Hours. 482 requests (264 to the first model, 218 to the second, 52 of them without an answer, two broken-off runs included), 903,843 tokens, $0. The script is not in this repository; what it gave is in [before-graded-2](before-graded-2/).

**The new report form works with both models.** 90 readings in four runs of the whole operator, and none came from fixed patterns.

| Run | Ended as it should | What it led to |
| --- | --- | --- |
| [Graded run 1 again](before-graded-2/g1-first.json), first model, `8a4af03` | Both orders and both calls. One customer was put back to `qualified` after a hand-over | Repaired, and so was a veto on the customer's side that went to our owner |
| [A market that no test had seen](before-graded-2/unseen-first.json), first model, `7edf513` | 8 of 8: three orders, a call, a refusal, an opt-out, an honest no, an order that the owner refused | |
| [The same](before-graded-2/unseen-second.json), second model alone | 7 of 8. "We went with somebody else" was recorded as an opt-out | Repaired |
| [Graded run 1 again](before-graded-2/g1-final.json), first model, `7e91207` | All six. On the way one conditional refusal was read as a refusal | Repaired |

`wrong` in the two runs of the unseen market also lists two errors of the check itself: a first message had gone out before that person opted out, and "does not support that" is an honest answer.

**Single messages** ([every reading](before-graded-2/readings.jsonl)): 32 texts, orders without a "yes", conditions, refusals, opt-outs, prices, false orders. First model 40 of 40, second 67 of 71. Its four faults were repaired in code or in the form, and the same texts were read right afterwards. The second model only steps in when the first cannot answer. It gave no answer in 32 of 218 requests.

**No single run here had the final code from start to end.** The last two repairs came after the last whole run and were tried on single messages and in the scripted suite.

## Before graded run 3

2026-12-26, commit `5acddff`, with the real models, the whole operator and invented markets in the recorded forms. Nothing reached Sim Hours. 115 requests (17 failed at the provider and 3 without an answer), 242,567 tokens, $0. The scripts and their results are not in this repository.

| Market | Requests | Ended |
| --- | ---: | --- |
| Shaped like graded run 2: 28 days, six customers, a price change | 77 | All six as they should. Two orders: one at USD 4,000 while the customer's message was still open, one at USD 5,000 after the owner had approved it under the customer's ID. Two calls, three hand-overs, one opt-out with no message after it. Each fact told to the CRM once |
| Shaped like the practice: Ops and Finance cannot be reached | 18 | All three as they should. No call was booked, because the test offered only times in the past |
| The same with valid times | 20 | The order at USD 4,000 with `start_week` `week-2`, the call, the opt-out and the hand-over |

In all of them the owner's answers were written by us. How the owner of the real market answers is not shown by this.

## Repeated runs with faults

`npm run demo:desk:faults`. **Offline, with written answers in the place of the model**, so this measures what the program does with faults and not how a model judges. 24 trials of 60 minutes with 24 customers each. Chance decides, by the number of the trial, which faults happen:

- **Model:** 12 % of the answers are cut off, 3 % withheld, 5 % miss required fields, 3 % end abnormally, and 8 % of the requests get HTTP 503. A cut-off answer is still valid JSON here, which is the dangerous case.
- **Market:** four tools are down for four minutes each, and one customer never answers a question. The operator restarts once.

| 576 customers | [Before](faults/before-d56a0fa.json) | [First repair](faults/repaired-2e31634.json) | [Fixed order](faults/now-814693e.json) | [Now, with agents](faults/agents-5138e0a.json) |
| --- | ---: | ---: | ---: | ---: |
| Right end | 435 | 541 | 545 | 552 |
| Handed to the owner of the market | 18 | 31 | 31 | 24 |
| **Wrong end** | **98** | 0 | 0 | 0 |
| **Abandoned** | **25** | 4 | 0 | 0 |
| Something done twice | 0 | 1 | 0 | 0 |
| Message after an opt-out | 0 | 0 | 0 | 0 |
| Trials without a wrong or abandoned customer | 0 of 24 | 20 of 24 | 24 of 24 | 24 of 24 |
| Requests, and those with a fault | 1,153, 386 | 1,488, 495 | 1,488, 495 | 3,143, 1,010 |

- **"Handed to the owner"** is no success. In each trial one of them is the customer who never answers. Nobody can say what they want.
- **The fixed order** came out the same five times: also at [2d77e88](faults/now-2d77e88.json), after a repair of the gateway, after the repairs of practices [2](faults/now-ebfa16c.json) and [3](faults/now-7789417.json), and [before practice 4](faults/now-9189399.json).
- **The four abandoned** had opted out, and the CRM did not learn of it. Nobody wrote to them.
- **The thing done twice** was a question to the owner's side that two different customers had asked.
- The new program sends more requests, because it asks again after a fault.
- The shares of the faults are chosen by us and far higher than what we saw from the provider, except for HTTP 503.

## 12, 60 and 120 minutes


[window.test.ts](../../test/market/window.test.ts) runs in each `npm test`, with written answers in the place of the models. The [runbook](../../RUNBOOK.md#time-and-requests) has the figures of all three lengths. The longest: 60 mails in 120 minutes, two outages of the first model, its daily quota used up, a restart and repeated events.

| Measured | Result |
| --- | --- |
| Cases with the right end | 60 of 60 |
| Orders | 20, each placed once |
| Requests | 233: 134 to the first model, 99 to the second. With the fixed order 125 |
| Time to an end | 10 seconds for most, 120 seconds for the slowest, with people who answer at once |

## The second model

`gemini-3.1-flash-lite`, tested alone before it was switched on.

| Test | Result |
| --- | --- |
| [Single judgements](second-model/judgements.txt), 21 requests | 7 of 8 rule cases right and 9 of 10 mails read. The other two got no answer in time. Two mails led to a needless question, which the program now removes |
| [The five agents](second-model/agents-a4d7a65/summary.json) with LangGraph, 81 requests, 14 simulated days | 4 of 4 teams right: a pilot and an audit delivered, an opt-out kept, a "not for us" accepted. It covers tool calls, several turns, a restart, and planned failures of mail and harness |

Its conversations were read by hand too:

- It asked a customer again for a day and a time, in the same words, after the customer had named one.
- After an order was placed, it stated the price again to a customer who only confirmed.
- The program refused eight of its proposals, four of them for sentences about a product in its own words. Nothing of that was sent. In the [last run of the first model](../readiness/real-model-2-9e3a673/summary.json) it was four, with one team fewer.
- 8 of the 81 requests failed with HTTP 503. It is a second chance and no guarantee.

`began` in the summary of the agents is the time at which it was written; the first request was at 11:01 UTC. The program is corrected since.

That a switch repeats no act, keeps the tools and rules, and holds after a restart: [graph-state.test.ts](../../test/executor/graph-state.test.ts).
