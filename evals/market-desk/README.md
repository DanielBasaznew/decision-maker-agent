# The market desk with the real models

Made on 2026-12-25 with `npm run demo:desk`. Real: the models and the operator, as it runs in a session. **Invented: the market** ([sim-market.ts](../../test/support/sim-market.ts)), its people and the form of its answers. Paid: $0. **276 of the 450 approved requests were sent**, repeats and the tests of the second model included.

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

## 120 minutes

[window.test.ts](../../test/market/window.test.ts) runs in each `npm test`, with written answers in the place of the models: 60 mails in 120 minutes, two outages of the first model, its daily quota used up, a restart and repeated events.

| Measured | Result |
| --- | --- |
| Cases with the right end | 60 of 60 |
| Orders | 20, each placed once |
| Requests | 125: 72 to the first model, 53 to the second |
| Time to an end | 1 second for most, 120 seconds for the slowest |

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
