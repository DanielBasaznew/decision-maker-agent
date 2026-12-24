# Step 16: persistent operation, learning and reports

How it works and its limits: [src/schedule/README.md](../../../src/schedule/README.md). Everything here is offline: a script stands in for the model, the owner and customers are invented, and the harness is a stand-in. **No simulation was started, no real order was placed, and no request went to a model provider.**

| File | Shows |
| --- | --- |
| [offline-demo/](offline-demo/) | `npm run demo:operation`: four weeks of operation, with the reports [week 1](offline-demo/week-1.md), [2](offline-demo/week-2.md), [3](offline-demo/week-3.md), [4](offline-demo/week-4.md) and the trace of every agent task |
| [acceptance.txt](acceptance.txt) | 70 invented messages and the verdict on each |
| [week2-compatibility.json](week2-compatibility.json) | `demo/delivery/compatibility.ts`: sending the same order again, against the real code of Week 2 on a temporary database |
| [verification-caa0f01.txt](verification-caa0f01.txt) | The full check in a fresh clone: 729 tests |

## Four weeks without anybody starting the agents

Business time moved 31 times, each time by a call of the real endpoint, and no recorded step has another time. The demonstration plays only the simulation, the customers, the owner and the harness, and checks every line of this table itself.

| Situation | Result |
| --- | --- |
| Six directory records arrive | Research, a forecast, then three first messages |
| The same state is looked at 50 times more | No request to the model, nothing sent |
| Process killed while it waited for the model | The run went on after its lease ended. The call was booked once. |
| Nobody answers a request | Reminder, expiry, nothing sent. The owner is told that the customer still waits, and starts the task again. |
| A team is silent | One reminder and one last message at the allowed times, then none |
| The owner rejects an answer, then corrects the agent | The second answer follows the reason. Later answers to other teams follow the correction. |
| The price is raised while an answer waits | The old request cannot be approved any more. The new one has the new price. |
| The daily quota of the provider is used up | The run waits in real time. Another simulated event starts nothing. It goes on after the reset. |
| Kill switch on while a message arrives, a week ends and the program restarts | No act, request, notice, report or step until the owner resumes. Then each thing happens once. |
| Offers that nobody accepted | Four notices, no message |
| All events again after a restart | The first answers, no second effect |

28 heartbeats, 26 of them without a model. 114 scripted requests, 26 messages, 1 order.

The script guesses its first forecast and rests the second one on the result of the first. That shows that results and corrections reach the agents. **It does not show that a real model learns from them.**

Two faults were found by reading what this demonstration wrote, and repaired: a task that ended without its message was reported to nobody, and the report counted a decision made at the same simulated moment as a correction on the wrong side.

## Telling a yes from anything else

The check now needs every sentence of the message to be known as harmless, not only the one that accepts. The 70 messages were written before the change and tried once.

| Check | Real yes recognised | Others held back |
| --- | ---: | ---: |
| Of Step 15 | 20 of 20 | 43 of 50 |
| Of Step 16 | 17 of 20 | **50 of 50** |

A yes that is not recognised costs one question. The same author wrote the messages and the check, so real customers will use words that neither knows. That is why every order still needs the owner.

## Sending an order again

| Assumption | What the code of Week 2 does | What we do |
| --- | --- | --- |
| The same order again changes nothing | True only within one `run_id` and while its database is kept | The `order_id` and the `run_id` stay the same for one order |
| A signed request is worthless after five minutes | Five minutes is a setting, from 1 second to one hour | **After six minutes without a clear answer the order goes to the owner.** It is never sent again by itself. |
