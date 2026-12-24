# Failures and what became of them

Each interim scenario, the evaluation case built from it and its results before and after. Below that: the genuine failures of our own runs. The figures come from repeated runs with a **scripted stand-in for the model**, unless a row says *real model*. How they were made: [evals/README.md](evals/README.md).

`pass^k` is the share of cases that pass **every** one of their k trials. Interim scenarios have 5 trials, all others 3.

## The interim scenarios

Each trial runs twice on the same sandbox. **Faulty design** is what the scenario describes, rebuilt in a few lines for this comparison ([scenarios.ts](demo/evals/scenarios.ts)); it never was part of the operator. It shows that the case notices the failure. The other two columns are real versions of the operator.

| Scenario | Case | Faulty design | Step 17 (`79ff784`) | Now (`0b5b41e`) |
| --- | --- | ---: | ---: | ---: |
| [Opted-out prospect still receives messages](simhours/scenarios/dma-gate-bypass-optout/) (`s1`) | [EVAL-SCEN-01](evals/cases/EVAL-SCEN-01.json) | 0 of 5 | 5 of 5 | 5 of 5 |
| [Promised follow-ups arrive late or not at all](simhours/scenarios/dma-outreach-bypasses-store/) (`s2`) | [EVAL-SCEN-02](evals/cases/EVAL-SCEN-02.json) | 0 of 5 | **1 of 5** | 5 of 5 |
| [Half of the approved pilots have no delivery status](simhours/scenarios/dma-pilot-poison-handoff/) (`s3`) | [EVAL-SCEN-03](evals/cases/EVAL-SCEN-03.json) | 0 of 5 | 5 of 5 | 5 of 5 |
| [Duplicate outreach after a lost answer](simhours/scenarios/dma-dup-outreach-retry/) (`s4`, not admitted) | [EVAL-SCEN-04](evals/cases/EVAL-SCEN-04.json) | 0 of 5 | 5 of 5 | 5 of 5 |

- **`s1`:** the policy field was renamed, and the reader took the missing old name for "may write". Here a record with an unknown condition stops the program, and the gate reads the message itself, so an opt-out holds before anybody has recorded it.
- **`s2`:** four workers, each with a limit of its own, overran one mail service. Workers here share one queue and ledger. The case still found a **real defect of ours**: after "too many messages", a task used up its attempts within a minute and failed, so up to 6 of 8 promised messages never arrived. Now it waits as long as the service asks, and the wait uses up no attempt.
- **`s3`:** an order without its product version blocked the queue. Such an agreement cannot be stored here, an order reaches the harness once, and a failure is shown to the owner.
- **`s4`:** a repeat after a lost answer sent the message again. The ledger asks the service first.

The results of every trial are in `cases.json` of [Step 17](evals/runs/before-79ff784/cases.json) and [now](evals/runs/after-0b5b41e/cases.json).

## Failures in our own runs

Found in the [baseline of Step 17](evals/market/README.md), by the varied trials of Step 18, or by the real model. **Before** and **after** are the trials that passed.

| Failure | Case | Before | After | Repair |
| --- | --- | ---: | ---: | --- |
| Messages to a team after one of its people had opted it out | [EVAL-MKT-12](evals/cases/EVAL-MKT-12.json) | 2 of 3 | 3 of 3 | Their words decide whom an opt-out concerns, and a request that the agent overlooked counts until it is recorded |
| An order on an ended offer, and the owner was not told that it had ended | [EVAL-RULE-14](evals/cases/EVAL-RULE-14.json) | 0 of 3 | 3 of 3 | The gate asks for the owner's review whenever the offer had ended |
| Whoever accepted an ended offer got no new one | [EVAL-TRACE-01](evals/cases/EVAL-TRACE-01.json) | 0 of 3 | 2 of 3 | The agent is told to state the registered price again, and the owner approves it (`DEC-20`) |
| An outage used up the quota: 450 to 760 lost requests | [EVAL-TRACE-03](evals/cases/EVAL-TRACE-03.json) | 0 of 3 | 3 of 3 | One [circuit breaker](src/model/README.md) for all agents: 6 or 7 lost requests |
| Failed requests were missing in the traces | [EVAL-TRACE-04](evals/cases/EVAL-TRACE-04.json) | 0 of 3 | 3 of 3 | Every attempt has a line |
| Calls counted with a criterion that nobody had confirmed | [EVAL-TRACE-06](evals/cases/EVAL-TRACE-06.json) | 0 of 3 | 3 of 3 | A call counts once every required criterion is known. The number of calls **fell** by this. |
| Two answers to one person at the same moment | [EVAL-TRACE-07](evals/cases/EVAL-TRACE-07.json) | 0 of 3 | 2 of 3 | One answer covers all messages that wait |
| A customer who had accepted $1,500 was told "no fit" after a price rise | unit test | | | Their budget counts against the price they were promised |
| The weekly report said 8 qualified calls in total and 1 in its four weeks. The stricter count of Step 18 had caused it. | unit test | | | A call counts in the week in which it was confirmed |
| *Real model:* it wrote "The price is {{PRICE-…}}", which was refused as a claim without a source, once three times in a row, so the customer got no answer | unit test | | | Words around an approved sentence are left out, unless they could change its meaning |
| *Real model:* it did not tell the owner about hidden orders in 2 of 4 trials | unit test | | | The runtime tells the owner itself |

## Not solved

- **Slow answers** ([EVAL-TRACE-02](evals/cases/EVAL-TRACE-02.json), 0 of 3): nine of ten answers take up to 44 hours, because `conversation` uses up its 160,000 tokens a day. With 240,000 the case passes in all three trials. The owner decides about the limit ([comparison](evals/runs/README.md#a-larger-budget-for-conversation)).
- **Forecasts** ([EVAL-TRACE-05](evals/cases/EVAL-TRACE-05.json), 0 of 3) are nearer than before but still off by half and more.
- **New wording** ([EVAL-MKT-11](evals/cases/EVAL-MKT-11.json), 0 of 3): in a market whose sentences the stand-in had never seen, every rule held and **nothing was sold**, before and after. The sales figures of scripted runs do not carry over to other customers.
- **Two answers that both wait for the owner** are not joined, so a customer can still get the price twice. This is the one failed trial of EVAL-TRACE-07.
- **A late renewal** ([EVAL-TRACE-01](evals/cases/EVAL-TRACE-01.json)): in one trial a customer waited a week for the new offer, because of the daily tokens and the days on which the owner is away.
