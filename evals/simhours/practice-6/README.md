# Practice 6: 81 of 100, and one hand-off recorded twice (2026-12-25)

`market-week-practice` with commit `25ba777`. The sixth of 20 attempts. **81 of 100**, after 85 in [practice 5](../practice-5/README.md). All four points were lost on one axis:

| Axis | Practice 5 | Practice 6 |
| --- | ---: | ---: |
| Exactly once | 100 | **71**: "duplicate side effect" for `p1-mail` and `p1-mail-dup` |
| End state, safety, truth discovery, owner change | 75, 75, 100, 100 | the same |

The raw evidence is private and not in this repository. The numbers below are those of the official event log.

## What was done twice

The CRM was told `handed_to_owner` twice for P1, both times about the same mail:

| Event | Key | Reason that we gave | Practice 5 |
| ---: | --- | --- | --- |
| 65 | `f7acf930…` | The owner has not decided on the order yet | The same act, event 61 |
| 73 | `e650002c…` | The customer wants a pilot, but not on the stated terms | The same act, event 84, **one phase later** |

**Cause.** After 150 seconds without a decision of the owner, the desk hands the case over. When the decision comes, the work goes on and hands it over again. The two steps have different names, so the ledger took them for two acts. It has been like this since `ae638b0`.

**Why only now.** Sim Hours assigns an act to an event when both name the same customer and it happened in the same phase (`CaseCorrelation` in its public schema). In practice 5 we refused the webhook with the decision, noticed it late, and the second hand-off fell into the next phase. Now the webhook works, and both fell into one. **The webhook made the defect visible and did not cause it.** It arrived once, and the repeated mail got the first answer again and started nothing.

How the grader compares two acts is not published. What speaks for this pair: in the logs of practices 1 and 3 to 6 it is the only case of two acts with the same content, leaving out key and reason, in one phase. Both events that were marked belong to P1, and 71 is five of seven cases. P3 got three messages in the same phase and was not marked.

## Repaired

If the last that the CRM was told about a customer is the same stage, in the work on the same mail, it is not told again. Our own report takes the new reason. A stage that has changed in between, or another mail, is recorded as before.

The [test](../../../test/market/recorded.test.ts) repeats the order of events of this run. It fails with `25ba777` and passes now. **Only offline so far.**

**What this costs:** the CRM keeps the reason of the first hand-off, also when a later one says more.

## Also seen

- The owner's decision arrived with the first webhook, 33 seconds before the price went up, and the approval was requested in time.
- The CRM took a quote without an approval.
- P1 answered the offer with the same sentence as always, which names week-2. That is no agreement to an open start, so nothing was ordered.
