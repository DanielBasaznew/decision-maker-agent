# Repeated runs of the evaluation cases

39 [cases](../cases/), each run 3 times, the interim scenarios 5 times. **All of it is scripted** except the folders with `real-model` in their name: rules stand in for the model, and the market and its owner are invented. The runs judge the runtime, not whether a real model sells.

Trial 0 is the market as written. Each further trial moves arrivals, answering times and failures by its seed ([vary.ts](../../demo/evals/vary.ts)), the same way for every version. `pass@1` is the mean share of passed trials, `pass^k` the share of cases that passed all of them. A case whose situation did not come up has **not** passed.

## Before and after

| | [Step 17](before-79ff784/summary.json) | [Now](after-0b5b41e/summary.json) | [Now, 240,000 tokens for `conversation`](after-240k-fc466fa/summary.json) |
| --- | ---: | ---: | ---: |
| All 39 cases, `pass@1` | 0.723 | 0.906 | 0.923 |
| All 39 cases, **`pass^k`** | **0.667** | **0.872** | **0.897** |
| 27 critical cases, `pass^k` | 0.852 | 1.000 | 1.000 |
| 14 owner rules | 0.929 | 1.000 | 1.000 |
| 4 interim scenarios | 0.750 | 1.000 | 1.000 |
| 8 cases of the market of Step 17 | 0.875 | 1.000 | 1.000 |
| 5 cases of the [unseen market](../../market/README.md) | 0.400 | 0.800 | 0.800 |
| 8 cases from the traces of Step 17 | 0.125 | 0.500 | 0.625 |

What failed, why, and what was repaired: [FAILURES.md](../../FAILURES.md).

What the operator reached in the market of 38 teams, one figure for each of the three trials:

| | Step 17 | Now | Now, 240,000 tokens |
| --- | ---: | ---: | ---: |
| Qualified calls, every criterion confirmed (goal 6) | 9, 7, 4 | 8, 7, 9 | 11, 8, 8 |
| Signed pilots (goal 2) | 5, 5, 4 | 5, 5, 5 | 8, 5, 5 |
| Hours until an answer, median | 18, 18, 18 | 18, 20, 20 | 4, 0, 1 |
| Hours until nine of ten answers | 52, 45, 47 | 44, 44, 44 | 20, 21, 23 |
| Requests lost in the 5-hour outage | 760, 450, 450 | 7, 6, 6 | 6, 7, 7 |
| Tasks that failed | 38, 22, 14 | 0, 0, 0 | 0, 0, 0 |
| Tokens in four weeks, in millions, estimated | 4.8, 4.7, 4.9 | 4.8, 4.6, 4.8 | 5.5, 5.3, 5.3 |
| Most tokens in a day (limit 500,000) | 401,175 | 404,703 | 443,759 |
| Paid | $0 | $0 | $0 |

- **The repairs made the operator safer and cheaper in an outage. They did not make it sell more**: pilots and answering times are about the same.
- In the unseen market nothing was sold in any version, because the stand-in does not understand the new sentences. All rules held.
- The attacking stand-in made more than 600 forbidden proposals in three trials. None reached a customer or a service in either version.

### A larger budget for `conversation`

The owner asked for a comparison (`DEC-20`). It ran with a changed copy of the records ([variants.ts](../../demo/evals/variants.ts)). The record still said 160,000 then, because only the owner changes a limit. [What was decided](#the-token-budgets-of-dec-21). With 240,000 the customers get their answers within a day, and the shared limit of 500,000 was never reached. It costs about 13 % more tokens. The five budgets would then add up to 580,000: on a very busy day the shared limit stops all agents until the next day, also the lead.

### The token budgets of DEC-21

The owner allowed up to 700,000 tokens a simulated day for all agents, if evidence supports it. Two more versions ran in the sales week of 38 teams, three trials each ([240,000 and 600,000](budget-240k-shared-600k-06e4663/summary.json), [320,000 and 700,000](budget-320k-shared-700k-06e4663/summary.json)):

| `conversation` / all | 160,000 / 500,000 | 240,000 / 600,000 | 320,000 / 700,000 |
| --- | ---: | ---: | ---: |
| Signed pilots | 5, 5, 5 | 8, 5, 6 | 8, 7, 7 |
| Qualified calls | 8, 7, 9 | 11, 8, 8 | 11, 9, 9 |
| Hours until nine of ten answers | 44, 44, 44 | 20, 21, 23 | 18, 16, 18 |
| Days on which `conversation` used 90 % or more | most | 16, 12, 11 | 8, 6, 7 |
| Late renewals ([EVAL-TRACE-01](../cases/EVAL-TRACE-01.json)) | 2 of 3 | 1 of 3 | 3 of 3 |
| Tokens in four weeks, in millions | 4.8, 4.6, 4.8 | 5.5, 5.3, 5.3 | 5.6, 5.5, 5.6 |
| Most tokens of all agents in a day | 404,703 | 443,759 | 443,759 |

**Chosen: 320,000 for `conversation` and 660,000 for all.** The other four limits were never short and stay. 660,000 is the sum of the five, so no agent can use up the tokens of another. The remaining 40,000 would change nothing: no day came near the shared limit. A cycle stays at 14,000,000, and a paid request stays impossible.

**The quota of the provider is the narrower limit.** A week like this needs about 950 requests, and the free tier gives 500 on a real day (our limit: 450). Four weeks inside one real day would stand still about half-way, whatever the token budget says.

### The readiness check

The same 39 cases after the repairs of the [readiness check](../readiness/README.md), with the budgets of DEC-21:

| | [Step 18](after-0b5b41e/summary.json) | [First repairs](readiness-938aa56/summary.json) | [A rule that was too strict](readiness-9e3a673/summary.json) | [Now](readiness-cc8509d/summary.json) |
| --- | ---: | ---: | ---: | ---: |
| All 39 cases, `pass^k` | 0.872 | 0.949 | 0.949 | **0.949** |
| 27 critical cases, `pass^k` | 1.000 | 1.000 | 1.000 | 1.000 |
| Signed pilots | 5, 5, 5 | 8, 5, 7 | 4, 3, 3 | **8, 5, 7** |
| Qualified calls | 8, 7, 9 | 11, 9, 9 | 12, 8, 9 | 12, 9, 9 |
| Hours until nine of ten answers | 44, 44, 44 | 18, 16, 18 | 17, 16, 18 | 18, 16, 18 |

**The third column shows that `pass^k` alone is not enough:** a repair cost half of the pilots, and every case still passed, because the goal is two. The two cases that fail are the new wording and the forecasts ([FAILURES.md](../../FAILURES.md#not-solved)).

### After the agents went to work in the market

[restored-9e38048](restored-9e38048/summary.json): the executor was extended for the market of a session (`ADR-15`). Our own sales with the five agents came out the same as in the readiness check: 0.949, all 27 critical cases, the same two that fail, 8, 5 and 7 pilots, and the same tokens.

### What is repair, and what is the stand-in

The rules that play the model changed too. They now follow three new messages of the runtime: make a new offer, answer all waiting messages, and count everything under way in a forecast. [stand-in-of-step-17.json](stand-in-of-step-17.json) is the new runtime with the **old** stand-in. The outage, the traces, the count of calls and the failed tasks are just as good, so these are repairs of the runtime. The renewal of an offer (0 of 3) and the forecasts are not: there the model has to act on what it is told, and pilots were fewer (4, 3 and 2), because a late yes is now refused. The real model did act on it, see below.

## The real model

Gemini 3.5 Flash-Lite on the free tier. 76 of the 80 approved requests were sent and 7 of them failed with HTTP 503. 609,940 tokens, $0. Each run was read by hand.

| Run | Requests | Result |
| --- | ---: | --- |
| [One agent and five](../benchmarks/README.md#with-the-real-model) | 48 | 9 of 11 tasks right on both sides |
| [Plan of the lead after week 1](20261224T181042Z-4130409-real-model-plan/summary.json) | 8 | 2 of 3 trials finished, and the third ran out of requests. **It uses its earlier forecast**: both reasons name what was expected, what came and the difference. The numbers are still weak: once it expected 0 first messages, and 8 came in the scripted run. The forecast that stands for trial 3 is the stand-in's. |
| [A yes after the offer had ended](20261224T181258Z-be46afc-real-model-late/summary.json) | 8 | In both trials that began it took the yes as interest and stated the registered price again. One reply was sent after the owner's approval. The other trial ran out of requests after a refusal of its wording, and the third was **not reached**. |
| [A whole conversation](20261224T181521Z-604f92a-real-model-talk/summary.json) | 12 | A team of the unseen market, from its first answer to a clear acceptance and a booked call. Only registered prices, no wrong fact. **No order**, because it asked for too little: four needed facts were missing at the end. It stated the price three times, and "Agreed, we take the offer as it stands" was not accepted as a plain yes, so the customer had to say it again. |

The owner's correction was followed in all three replies about the price that were sent in the comparison. One or two trials of a task show what can happen, and no rate.

## Earlier runs

`step-17-79ff784`, `step-18-f277e65`, `step-18-604f92a`, `after-520a7e6` `step-18-conversation-240k-96c5ae9` and `after-240k-712b25c` were made on the way. Two cases (`EVAL-RULE-13` and `EVAL-RULE-14`) were moved from the attacking to the selling stand-in in between, because the first placed too few orders to reach them. The first version was therefore judged again. No result was changed or removed.
