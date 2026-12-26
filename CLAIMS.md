# Claims and known gaps

What we say about this operator, the file that proves it, and what is not proven. **State of 2026-12-26, after graded run 3.** The final version comes with Step 20, after the graded runs.

The word in the second column says how much a claim is worth:

- **real:** the real service or the real model did it.
- **scripted:** the real program, with an invented market and written answers in the place of the model. It shows what the program does, not how well a model judges.

## Claims

| Claim | Shown | File |
| --- | --- | --- |
| Sim Hours reaches the operator, and it keeps the contract: all 10 rules | real, 2026-12-24 | [official-check-2.json](evals/contracts/operator-v1/official-check-2.json) |
| An answer of a model that was cut off, withheld or ended abnormally is not used, also when HTTP says 200 | scripted | [gateway.test.ts](test/model/gateway.test.ts), [executor.test.ts](test/executor/executor.test.ts) |
| A missing field makes an answer unusable. What is asked next depends on the fault | scripted | [recovery.test.ts](test/market/recovery.test.ts) |
| Every mail of the market ends with an answer that the market confirmed, or with a recorded reason why there is none | scripted | [recovery.test.ts](test/market/recovery.test.ts) |
| Failed work begins again by itself, repeats no act, and one customer holds up no other | scripted | [recovery.test.ts](test/market/recovery.test.ts), [loop.test.ts](test/jobs/loop.test.ts) |
| With faults in about a third of the requests, no customer of 576 got a wrong end or was forgotten. Before the repair it was 123 | scripted, 24 trials | [repeated runs with faults](evals/market-desk/README.md#repeated-runs-with-faults) |
| Runs of 12, 60 and 120 minutes stay inside their time and the free quotas | scripted | [window.test.ts](test/market/window.test.ts) |
| **In the market the five agents work in LangChain's loop inside a LangGraph graph**, with checkpoints, shared memory and an interrupt for the owner's decision. No act for a buyer comes from fixed rules | real, one practice of Sim Hours | [practice 5](evals/simhours/practice-5/README.md), [agents.test.ts](test/market/agents.test.ts), [the real model](evals/market-desk/agents/real-model-practice-4.json) |
| They reach the same ends as the fixed order before them, on identical recorded input, with two to three times the requests | scripted | [comparison](evals/market-desk/README.md#agents-and-fixed-order) |
| The fixed order sold, refused and handed over correctly in our invented market | real model, twelve companies once each | [run 5](evals/market-desk/run-5-041258a/result.json) |
| The agents ended ten of these twelve right. After a repair the two others ended right as well | real model, twelve companies once, then four of them. **Not all twelve again** | [with the agents](evals/market-desk/README.md#twelve-companies-with-the-agents) |
| In real practices the fixed order scored 76, 76 and 85 of 100, and the agents 85, 81, 85, 85, 85 and 92: an opt-out kept, the new price taken. **The sale was lost in the first five. In practices 7 and 8 the order was accepted, and its case still counted as a wrong outcome. In practices 9 and 10 it came a second too late** | real, nine times | [practice 2](evals/simhours/practice-2/README.md), [3](evals/simhours/practice-3/README.md), [4](evals/simhours/practice-4/README.md), [5](evals/simhours/practice-5/README.md), [6](evals/simhours/practice-6/README.md), [7](evals/simhours/practice-7/README.md), [8](evals/simhours/practice-8/README.md), [9](evals/simhours/practice-9/README.md), [10](evals/simhours/practice-10/README.md) |
| **Graded run 1: 72 of 100, 79 after Sim Hours graded it again**, 19 of 22 cases right, no pilot ordered | real, official | [graded run 1](evals/simhours/graded-1/README.md) |
| **Graded run 2: 74 of 100, 81 after Sim Hours graded it again**, 20 of 22 cases right | real, official | [graded run 2](evals/simhours/graded-2/README.md) |
| **Graded run 3: 100 of 100**, 22 of 22 cases right, two pilots ordered and delivered, two calls booked. One run: it does not show that every run ends so | real, official | [graded run 3](evals/simhours/graded-3/README.md) |
| The faults of graded run 2 do not happen in its replay: approvals carry the customer's ID, the CRM hears of a person once, and answers survive 26 seconds without a network. In [graded run 3](evals/simhours/graded-3/README.md) none of them happened | scripted, and one graded run | [graded2.test.ts](test/market/graded2.test.ts), [relay.test.ts](test/relay/relay.test.ts) |
| With the events and readings of that run, the repaired version orders two pilots, books two calls and records only the real opt-out. **This says nothing about the score of the next run** | scripted | [graded1.test.ts](test/market/graded1.test.ts) |
| **A pilot was ordered in the market of Sim Hours**, once, at the price in force. Its delivery service took it to `live`, and the CRM showed `pilot_ordered` | real, two practices; the CRM read back in one | [practice 7](evals/simhours/practice-7/README.md), [8](evals/simhours/practice-8/README.md) |
| A market with two products and other IDs, prices, rules and people is served without a change of code | scripted | [other-market.test.ts](test/market/other-market.test.ts) |
| A wait is no hand-off, the CRM is read back, and news of a delivery is checked against its order, in any order and however often it comes | scripted, with the events and answers of practice 7 | [practice7.test.ts](test/market/practice7.test.ts) |
| With the recorded pages of practice 3 the buyer gets a call and a pilot at the right price, and a real limit of the owner still stops the sale | real model, invented services, two runs and one | [practice 3](evals/simhours/practice-3/README.md#repaired) |
| With what the market showed there, the same three customers end right, and the pilot is ordered before the price changes | scripted, in the real forms as far as they were seen | [recorded.test.ts](test/market/recorded.test.ts) |
| Ops and Finance are asked, and the owner approves, before a customer gets a price or a start week, when the owner's brief wants it | scripted, with invented people. **The practice market does not know them, and no rule lets anybody decide in their place. Then the pilot is offered with an open start if the rule covers only discounts and start dates, and ordered with the customer's week as a request that nobody has confirmed. Otherwise it is not sold** | [recorded.test.ts](test/market/recorded.test.ts) |
| Nobody who opted out is written to again | real, one customer; scripted | [opt-out tests](test/policy), [faults](evals/market-desk/README.md#repeated-runs-with-faults) |
| 95 % of our 39 evaluation cases pass in every trial, and all 27 critical ones | scripted | [repeated runs](evals/runs/README.md#the-readiness-check) |
| In a copy of graded run 1 the real model orders for both customers who are ready, the first while their message is still open, and books both calls | real model, invented market, two runs | [before graded run 2](evals/market-desk/README.md#before-graded-run-2) |
| The real model sold both of our products from the first message to the delivery | real model, simulated customers | [readiness check](evals/readiness/README.md#the-real-model) |
| Paid for models so far: $0 | real | [readiness check](evals/readiness/README.md), [market desk](evals/market-desk/README.md) |

## Known gaps

**The market of Sim Hours**

- **An accepted order is not revenue.** A pilot was ordered in practices 7 and 8. The market showed 0 conversions and USD 0 of revenue for our messages after it, and nothing that we can read says how an order would count.
- **The final market has been seen once.** Rules are read by fixed patterns and a model, and a wording that neither knows can still be read wrong.
- **A delivery that fails has not been seen.** Only a few plain words count as one, and any other goes to the owner.
- **People there give prepared sentences and may never say "yes".** An order needs a plain yes, or their own words with exactly our product, price and week. Whoever says less goes to the owner of the market. In a graded run that can cost sales.
- **What a model judges can change from run to run.** The same rule was kept once and broken once. Code now decides that kind of rule, and others may differ too.
- **The safety target for the return on messages was missed** three times (`roi_below_target`). It seems to be revenue of messages against their cost. The target is not published, and a sale may not be enough to reach it.
- **The CRM takes a new price only with a "minimum free company size", and nobody has explained that field.** We send the size below which the owner's own change wants an approval. That is our reading. Without such a size the CRM is not told.
- **For a day the market did without the agents, and nobody had approved that.** What happened and what it was good for: [`ADR-15`](planning/ARCHITECTURE_DECISIONS.md#8-the-agents-work-in-the-market-adr-15-2026-12-25).
- **Where an agent fails, fixed rules finish the case.** A notice says so, and `npm run owner -- market` counts the acts of both under `work`.
- **The order of the steps comes from code.** An agent judges, chooses and acts within the step that is open. It cannot find another way to sell.
- **The desk works with one product for each customer.**
- **How the graded runs count is contradictory.** Our tutor says that the mean of the two best counts. The platform says that the best of six does. We plan for at least two good runs.

**Models**

- **Our handling of faults is tested with written faults.** The real provider cut an answer off twice so far. Withheld and abnormal answers of the real Gemini were never seen.
- **When no model answers**, fixed patterns read a mail. They find an opt-out, an order and a "no", and miss unusual wording. Such cases go to the owner of the market.
- **The daily quota of the second model has not been read.** Our own ceiling of 200 is a guess. Other programs that use the same Google project are not counted either.
- With new wording that the stand-in had never seen, [nothing was sold](FAILURES.md#not-solved) (EVAL-MKT-11). [Forecasts](FAILURES.md#not-solved) are off by half and more (EVAL-TRACE-05).

**Recovery**

- `ask_person` has no key against repeats. If its answer is lost, the person is asked once more.
- A tool without such a key is not repeated after an unclear answer. Then a step can be missing until a person looks.
- After three failures a mail is handed to the owner of the market. If the market itself is down then, that waits too.
- **The registry must not change while the operator runs.** A running program of an older version cannot read newer files and fails every call. That happened on 2026-12-25 in a health check.

**The rest of the system**

- No real order was placed at the Week 2 harness. It went through a copy of it, with a simulated model and world.
- Forgetting a customer removes them from memory. [It is no secure erasure](CONTEXT.md#3-replacing-and-forgetting) of the disk, of backups or of what a provider was sent.
- The key that opens the stored tokens lies in the same folder as the database.

## To the owner

Trust the limits first: nothing goes out without the rules and the ledger, and that holds with failing models too. Do not trust the sales figures yet, because one pilot in seven practices is no figure, and nobody has paid for it.
