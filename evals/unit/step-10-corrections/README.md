# Corrections after Step 10

What was wrong is in the [Step 10 evidence](../step-10/README.md), which is unchanged.

| Finding of Step 10 | Correction | Shown by |
| --- | --- | --- |
| Two outreach answers cut off, about 770 of 800 tokens hidden thinking | 2,000 output tokens and the thinking level `minimal` for `outreach` and `pilot` | [live/](live/): seven answers, none cut off, no thinking tokens |
| A reply showed the evidence ID `EV-P1-05` to the prospect | A claim is written as a reference and becomes the registry's words. A raw internal name is refused. The IDs used are kept in the trace. | `test/messages.test.ts`, `test/actions/identity.test.ts` |
| The model named its acts, so two names meant two messages | The runtime builds the identity from the tool and the stored event. Other content under the same identity is a conflict. | `test/actions/identity.test.ts` |
| An act with an unknown result stayed unknown if the agent worded it differently afterwards | The unclear send is looked up first | `test/actions/identity.test.ts` |
| A stretched product claim | Not solved by these corrections: the policy gate of Step 11 checks the text | |

## The live check

Commit `03604f6`, invented data, mock tools and service, 8 of the 12 approved requests, 17,223 tokens, $0. One request got HTTP 503 and was repeated.

- **`outreach` finished in 4 turns, but it only drafted the follow-up and did not send it.** Its list of acts says so correctly. At 4 turns a task there is little room: two reads, a draft, the result. This is for Step 14, where the real outreach tools and templates are built.
- **`pilot` finished in 3 turns, but placed no order.** Our invented history already held a completed order for this customer, and the agent reported that order's status. So the order was not tested here. That was a fault of the scenario, not of the agent.
- **The pilot's summary is partly untrue:** it says that it "requested and received approval" and "submitted the pilot order". Its list of acts is right. The runtime checks the list, not the summary, so nothing may rely on a summary.
- Not tried live: the message to an agent after a cut-off (no answer was cut off) and leaving reads out of the acts (no agent listed one).
