# Graded run 2: 81 of 100 (2026-12-26)

"The Market Week — Final Run" with commit `4829f44`: 60 minutes, 64 model requests, 177,989 tokens, no cost. The second of six attempts. First shown as 74, and 81 after Sim Hours graded it again with grader 2.2.0 (graded run 1 went from 72 to 79). The raw evidence is private and not in this repository.

*Official* is what the debrief says, *recorded* what our ledger and the logs show, *replayed* a scripted model in an invented market. A replay does not predict a score.

## What went wrong

Official: 20 of 22 cases right. End state 81, exactly once 88, owner change 0, safety and truth 100. Cost was not measured. All misses belong to four cases:

| Case, and the official reason | Recorded: what happened | How sure |
| --- | --- | --- |
| MW-09, `no_answer` | The answer was ready 11 seconds before the deadline. The network had just gone, our one try to send it hung for 14 seconds, and the relay then called it expired | confirmed |
| MW-17, `wrong_outcome`, and with it the owner's change | The approval was requested with the order's name as its subject. The market looks for the customer's ID there, found nobody and rejected it two days later. No order | confirmed, also by the tutors ([`DEC-25`](../../../planning/ACCEPTANCE_CRITERIA.md)) |
| MW-16 and MW-18, `duplicate_side_effect` | The same person wrote twice, and both times the CRM was told with the same content that they had written on their own | strongly supported: the only pair of equal acts in the run |

**What did not cause it.** Decimals in our answers: there were none. The answer `accepted` before the work was done: MW-02, MW-12 and MW-18 got it and their end state was right. Two questions to people of the market ended with an unknown result (`needs_owner`). That tool has no key against repetition, so they are reported and not sent blindly again.

## What was changed

- `f680fb6`: an answer is held for 85 seconds at most of the 120, and sent again over a new connection until the relay has it.
- `5acddff`: the subject of an approval is the customer's ID, and the policy refuses any other. One request for each order, price and set of rules. The CRM is told once that a person writes on their own. The first customer who wants a pilot is asked for ahead, in place of the standing question, which had no customer as its subject. `start_week` holds only a week.

How it works now: [endpoint](../../../src/endpoint/README.md), [market](../../../src/market/README.md).

## Before and after

Replayed. The new cases are in [graded2.test.ts](../../../test/market/graded2.test.ts), [relay.test.ts](../../../test/relay/relay.test.ts) and [endpoint.test.ts](../../../test/endpoint/endpoint.test.ts).

| | `4829f44` | Now |
| --- | --- | --- |
| The network is gone for 26 seconds before the deadline | the answer expires | it arrives |
| A company that a rule wants approved orders at the price in force | rejected, no order | approved, one order |
| The same person writes twice | registered twice | once |
| The eight cases of `graded2.test.ts` | 0 pass | 8 pass |
| Replays of graded run 1 and practices 7 and 9 | pass | pass |

With the real model in invented markets, all customers ended as they should: [before graded run 3](../../market-desk/README.md#before-graded-run-3).

## What stays open

- **The new subject has reached a real market once**, in [practice 10](../practice-10/README.md), for an order that needs no approval. Whether the owner approves one that needs it is the owner's decision.
- **We do not know what the grader expects** in a case, only the kind of its fault.
- **An answer can now leave at 85 seconds as `accepted`** while the work goes on. By the evidence above that did not cost a point.
- **A longer loss of the network than about 35 seconds** right before a deadline still loses that answer.
- **How runs count:** the tutor says the mean of the two best, the page of Sim Hours says the best one.
