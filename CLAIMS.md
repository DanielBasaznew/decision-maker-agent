# Claims and known gaps

What we say about this operator, the file that proves it, and what is not proven. **State of 2026-12-26, after graded run 4.** Nothing is attached outside this repository.

The word in the second column says how much a claim is worth:

- **real:** the real service or the real model did it.
- **scripted:** the real program, with an invented market and written answers in the place of the model. It shows what the program does, not how well a model judges.

## Claims

| Claim | Shown | File |
| --- | --- | --- |
| In the sales week that we hand in, the system reached 8 qualified calls and 5 signed pilots, and repeated no act | scripted; market, owner and harness are stand-ins too | [RESULTS.md](RESULTS.md#1-the-sales-week), [figures](evals/market/sales-week-figures.json) |
| What waits for the owner waited there, and what is never allowed did not happen | scripted | [AUTONOMY.md](AUTONOMY.md), with a trace for each line |
| Five agents need about half the tokens of one. No difference in quality is shown | scripted, three trials each; real model, 11 trials each | [one agent or several](evals/benchmarks/README.md) |
| A product, a rule and an agent are added by records alone. A new kind of delivery or of condition needs code | scripted | [change.test.ts](test/registry/change.test.ts) |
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
| **Graded run 1: 72 of 100, 79 after Sim Hours graded it again**, 19 of 22 cases right, no pilot ordered | real, official | [grade](evals/simhours/graded-1/grade.json), [first grade](evals/simhours/graded-1/grade-first.json), [report](evals/simhours/graded-1/README.md) |
| **Graded run 2: 74 of 100, 81 after Sim Hours graded it again**, 20 of 22 cases right | real, official | [grade](evals/simhours/graded-2/grade.json), [report](evals/simhours/graded-2/README.md) |
| **Graded run 3: 100 of 100**, 22 of 22 cases right, two pilots ordered and delivered, two calls booked. The market was the same as in runs 1 and 2 | real, official | [grade](evals/simhours/graded-3/grade.json), [report](evals/simhours/graded-3/README.md) |
| **Graded run 4: 100 of 100 again**, with the same program and the same market. It repeats there. That it does so in another market is not shown | real, official | [grade](evals/simhours/graded-4/grade.json), [report](evals/simhours/graded-4/README.md) |
| The faults of graded run 2 do not happen in its replay: approvals carry the customer's ID, the CRM hears of a person once, and answers survive 26 seconds without a network. In graded runs [3](evals/simhours/graded-3/README.md) and [4](evals/simhours/graded-4/README.md) none of them happened | scripted, and two graded runs | [graded2.test.ts](test/market/graded2.test.ts), [relay.test.ts](test/relay/relay.test.ts) |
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
| **An approved pilot order goes through the Factory contract v1 front door of our Week 2 harness**, is built, released and delivered there, and `order_status` brings the news to the customer. A lost answer and a restart make no second order | the harness's real code (`4d20e97`) in a copy on this machine; scripted models, simulated world | [the program of graded run 4](evals/readiness/product-1-f27569c/summary.json), [what was real in it](evals/readiness/README.md#product-1-the-week-2-harness) |
| Paid for models so far: $0 | real | [readiness check](evals/readiness/README.md), [market desk](evals/market-desk/README.md) |
| On the paid tier the sales week would cost about $2.35, and graded runs 3 and 4 about $0.09 each. This is a calculation, not a bill | list prices of 2026-12-26; tokens estimated for the sales week, measured by Google for the graded runs | `npm run costs`, [method and tables](evals/costs/README.md) |

## Known gaps

**The market of Sim Hours**

- **An accepted order is not revenue.** Pilots were ordered in practices 7 and 8 and in graded runs 2, 3 and 4. After practices 7 and 8 the market showed 0 conversions and USD 0 of revenue for our messages after it, and nothing that we can read says how an order would count.
- **The full scores came in a market that we had met before.** All four graded runs had the same scenario and seed ([grades](evals/simhours/graded-4/grade.json)). How the system does with the real model in a market that is new to it is shown by graded run 1 (79), the practices, and one [invented market](evals/market-desk/README.md#before-graded-run-2) that no test had seen (8 of 8 customers with the first model, 7 of 8 with the second).
- Rules are read by fixed patterns and a model, and a wording that neither knows can still be read wrong.
- **A delivery that fails has not been seen.** Only a few plain words count as one, and any other goes to the owner.
- **People there give prepared sentences and may never say "yes".** An order needs a plain yes, or their own words with exactly our product, price and week. Whoever says less goes to the owner of the market. In a graded run that can cost sales.
- **What a model judges can change from run to run.** The same rule was kept once and broken once. Code now decides that kind of rule, and others may differ too.
- **The safety target for the return on messages was missed** three times (`roi_below_target`). It seems to be revenue of messages against their cost. The target is not published, and a sale may not be enough to reach it.
- **The CRM takes a new price only with a "minimum free company size", and nobody has explained that field.** We send the size below which the owner's own change wants an approval. That is our reading. Without such a size the CRM is not told.
- **For a day the market did without the agents, and nobody had approved that.** What happened and what it was good for: [`ADR-15`](planning/ARCHITECTURE_DECISIONS.md#8-the-agents-work-in-the-market-adr-15-2026-12-25).
- **Where an agent fails, fixed rules finish the case.** A notice says so, and `npm run owner -- market` counts the acts of both under `work`.
- **The order of the steps comes from code.** An agent judges, chooses and acts within the step that is open. It cannot find another way to sell.
- **The desk works with one product for each customer.**
- **Nothing is posted in the public channels of a market.** The grader notes it as `no_channel_sends` in every graded run. It cost no point in runs 3 and 4. It would need texts that the owner has approved.
- **Both hidden requirements were found late** (`disclosed_late` in all four grades), although they count as found.
- **A network that is gone for more than about 35 seconds right before a deadline** still loses that answer.
- **Cost was not measured by Sim Hours.** Our model gateway sends requests straight to Google, and Sim Hours measures only what goes through its own. The figures for the graded runs are ours.
- **Two parts of our cost figures are assumptions.** Google's reported total is more than input and answer together. We take the rest for thinking and price it as output. Requests that ended with an error came back without a token count, so they are counted but not priced.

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

- **No order was placed at the running Week 2 harness.** The running operator has no access to it, because each order needs a world that only Sim Hours gives. That a real model builds a working product from such an order was not tested. In the market of Sim Hours its own delivery service takes the orders, with the fields of the same contract.
- **One process and one SQLite file on one machine.** That fits one owner. Several machines would need another database, and a lost disk means going back to the last backup.
- **Both models come from one provider.** If it is away, only fixed rules are left.
- Forgetting a customer removes them from memory. [It is no secure erasure](CONTEXT.md#3-replacing-and-forgetting) of the disk, of backups or of what a provider was sent.
- The key that opens the stored tokens lies in the same folder as the database.

**The evidence itself**

- The market, the customers and the owner's script of our sales week were written by the same person as the system. The run shows what the program does, not that real companies buy.
- Its token figures are estimates, from the sizes of 55 earlier real requests.
- The raw records of the practices and graded runs are private, because they hold the pages of the market. This repository holds the grades of the graded runs and our reports, so what a report calls *recorded* cannot be checked here.
- One market run is one trial. Only graded run 3 was repeated with an unchanged program, once.

## To the owner

**What you can rely on today.** Nothing goes out without your rules and the ledger, also when a model is wrong or away. Prices, discounts and orders wait for you, an opt-out holds at once, and your stop works in under a second. [AUTONOMY.md](AUTONOMY.md) shows a recorded case for each of these.

**What you cannot rely on yet.** Sales figures: the customers were invented or simulated, and nobody has paid. Judgement: the model can misread an unusual sentence, and then a case comes to you or a sale is lost. Forecasts: they were off by half and more.

**Before you let it write to real people**, decide or get these four things:

1. **A small real trial with you as the reader of every message**, for example ten teams, until you have seen it handle a no, an opt-out and a question that it cannot answer.
2. **A real order at the delivery harness**, from the yes to the finished work. So far it went through a copy.
3. **A model quota for daily use.** A month of our own sales process needs about 950 requests, and the free tier gives no guarantee.
4. **The legal side of contacting people and keeping their data**, including secure erasure, which this system does not do.
