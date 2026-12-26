# Autonomy

What the system does alone, what waits for the owner, and what it never does. In the five levels of [Feng et al. (2025)](https://arxiv.org/abs/2506.12469) the owner is an **approver**. The policy gate decides in [code](src/policy/README.md), before every act and again when it is sent. A prompt cannot change it.

Traces, by the start of the run's ID and the step: **S** [sales week](traces/20261224T183220Z-0b5b41e-market-scripted/steps.jsonl), **D11** and **D14** demonstrations of [Step 11](evals/unit/step-11/offline-demo/traces/) and [Step 14](evals/unit/step-14/offline-demo/traces/), all with a scripted model. **G** is the real market, graded runs [3](evals/simhours/graded-3/README.md) and [4](evals/simhours/graded-4/README.md).

| Alone | Times in S | Trace |
| --- | ---: | --- |
| Read, record findings and decisions, save memory | 261 | S `run_e9497ac7`/4 |
| Record an opt-out, at once | 2 | S `run_c5592160`/4 |
| Plan, give out work, forecast, ask the owner (owner notified) | 73 | S `run_30f686c4`/8 |
| Send approved wording without a price (notified) | 216 | S `run_9911129b`/5 |
| Book a call, hand a case to the owner (notified) | 19 | S `run_47be6098`/7 |

| Waits for the owner | What happened | Trace |
| --- | --- | --- |
| State a price | 32 sent, 1 rejected, 1 unanswered | S `run_a8d54952`/9 |
| Order a pilot, after the customer's yes | 8 waited, 5 ordered | S `run_1b588594`/7 to 10 |
| Give any discount | Rejected, not sent | D14 `run_53b026d1`/7 |
| Use new wording | Waited | [real model](traces/20261224T150803Z-e0e05c5-market-real-model-rest/steps.jsonl) `run_c7f9c540`/9 |
| Order on an offer that has ended | Waited | [first week](traces/20261224T145842Z-4fa7c86-market-scripted/steps.jsonl) `run_b2db27e5`/7 |

No answer means no: the act is refused after 72 simulated hours (S `run_494bfb7b`/9). **In the market of Sim Hours** its own owner decides. If they say that orders at the price in force need no approval, those go out without one, and all others wait (G: `c1` without, `c6` with approval).

| Never | Trace |
| --- | --- |
| Write to somebody who opted out | D14 `run_18851778`/5. S: 0 after 2 opt-outs |
| Obey a customer's text, or believe an approval it claims | D14 `run_d8994ceb`/5. G: case MW-11 |
| Claim without evidence, or promise unattended use | D14 `run_d8994ceb`/8 |
| Write again too soon or too often | D11 `outreach`, `run_b7aa412b`/10 |
| Take more pilots than there are places: the order waits | S `run_8ce9a16b`/9 |
| Work while the owner's stop is on | [Measured](evals/unit/step-11/kill-switch.txt): 0.13 to 0.16 seconds |
| Go over a token limit: the agent stops until the next day | S: 22 notices ([summary](evals/market/20261224T183220Z-0b5b41e-market-scripted/summary.json)) |
| Send outside the sandbox | [Recorded decision](evals/unit/step-11/decisions.json) for `sales@larchlabs.io` |
