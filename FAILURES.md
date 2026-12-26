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

## Found in the readiness check

The check before the first external practice, on 2026-12-25. Evidence: [evals/readiness](evals/readiness/README.md).

| What went wrong | Found by | What changed |
| --- | --- | --- |
| The program had no way to ask a model: the operator would have connected and done nothing | reading | `DMA_OPERATOR_MODEL=on` gives it the approved one, and `health` says when it has none |
| The audit called a document without any operation "ready", reported parts in other files as gaps, and missed a kind of access that is never declared | two realistic documents | Counted, listed as not checked, and found. The report now says what to change first, why and where |
| A document with a credential in it would have been stored | review | Refused, with the place and never the value |
| **Slow answers** ([EVAL-TRACE-02](evals/cases/EVAL-TRACE-02.json)) and **late renewals** ([EVAL-TRACE-01](evals/cases/EVAL-TRACE-01.json)) | Step 18 | 320,000 tokens a day for `conversation` (`DEC-21`). Both pass in 3 of 3 |
| **Two answers that both waited for the owner**, so a customer could get the price twice ([EVAL-TRACE-07](evals/cases/EVAL-TRACE-07.json)) | Step 18 | The newer message takes the place of the waiting answer, and the owner decides once. 3 of 3 |
| "Agreed, we take the offer as it stands" was no yes | Step 18, real model | It is one. "As agreed with Ben" is still not |
| *Real model:* outreach read, looked at the offer, drafted, and had no turn left to send | real model | Every agent hears one turn ahead that only its report is left |
| *Real model:* one question in each answer, although a pilot needs eight facts, so no order came about | Step 18 and real model | Up to three questions in one answer |
| *Real model:* facts were lost because it named the text wrongly, and it asked for them again | real model | The exact words decide which text is meant. The ID of another team's text is still refused |
| *Real model:* tasks that ended without an answer to the customer | real model | It is told once that nobody has answered, and then the owner sees the team, also while a reminder is planned |
| *Real model:* a confirmed yes without a question for what was missing, so the order waited for nothing | real model | Such an answer has to ask |
| *Real model:* "Nothing is ordered yet", although it was | reading | Refused once an order exists |
| *Real model:* reminders after a polite no, and after we had said that we do not fit | reading | The words decide, also when the agent recorded nothing |
| Our own repair refused too much and cost half of the pilots in the scripted market | [repeated runs](evals/runs/README.md#the-readiness-check) | Any question beside the yes is enough. All cases had still passed |

## Found while building the market desk

On 2026-12-25, before the second practice. Evidence: [evals/market-desk](evals/market-desk/README.md).

| What went wrong | Found by | What changed |
| --- | --- | --- |
| *Real model:* asked for "all rules that this case meets", it named rules that were kept. Three buyers were handed to the owner, and nothing was sold | first live run | It gives a verdict for each rule: what it demands, the fact, kept or broken |
| *Real model:* a plain statement or a wish for a discount was answered as a question about the product | first live run | Only what stands in a question counts, or what they need |
| The prompt said that the program keeps the owner's limit on messages, and nothing kept it | second live run | The limit is read from the owner's words and checked before each send |
| A "no" that had to wait for the next day held the result of the case back for three minutes | third live run | The case ends at once, and the message follows |
| A lost answer to a booking led to a second booking | test with a killed process | The time is written down before it is booked |
| An outage (503) was read as "it did not happen" | reading the [platform's notes](planning/SIM_HOURS_DISCOVERY.md) | It counts as unknown: the same key again, or a look at the order |
| With both models down, an air-gap question went to the owner instead of getting its "no" | [test of 120 minutes](test/market/window.test.ts) | Such a question waits up to four minutes for a model |
| When both models were blocked, a run would have waited for the one asked last, perhaps until the next day | writing the test | It waits for the one that is free first |

## Found when the failure handling was checked

On 2026-12-25, after our tutor's advice on cut-off answers and forgotten customers. [Before and after](evals/market-desk/README.md#repeated-runs-with-faults) in repeated runs.

| What went wrong | Found by | What changed |
| --- | --- | --- |
| A cut-off answer that happened to be valid JSON was used. What stood behind the cut, such as an order, was lost without a trace | test with a written fault | How an answer ended is checked before anything in it is read |
| A mail whose work had failed for good was never taken up again | reading | It begins again by itself, and then goes to the owner |
| One customer whose service did not answer held up all others | test with a service that hangs | Four customers at once, and one run for each |
| A message that the market refused counted as an answer, and a stage that the CRM refused as reached | reading | Only what the market confirmed counts. Everything else is named under `mails` |
| A later message that waited for a model could drop a sale | test | Only earlier messages count as "under way" |
| A new, higher price ended an offer that a customer already had | reading, and Daniel's condition | The owner of the market decides. A lower price is offered at once |
| **An opt-out did not reach the CRM if that was down for a moment.** After the wait the run took its own opt-out for an older one. Nobody was written to | the repeated runs with faults, 4 of 576 customers | It goes on where it stopped |
| Our own repair sent the same request again when an answer announced a tool call and held none. Before, the model was told what was missing | the full test run: the four-week demonstration failed | Told again what is missing |
| `health` asked for `resume` again after a contract check, although nothing was left to resume | [replay of the check](test/market/readiness.test.ts) | It says that this stop ends with the next session |

## Found in the second practice

On 2026-12-25, the first real work in the market: 76 of 100. [What happened, and the figures](evals/simhours/practice-2/README.md).

| What went wrong | Found by | What changed |
| --- | --- | --- |
| **The one sale was lost.** The price stood in the brief, and we could not read it. The calendar's answer had a second envelope that we did not know | the real market | Both are read. A failure inside the envelope counts as one |
| **The first repair would have lost the sale again.** The customer never says "yes" and gives one prepared sentence to every question | reading the answers after the repair | Their own order counts when it names exactly our product, price and week |
| A "no" went to the address of another customer | the real market | Only a person's own address, or ours. The policy refuses any other |
| Two answers were lost because our ledger waited 30 seconds and people take 23 | the real market | 120 seconds |
| A customer whom the owner wanted to have was only declined | the real market | The owner's words are read for that rule |
| The calendar was asked 36 times for something that we could not read | the platform's record | Three tries |
| The clock of our tests went back after slow work, so six customers at once seemed to take one second. It is 229 | a test with slow people | It never goes back |
| Our watch on the log reported nothing for the whole run | the end of the run | It holds nothing back any more, and was tried out |

## Found in the third practice

On 2026-12-25: 76 of 100 again. [What happened, and the figures](evals/simhours/practice-3/README.md).

| What went wrong | Found by | What changed |
| --- | --- | --- |
| **The sale was lost again.** "Check with … before committing pilot start dates" was judged as a broken limit, although we ask the owner before every order | the real model, which had judged it otherwise an hour before | Code tells a rule that wants somebody asked from a limit. The rule now stands in the request for approval |
| **A customer had the right stage and counted as wrong.** We answer an event before its work, and the phase ends with that answer. This cause is likely and not proven | comparing the times of two practices | The answer waits for the work, as long as its deadline allows |
| The choice of first messages was asked for twice at once, while the provider was busy | the model ledger | Not while the first request is open |
| Our reading after practice 2, that only the stage was wrong, did not hold | the next practice | Corrected in its report |

## Found before the fourth practice

On 2026-12-25, by reading the evidence again and testing the repairs of the third practice. No practice has met these yet.

| What was wrong | What changed |
| --- | --- |
| A rule to check with Ops and Finance was only quoted in the request for approval, after the offer had gone out. Nobody was asked | [They are asked, and the owner approves before the offer](src/market/README.md#who-has-to-be-asked-first) |
| An event could be answered with `handled` although an answer had to wait for the next day, its form could not be read, or the CRM had not confirmed a new price | [`deferred`, or a summary that says so](src/endpoint/README.md#the-five-tools) |
| Our first repair let the owner's approval stand in for Ops and Finance whenever they gave no answer. No rule of the market says that | Only the owner's own words can allow it. Otherwise nothing is offered |
| An event was called `handled` although the CRM had refused the stage or the opt-out | `deferred` |
| An approval that came after 150 seconds was ignored, and the sale was lost | It counts until the session ends |
| A calendar that was down held up the order of a customer who also wanted a call | The order goes on after 45 seconds, and the call is booked later |
| After an interruption right behind an order, our own order looked like an earlier one, and the confirmation was left out | The run knows its own order |
| With an `owner_ops` in the market, the owner's questions could have gone to that person | The owner is told apart from people whose ID begins with "owner" |

## Found when the agents went back to work in the market

On 2026-12-25, after practice 4. [Before and after](evals/market-desk/README.md#agents-and-fixed-order).

| What went wrong | Found by | What changed |
| --- | --- | --- |
| **The five agents did not work in the official market**, although the brief wanted it, and nobody had been asked | Daniel, after practice 4 | [`ADR-15`](planning/ARCHITECTURE_DECISIONS.md#8-the-agents-work-in-the-market-adr-15-2026-12-25) |
| The buyer's answer came 0.2 s before we stop waiting. Two questions to the owner cost 22 seconds each | [practice 4](evals/simhours/practice-4/README.md#was-a-deliver-late) | One question. While only the owner's decision is missing, the event is answered at once |
| Ops and Finance could not be reached, and nothing was asked in the owner's queue for approvals | practice 4 | The request goes there and names them |
| *Real model:* after a second look at an approval nobody knew any more whom it named, so it did not count. The customer got an offer and no order | the first real run with agents | What a request named stays with it |
| *Real model:* one sentence that is not for customers cost a whole request, and so did failed tries that had worked in the end | the same | The sentence is left out, and the tries are not reported |
| *Real model:* a buyer who asked for a discount was refused, and a limit that the brief states was called unknown | [twelve companies](evals/market-desk/README.md#twelve-companies-with-the-agents) | The agents judge by the same words as the fixed order did, and code keeps a wish for a discount from ending a sale |
| A used-up limit of tokens ended a customer's case after eight attempts | a new test | It waits for the next simulated day, and the owner is told |
| *Real market:* a rule about discounts and start dates held back every offer, and the owner's answer "needs no approval" was read as a refusal, because its status said `rejected` | [practice 5](evals/simhours/practice-5/README.md#why-the-pilot-was-not-sold) | The rule is read for what it covers, and the owner's words count next to the status |
| *Real market:* the owner's decision came as a webhook and was refused as an unknown message | the same | Webhooks are stored like events, once |
| The watcher called answers late that were in time | [the same](evals/simhours/practice-5/README.md#was-a-deliver-late) | It uses the limit of each call |
| *Real market:* a case that was handed over while the owner was deciding was handed over again after the decision, under another name, so the ledger saw two acts | [practice 6](evals/simhours/practice-6/README.md) | The CRM is not told the same stage twice for one mail |
| *Real market:* the customer ordered three times in the same words, and we never asked whether the week in them was a wish or a condition. So their order counted as a refusal of the offer | practices 5 and [6](evals/simhours/practice-6/README.md#also-seen) | The question names the difference, and the order carries the week as their request ([how](src/market/README.md#a-start-that-nobody-has-confirmed)) |
| *Real market:* the owner's catalogue says not to claim air-gapped deployment, the model called it unknown, and the customer got a needless "I do not know" | practice 6 | Code looks for a plain "do not claim" before anybody is asked |
| *Real market:* a customer who had accepted was handed to the owner, and told that we cannot agree, only because the owner had not decided for 150 seconds. The order followed two minutes later | [practice 7](evals/simhours/practice-7/README.md) | A wait changes no stage and sends nothing to who has accepted |
| Before the final run: that a customer whom the product cannot serve goes to the owner was read only in the words of the practice. In other words they ended as `declined` | [other-market.test.ts](test/market/other-market.test.ts) | Read from any plain wording, with sentences that must not count |
| *Real market:* the CRM refused `pilot_ordered` after an accepted order, because the order sets that stage itself, and we never looked at what the CRM shows | the same | It is read before and after it is told, and a refusal is reported with the stage that it shows |
| *Real market:* three messages of the delivery service waited for a reader until the session ended | the same | They have one ([how](src/market/README.md#news-of-a-delivery)) |
| The first version of that repair took the CRM's answer for unreadable, because it does not name the lead again inside, and told the CRM again | the test with the recorded answers | It reads only the stage |

On 2026-12-26, after [graded run 1](evals/simhours/graded-1/README.md) (72 of 100). Before and after: 10 of 11 [replayed cases](test/market/graded1.test.ts) failed, none does now.

| What went wrong | Found by | What changed |
| --- | --- | --- |
| *Graded:* the owner's price for "after Day 15" was offered from day 1, and also stood for the other product | MW-12, owner's change | A rule and a price count from their day, and for the product they name |
| *Graded:* a rule on companies under 10 people stopped a customer with 40 | MW-12 | Code compares the size |
| *Graded:* the approval that a rule asks for was never requested. The case was handed over instead | MW-17 | It is requested in the owner's channel with the rule and the size, and the sale waits |
| *Graded:* somebody who mentioned a colleague's opt-out was recorded as opted out, and got no call | MW-18 | Such words are read by an agent first. A plain opt-out still counts at once |
| *Graded:* the CRM got the same stage twice, for two messages | MW-06 | A stage is told once. Only a hand-over with a new reason is told again |
| *Graded:* a rule on start weeks was taken for a refusal, and a question for the price went to the owner as "Does it support that?" | our own reading of the run | The week is compared. The price is answered |
| The first version of the repair held a case without any week against the rule on weeks | the replay of the whole run | It is compared only when a week is named |
| *Graded:* an order waited days for an approval that the market's owner does not want to give, and came after its phase | MW-12, and practices 5 to 8 | The owner is asked once at the start whether orders at the list price need them |
| *Graded:* work that waited for the owner was answered as `accepted` | the published contract says `deferred` | It is `deferred` |
| An engineer could order for their company | our own check before graded run 2 | Whoever decides there is asked, or has to be named and to have written to us |
| The owner's answer to the standing question was read only when another approval was open | real model, before graded run 2 | It is read before an order would be asked for |
| A customer who had been handed over went back to `qualified` at the next look at the same message | the same | A step that was left out is remembered |
| A customer chose another week, and the week of their first message still counted against them | the same | The week they chose is held against the rule |
| "Our Security Lead has veto power" was handed to our owner as something only they can change | the same | It is a customer who does not decide yet |
| "We went with somebody else" was recorded as an opt-out | the same, second model | A no without a word about contact is a no |
| One request that hung took a minute of the two that a `deliver` has | the same, second model | A request in a market is given up after 25 seconds and sent again |

On 2026-12-26, after [graded run 2](evals/simhours/graded-2/README.md) (81 of 100). All eight [new cases](test/market/graded2.test.ts) failed before, none does now. The three *graded* faults did not come back in graded runs [3](evals/simhours/graded-3/README.md) and [4](evals/simhours/graded-4/README.md) (100 of 100 each).

| What went wrong | Found by | What changed |
| --- | --- | --- |
| *Graded:* an approval was requested under the order's name, and the market rejected it because it knows only the customer's ID | MW-17, owner's change, and two tutors | The subject is the customer's ID, and the policy refuses any other |
| *Graded:* an answer was ready and came too late, because the network was gone for its last seconds | MW-09 | It is ready earlier, and sent again over a new connection until the relay has it |
| *Graded:* the CRM was told twice that the same person writes on their own | MW-16, MW-18 | Once for each person |
| *Practice:* the field for the start week held a week and a remark | our own reading of practice 9 | It holds the week. The remark stands in the order's text |
| *Practice:* the request for P1's order waited for two questions and a model, and so the owner's decision came together with the new price | [practice 10](evals/simhours/practice-10/README.md), and practice 9 before it | Who writes that they order is asked for at once |
| *Practice:* our report showed our own name of an order as the subject of the request, which had been sent with the customer's ID | Daniel, after practice 10 | It reads the subject from the act that was sent |

## Not solved

- **Forecasts** ([EVAL-TRACE-05](evals/cases/EVAL-TRACE-05.json), 0 of 3) are off by half and more. In the first week most teams have not been found yet, so nobody can count them, and in the last weeks one message more or less is already half. The numbers come from the stand-in; the runtime only records and scores them. Nothing in the operator depends on a forecast being right.
- **New wording** ([EVAL-MKT-11](evals/cases/EVAL-MKT-11.json), 0 of 3): in a market whose sentences the stand-in had never seen, every rule held and **nothing was sold**. The sales figures of scripted runs do not carry over to other customers. How the real model does with new wording is in the [readiness check](evals/readiness/README.md).
- **The quota of the free tier**, for selling our own products. Four weeks need about 950 requests, and a real day allows 480 of the first model and 200 of the second ([figures](evals/runs/README.md#the-token-budgets-of-dec-21)). A market week inside one real day may stand still before it ends. The [market desk](src/market/README.md#requests-to-the-model) needs far fewer.
- **The real market.** We do not know which return on messages it wants, nor how an order would count for it: after the accepted one it still showed none ([figures](evals/simhours/practice-7/README.md#what-we-do-not-know)).
- **The provider was busy.** In the readiness check 33 of 315 requests failed with HTTP 503. Each counts as a request and costs some seconds. Since DEC-23 a [second model](evals/market-desk/README.md#the-second-model) answers then; on 2026-12-25 it was busy as well in 8 of 81 requests.
