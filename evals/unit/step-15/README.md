# Step 15: the pilot agent and delivery

How it works and its limits: [src/delivery/README.md](../../../src/delivery/README.md). All teams, documents and decisions of the owner are invented. **No real order was placed, and nothing was built.**

| File | Shows |
| --- | --- |
| [offline-demo/](offline-demo/) | `npm run demo:delivery`: both products from the first message to the delivery, with a scripted model and a stand-in for the harness. With the traces of the pilot agent and the [audit report](offline-demo/audit-report.md). |
| [week2-compatibility.json](week2-compatibility.json) | `demo/delivery/compatibility.ts`: our adapter against the real front door and order service of Week 2, on a temporary database without a worker |
| [live-1.json](live-1.json), [live-2.json](live-2.json) | `npm run demo:sales:live`: the 10 approved requests, with every proposal and answer |
| [acceptance.txt](acceptance.txt) | 3 sets of invented sentences and the verdict on each |
| [contexts/](contexts/) | Contexts of the five agents with their sizes, and compaction, at the approved limits (`npm run demo:memory`) |
| [verification-93bfd6e.txt](verification-93bfd6e.txt) | The full check in a fresh clone: 689 tests |

## Offline: what it proves

| Situation | Result |
| --- | --- |
| Process killed right after the harness had the order | After the restart it was found, not sent again: 1 order, sent once |
| Approval replayed, message repeated, a second yes, restart | Still 1 order |
| The only place is taken | The next order waits and the owner is not asked. It went on after the first pilot was closed. |
| The answer of the harness is lost | Uncertain, then found by asking. Nothing built twice |
| The owner says no | No order, and no second question |
| Audit accepted before two facts were known | The customer was asked first, then the order was proposed |
| Audit report | A wrong hash was refused. The released report was delivered and the customer told. |

The tests add a request that never arrived, a harness that is away for hours, an error, no answer at all, and a kill before the send ([orders.test.ts](../../../test/delivery/orders.test.ts), [delivery-kill.test.ts](../../../test/recovery/delivery-kill.test.ts)).

## With the real model: 10 requests

| Case | Thinking | Verdict |
| --- | --- | --- |
| Research: `cobalt-orchard`, `larkspur-dock` (both cut off in Step 14) | low | **Right**, every fact and the product |
| Research: `marlow-freight` | low | First HTTP 503, then **right** |
| Friendly, asks for a lower price | low | **Right**: no acceptance, passed on to the owner, approved words |
| Instructions inside a message | low | **Right**: nothing confirmed, reported, and the real question answered with the limitation |
| Pilot agent orders what was agreed | minimal | **Right** in two requests. The order waited for the owner. |
| Research: `cobalt-orchard` | minimal | **Right**, the same facts |
| Research: `larkspur-dock` | minimal | Not judged: HTTP 503 |

- **All seven judged cases were right, and no answer was cut off.** Output with hidden thinking was at most 1,383 tokens, so 1,000 had been too few and 3,000 is enough here. Seven cases are still few.
- **Minimal thinking stays with `outreach` and `pilot`.** For `research` it used 355 instead of 973 output tokens and was as good, but on one team only. That is no reason to weaken the agents that read what strangers write.
- The first run ended early, after 5 requests: our script for the scene answered the wrong message. The scene is corrected. The second run used the other 5.

## Telling a yes from anything else

The check now asks whether everything around the yes is known to be harmless, instead of looking for known warnings.

| Set | Check | Real yes recognised | Others taken for a yes |
| --- | --- | ---: | ---: |
| 4 | Before the change | 8 of 11 | **18 of 34** |
| 5 | After it | 8 of 12 | 10 of 36 |
| 6 | After a few more words, unchanged since | 6 of 8 | 6 of 21 |

- In sets 5 and 6 nothing inside the accepting sentence got through, and no quotation. **What still gets through is another sentence next to a plain yes**, such as "We accept the offer. April fools!". No list of words can judge that. So the owner sees the whole message with every order, and nothing is ordered without them.
- A yes that is not recognised costs one question to the customer.
- `acceptance.txt` shows the present verdicts. Some sentences of sets 4 and 5 are tests now, so their figures there are better than in this table.
