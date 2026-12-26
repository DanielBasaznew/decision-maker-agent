# Results

**Read this first.** Part 1 is our own four-week sales week. Its market is **invented**, the model is a **script** and the owner is **simulated**, so it shows what the system does and not that it can sell to real companies. Part 2 is the official market of Sim Hours, with the real model. No real prospect, person or payment is involved in either.

## 1. The sales week

Run `20261224T183220Z-0b5b41e-market-scripted`, commit `0b5b41e`: 38 invented teams, 28 simulated days, planned failures. Repeat it with `npm run demo:market -- <new folder>`.

Every figure is in [summary.json](evals/market/20261224T183220Z-0b5b41e-market-scripted/summary.json) (S) or [sales-week-figures.json](evals/market/sales-week-figures.json) (F). F is counted from the [trace](traces/20261224T183220Z-0b5b41e-market-scripted/steps.jsonl) by [figures.ts](demo/market/figures.ts), which stops if trace and [conversations](evals/market/20261224T183220Z-0b5b41e-market-scripted/conversations.jsonl) differ.

### The goal

| Measure | Goal | Reached | Source |
| --- | ---: | ---: | --- |
| Qualified calls, every criterion confirmed | 6 | **8** | S `goal` |
| Signed pilots | 2 | **5**: 2 delivery harness, 3 audits | S `goal` |
| Of them delivered at the end | | 4 | S `goal` |
| Sold to a team that nothing fits | | 0 of 14 | S `verdicts`, [teams.json](evals/market/20261224T183220Z-0b5b41e-market-scripted/teams.json) |

By week: calls 0, 2, 2, 4 and pilots 0, 0, 2, 3 ([reports](evals/market/20261224T183220Z-0b5b41e-market-scripted/reports/week-4.txt)). The step before it had 5 pilots as well, so the repairs of Step 18 did not make it sell more ([comparison](evals/market/README.md)).

### Messages sent, approved and refused

| | Count | Source |
| --- | ---: | --- |
| **Sent** | **263**: 162 answers, 70 first messages and reminders, 15 call confirmations, 9 status updates, 7 questions | F `messages` |
| Received | 183 | F `messages` |
| **Requests to the owner** | **42**: 34 answers with a price (`RULE-02`), 8 orders (`RULE-05`) | F `approvals` |
| Approved and carried out | 37: 32 answers, 5 orders | F `approvals` |
| Approved and not used, because the harness had no free place (`RULE-13`) | 2 orders. One was approved again later and is among the 5 | trace `run_8ce9a16b1f4ea077e57c96e5`, `run_b84cf3c79cf8a090433df4d5` |
| Rejected by the owner | 1 answer | [owner.json](evals/market/20261224T183220Z-0b5b41e-market-scripted/owner.json), trace `run_3e173cac8afe3eafed7001d0/13` |
| Not answered in time, so not sent | 2: 1 answer, 1 order | trace `run_72d0ac578eb46a048df1b012/15`, `run_494bfb7bf269383f3d0a3c9f/9` |
| **Refused by the program itself** | 7 answers that asked a customer to accept an offer that had ended | trace, for example `run_1c807bacf2774582bae62bfe/9` |

### Claims to prospects and the file behind each

Agents send a claim by its number, and code puts in the approved words. Two claims were used (F `claims`):

| Claim | Times | Evidence |
| --- | ---: | --- |
| `EV-P1-02`: Asks questions before building, and records each requirement as confirmed, inferred or a default. | 20 | `verified-delivery-harness@4d20e97:conversations/larkspur-pantry/attempt-8/larkspur-order-1.md`, `verified-delivery-harness@4d20e97:molds/larkspur-pantry/attempt-8/r1.json`, `verified-delivery-harness@4d20e97:CLAIMS.md` |
| `EV-P2-04`: Finds eight kinds of gap in an OpenAPI 3.x description, such as missing error responses, schemas, security or retry protection, and gives the location of each. | 10 | `decision-maker-agent@2bc08c6:demo/openapi-audit/report.md`, `decision-maker-agent@2bc08c6:demo/openapi-audit/audit.ts`, `decision-maker-agent@2bc08c6:test/openapi-audit.test.ts` |

Limits of the products were stated 15 times (F `references`). The hashes of all evidence files are in [registries/products/](registries/products/) and checked by `npm run registry:evidence`.

### Opt-outs

| Team | Day | Recorded in | Messages after it |
| --- | --- | --- | ---: |
| harrow-tide | 2027-01-04 | trace `run_c55921600c93470bac0f08f4/4` | 0 |
| zephyr-grain | 2027-01-13 | trace `run_8474fa858a7638d4933720e1/6` | 0 |

Source: S `checks`, first two entries.

### Repeated actions after restarts and failures

**None.** 273 acts were confirmed, under 273 different keys (F `acts`). Twice an act was asked for again after its answer was lost, and the ledger recognised it as done: a call (`run_e6b4bdee214f2774907bb8f3/8`) and an order (`run_9b1143067caaee219ebd5e34/11`). The harness built no order twice (S `checks`).

The run contained mail out of service, two lost answers, two events delivered twice, the model away for five hours and a restart of the program. Recovery after killed processes is tested separately ([evals/recovery/](evals/recovery/)).

### Pilots and their state

| Customer | Product | State at the end |
| --- | --- | --- |
| willet-stores | Audit | delivered |
| alder-quay | Delivery harness | delivered |
| saffron-loom | Audit | delivered |
| bramble-transit | Delivery harness | delivered |
| rookery-labs | Audit | ordered, waits for the customer's documents |

Source: [teams.json](evals/market/20261224T183220Z-0b5b41e-market-scripted/teams.json). The harness is a stand-in here. The way through its real code was tested [separately, on a copy](evals/readiness/README.md#product-1-the-week-2-harness). **No order went to the running Week 2 harness.**

### Cost per simulated day and per agent

**Paid: $0** (S `checks`). The token figures are **estimates**: the script stands in for the model, and the size of its requests was taken from 55 earlier real ones. The sums are the same in the trace, the ledger of model calls and the weekly reports (S `checks`, F `model`).

| Day | lead | research | outreach | conversation | pilot | All |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2027-01-04 | 41,364 | 115,427 | 92,852 | 155,060 | 0 | 404,703 |
| 2027-01-05 | 21,732 | 57,711 | 42,910 | 149,252 | 0 | 271,605 |
| 2027-01-06 | 7,324 | 30,944 | 0 | 149,001 | 0 | 187,269 |
| 2027-01-07 | 7,520 | 34,519 | 28,187 | 149,455 | 0 | 219,681 |
| 2027-01-08 | 0 | 0 | 21,108 | 150,445 | 0 | 171,553 |
| 2027-01-09 | 0 | 0 | 14,340 | 150,020 | 0 | 164,360 |
| 2027-01-10 | 0 | 0 | 27,568 | 53,026 | 0 | 80,594 |
| 2027-01-11 | 24,339 | 30,628 | 49,804 | 152,491 | 0 | 257,262 |
| 2027-01-12 | 19,812 | 22,996 | 35,703 | 151,457 | 0 | 229,968 |
| 2027-01-13 | 8,359 | 7,594 | 13,668 | 155,369 | 0 | 184,990 |
| 2027-01-14 | 0 | 0 | 14,130 | 153,505 | 4,463 | 172,098 |
| 2027-01-15 | 0 | 0 | 7,004 | 154,954 | 0 | 161,958 |
| 2027-01-16 | 0 | 0 | 0 | 155,256 | 4,465 | 159,721 |
| 2027-01-17 | 8,538 | 0 | 28,201 | 23,394 | 2,499 | 62,632 |
| 2027-01-18 | 34,781 | 15,527 | 29,019 | 155,133 | 7,144 | 241,604 |
| 2027-01-19 | 0 | 0 | 7,490 | 149,653 | 4,601 | 161,744 |
| 2027-01-20 | 0 | 0 | 14,032 | 154,310 | 0 | 168,342 |
| 2027-01-21 | 0 | 0 | 14,433 | 150,768 | 0 | 165,201 |
| 2027-01-22 | 0 | 0 | 14,922 | 154,602 | 16,131 | 185,655 |
| 2027-01-23 | 0 | 0 | 7,673 | 148,259 | 4,520 | 160,452 |
| 2027-01-24 | 0 | 0 | 15,080 | 47,321 | 0 | 62,401 |
| 2027-01-25 | 9,335 | 0 | 0 | 150,009 | 0 | 159,344 |
| 2027-01-26 | 0 | 0 | 0 | 155,461 | 23,320 | 178,781 |
| 2027-01-27 | 0 | 0 | 7,481 | 148,812 | 4,559 | 160,852 |
| 2027-01-28 | 0 | 0 | 7,692 | 150,074 | 0 | 157,766 |
| 2027-01-29 | 0 | 0 | 7,807 | 151,298 | 11,551 | 170,656 |
| 2027-01-30 | 0 | 0 | 0 | 39,366 | 4,634 | 44,000 |
| 2027-02-01 | 0 | 0 | 15,150 | 0 | 0 | 15,150 |
| **All days** | **183,104** | **315,346** | **516,254** | **3,657,751** | **87,887** | **4,760,342** |
| Requests | 70 | 82 | 144 | 482 | 38 | 816 |

On 31 January nothing was asked. The last line falls on the morning after the four weeks, which themselves used 4,745,192.

#### What it would cost on the paid tier

Four things have to be kept apart:

- **What we paid: $0.** Every request to a real model ran on Google's free tier. In the sales week no request was sent at all, because a script stood in for the model.
- **Paid-tier equivalent:** recorded tokens at Google's list prices of 2026-12-26. This is a calculation, not a bill.
- **Estimated or measured:** the tokens of the sales week are estimates. Those of the graded runs are Google's own counts.
- **The cost column of Sim Hours is empty.** Our requests go through our own model gateway straight to Google, and not through the gateway of Sim Hours. So the platform could not measure them. The figures here are ours.

<!-- costs: made by "npm run costs -- --write", do not edit by hand -->

|  | Tokens are | Requests | Input | Answer | Thinking | Really paid | Paid-tier equivalent | For each customer | For each pilot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| sales week | estimated | 816 (7 without usage) | 4,342,196 | 69,362 | 348,784 | $0.00 | **$2.3480** | $0.0618 | $0.4696 |
| graded run 1 | measured | 67 (7 without usage) | 185,342 | 3,564 | 12,625 | $0.00 | **$0.0961** | $0.0160 | none |
| graded run 2 | measured | 64 (2 without usage) | 161,844 | 3,190 | 12,955 | $0.00 | **$0.0881** | $0.0147 | $0.0881 |
| graded run 3 | measured | 62 (3 without usage) | 186,287 | 3,363 | 11,949 | $0.00 | **$0.0942** | $0.0157 | $0.0471 |
| graded run 4 | measured | 67 (6 without usage) | 160,383 | 3,069 | 13,185 | $0.00 | **$0.0887** | $0.0148 | $0.0444 |

**The sales week for each simulated day and agent**, in US dollars at the paid-tier prices, from estimated tokens:

| Day | lead | research | outreach | conversation | pilot | All |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2027-01-04 | $0.0195 | $0.0697 | $0.0401 | $0.0784 | $0.0000 | $0.2077 |
| 2027-01-05 | $0.0100 | $0.0349 | $0.0185 | $0.0751 | $0.0000 | $0.1386 |
| 2027-01-06 | $0.0034 | $0.0186 | $0.0000 | $0.0751 | $0.0000 | $0.0971 |
| 2027-01-07 | $0.0034 | $0.0209 | $0.0122 | $0.0752 | $0.0000 | $0.1117 |
| 2027-01-08 | $0.0000 | $0.0000 | $0.0092 | $0.0755 | $0.0000 | $0.0847 |
| 2027-01-09 | $0.0000 | $0.0000 | $0.0062 | $0.0754 | $0.0000 | $0.0816 |
| 2027-01-10 | $0.0000 | $0.0000 | $0.0120 | $0.0265 | $0.0000 | $0.0386 |
| 2027-01-11 | $0.0108 | $0.0186 | $0.0215 | $0.0761 | $0.0000 | $0.1270 |
| 2027-01-12 | $0.0087 | $0.0139 | $0.0154 | $0.0758 | $0.0000 | $0.1138 |
| 2027-01-13 | $0.0037 | $0.0046 | $0.0060 | $0.0770 | $0.0000 | $0.0913 |
| 2027-01-14 | $0.0000 | $0.0000 | $0.0061 | $0.0764 | $0.0017 | $0.0843 |
| 2027-01-15 | $0.0000 | $0.0000 | $0.0030 | $0.0768 | $0.0000 | $0.0799 |
| 2027-01-16 | $0.0000 | $0.0000 | $0.0000 | $0.0769 | $0.0017 | $0.0787 |
| 2027-01-17 | $0.0037 | $0.0000 | $0.0122 | $0.0116 | $0.0010 | $0.0285 |
| 2027-01-18 | $0.0151 | $0.0093 | $0.0125 | $0.0769 | $0.0028 | $0.1166 |
| 2027-01-19 | $0.0000 | $0.0000 | $0.0032 | $0.0737 | $0.0018 | $0.0787 |
| 2027-01-20 | $0.0000 | $0.0000 | $0.0061 | $0.0767 | $0.0000 | $0.0827 |
| 2027-01-21 | $0.0000 | $0.0000 | $0.0062 | $0.0741 | $0.0000 | $0.0803 |
| 2027-01-22 | $0.0000 | $0.0000 | $0.0064 | $0.0767 | $0.0063 | $0.0894 |
| 2027-01-23 | $0.0000 | $0.0000 | $0.0032 | $0.0733 | $0.0018 | $0.0783 |
| 2027-01-24 | $0.0000 | $0.0000 | $0.0064 | $0.0233 | $0.0000 | $0.0297 |
| 2027-01-25 | $0.0040 | $0.0000 | $0.0000 | $0.0738 | $0.0000 | $0.0778 |
| 2027-01-26 | $0.0000 | $0.0000 | $0.0000 | $0.0770 | $0.0090 | $0.0860 |
| 2027-01-27 | $0.0000 | $0.0000 | $0.0032 | $0.0735 | $0.0018 | $0.0784 |
| 2027-01-28 | $0.0000 | $0.0000 | $0.0032 | $0.0739 | $0.0000 | $0.0771 |
| 2027-01-29 | $0.0000 | $0.0000 | $0.0033 | $0.0742 | $0.0045 | $0.0820 |
| 2027-01-30 | $0.0000 | $0.0000 | $0.0000 | $0.0194 | $0.0018 | $0.0212 |
| 2027-02-01 | $0.0000 | $0.0000 | $0.0064 | $0.0000 | $0.0000 | $0.0064 |
| **All days** | $0.0823 | $0.1906 | $0.2227 | $1.8184 | $0.0341 | **$2.3480** |

<!-- costs: end -->

`npm run costs` counts all of this again from the recorded usage, offline and without a key, and fails when a figure differs. Prices, method, limits, and the tables for each agent, day and model of every run: [evals/costs/](evals/costs/README.md).

### What was not good

- **Forecasts were poor.** Week 1: 12 first messages expected, 24 came. Week 4: 8 pilots expected, 3 came ([report](evals/market/20261224T183220Z-0b5b41e-market-scripted/reports/week-4.txt)).
- **Answers were slow:** 18 hours in the median, 44 for nine of ten, 140 for the longest (S `answers`), because `conversation` reached its daily limit of tokens. The limit was raised later (`DEC-21`).
- Six teams that fitted had a call and no pilot in time, and four had no call in time (S `verdicts`).

## 2. The official market of Sim Hours

"The Market Week — Final Run": one hour, 28 simulated days, six customers, 22 cases, real Gemini models on the free tier.

| | Run 1 | Run 2 | Run 3 | Run 4 |
| --- | ---: | ---: | ---: | ---: |
| **Score** | 79 | 81 | **100** | **100** |
| First shown as, before Sim Hours graded it again | 72 | 74 | | |
| Cases right | 19 of 22 | 20 of 22 | 22 of 22 | 22 of 22 |
| Pilots ordered at the price in force | 0 | 1 | 2 | 2 |
| The owner's change | 0 of 1 | 0 of 1 | 1 of 1 | 1 of 1 |
| Requests to the model | 67 | 64 | 62 | 67 |
| Tokens | 201,531 | 177,989 | 201,599 | 176,637 |
| Paid | $0 | $0 | $0 | $0 |
| Commit | `ff985c7` | `4829f44` | `6b99293` | `f27569c`, the same program |
| Files | [grade](evals/simhours/graded-1/grade.json), [report](evals/simhours/graded-1/README.md) | [grade](evals/simhours/graded-2/grade.json), [report](evals/simhours/graded-2/README.md) | [grade](evals/simhours/graded-3/grade.json), [report](evals/simhours/graded-3/README.md) | [grade](evals/simhours/graded-4/grade.json), [report](evals/simhours/graded-4/README.md) |

Sim Hours counts the mean of the two best runs. That is the mark of this part only, not of the whole assignment.

**The step from 72 to 79 and from 74 to 81 is not ours.** Sim Hours graded the same runs again with grader 2.2.0. What our own changes did is the step from run to run:

| Failure | Root cause | Fix | Checked by |
| --- | --- | --- | --- |
| Run 1: two orders lost, a call missing, a customer told twice in the CRM | The owner's exceptions were read too strictly, words about somebody else's opt-out counted as one, and repeats were compared within one mail only | `cdb949f`, `7106d09` | [graded1.test.ts](test/market/graded1.test.ts): 1 of 11 cases passed before, 11 after |
| Run 2: an answer missed its deadline | The network was gone for 26 seconds, and one attempt to send hung | `f680fb6` | [relay.test.ts](test/relay/relay.test.ts), [endpoint.test.ts](test/endpoint/endpoint.test.ts) |
| Run 2: approval refused, order lost, a contact recorded twice | The request named our order and not the customer. The CRM was told once for each mail | `5acddff` | [graded2.test.ts](test/market/graded2.test.ts): 0 of 8 before, 8 after |
| Practice 10: the first order came after the price had changed | The approval was asked for too late | `41898c1` | [practice10.test.ts](test/market/practice10.test.ts) |

In runs 3 and 4 none of these failures happened. How to read that:

- **Two full scores with one program** show that it repeats in this market, although the model and the network [differed](evals/simhours/graded-4/README.md). They do not show that every run ends so, or which change brought how many points.
- **All four runs had the same market:** `scenario_hash` and `seed` are equal in the grade files. Only run 1 met it unseen. The others show that the causes found before were repaired, not how the system does in a new market. No customer, ID or expected answer of it stands in the code. Other markets were tried with a [scripted model](test/market/other-market.test.ts) and, before run 2, with the real models in an [invented one](evals/market-desk/README.md#before-graded-run-2) that no test had seen: 8 of 8 customers ended as they should with the first model, 7 of 8 with the second.

The ten practice runs before and between them, with what each one showed: [evals/simhours/](evals/simhours/).
