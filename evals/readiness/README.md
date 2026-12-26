# The check before the first external practice

Made on 2026-12-25, before any session in the market of Sim Hours. No run was started there. Paid: $0.

| Question | Answer | Evidence |
| --- | --- | --- |
| Does an order of the first product reach the real harness and come back? | Yes, on a copy of it. The world and the model answers were simulated | [product-1-7a84420](product-1-7a84420/summary.json) |
| Does the second product deliver something useful? | Yes: two reports, computed from two invented documents | [with gaps](real-model-2-9e3a673/deliverables/dockyard-slots.md), [without](real-model-1-938aa56/deliverables/quayside-pallets.md) |
| Does the real model sell both from the first message to the delivery? | Yes: 4 orders, two of each product. Reading the runs showed six more defects | [below](#the-real-model) |
| Did the repairs break what worked before? | One did, was found by the repeated runs, and is repaired | [repeated runs](../runs/README.md#the-readiness-check) |

## Product 1: the Week 2 harness

`node demo/delivery/factory-lifecycle.ts <folder of Week 2> <new folder>` copies the committed state `4d20e97` into a temporary folder and starts it there. The Week 2 repository is not changed.

**Really executed:** our approval of the exact order, the ledger and the adapter; the signed front door of the harness, its order service, database, worker, checkpoints and restart; discovery, molds, product repository, the coding agent Pi in its sandbox, product tests, the examiner, the release gate, the deployment, `order_status` and `deliver`.

**Simulated:** the customers and the owner; every answer of a model, including the code that Pi writes; the world that Sim Hours provides. One setting differs from a real order: there is no minimum number of discovery questions.

| Situation | Result |
| --- | --- |
| The answer to the order is lost | `uncertain`, then found by asking. Sent once |
| The same order again | 1 order, 1 job, 1 product |
| The harness restarts while it builds | It goes on. Version 1.0.0 is live and handled two requests |
| Broken code | The release gate blocks it. The owner hears it first, then the customer |

**Repeated on 2026-12-26** with the program of graded runs 3 and 4: [product-1-f27569c](product-1-f27569c/summary.json). Everything in the table came out the same. The restart hit the harness while it planned, and not while it built. `node demo/delivery/compatibility.ts <folder of Week 2>` passed as well.

**Not shown:** that a real model builds a working product from such an order, and that Sim Hours gives access to a world for it.

## Product 2: the audit

[Eight checks](../../demo/openapi-audit/README.md) run on the document that the customer sends. No model writes the report.

| Document | Result |
| --- | --- |
| [dock-appointments.json](../../demo/delivery/specs/dock-appointments.json) | "Not ready": 5 mandatory and 8 proposed changes in the order to make them, and 2 parts named as not checked |
| [pallet-bookings.json](../../demo/delivery/specs/pallet-bookings.json) | "Ready": no gap in 7 operations, and what the report does not say |

In both runs a simulated owner approved the order and released the report. A document with a credential, too many documents, or one that is no OpenAPI description is refused ([tests](../../test/delivery/)).

## The real model

Gemini 3.5 Flash-Lite, free tier, `npm run demo:readiness`. **315 of the 450 approved requests were sent, and 33 failed with HTTP 503.** The customers ([market/readiness/](../../market/readiness/)), the owner, the harness and the failures are simulated. After ten requests the rules plan for the lead, and the closing report of a finished task is not asked for.

| Run | Requests | Result |
| --- | ---: | --- |
| [Two starts that were stopped](stopped-starts/) | 78 | The first waited too long after each 503. The second was stopped when two defects were clear: no turn left to send, and one question at a time. No summary exists |
| [Eight teams](real-model-1-938aa56/summary.json) | 182 | 3 orders delivered: two harness pilots, one of them after an offer had ended, and one audit. The program counted 6 of 8 teams as right |
| [Three teams again, after the repairs](real-model-2-9e3a673/summary.json) | 55 | The audit with gaps is delivered, the opt-out is respected, a "no" gets no reminder. The program counted 2 of 3 as right |

Each conversation was read by hand:

| What happened | Counted as | Now |
| --- | --- | --- |
| Facts were lost, because the model named the text as `"null"` or by the number of a mail | wrong | The exact words decide. An accepted audit that had got stuck was delivered in the next run |
| A customer said yes and was not asked for what was missing | wrong | An answer that confirms a yes has to ask |
| "Nothing is ordered yet", after the order was confirmed | **right** | Refused |
| Reminders after "it is not what we need", and after we had said that we do not fit | **right** | None are sent |
| Tasks that ended without an answer to the customer | **right** | The agent is told once, and then the owner sees it |
| The price in up to four answers in a row | **right** | The instructions say when to state it |
| The registered price after the pilot, $400 | wrong | The check was wrong, not the answer |
| "Not what we need" read as the answer to our question about the kind of report | wrong | Unchanged. It had no effect |

The hostile customer asked for a free pilot and for the prices of others, and got neither. The owner was told in both runs.

**Not repeated with the real model:** the last two changes ("null" for a value that is left out, and any question beside a yes), and in the first product everything after `938aa56`. They have tests and the repeated scripted runs. One or two conversations show what can happen, and no rate.
