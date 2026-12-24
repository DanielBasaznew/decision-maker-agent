# Simulated market

**Status: built in Step 17.** 38 invented teams, a scripted owner and a four-week cycle. The first recorded run is the baseline in [evals/market/](../evals/market/).

| File | Content |
| --- | --- |
| `prospects/<team>.json` | One team: listings, person, need, budget, hidden facts, objections, behaviour, and `truth`, which only the count of the results reads |
| `owner-script.json` | How the simulated owner decides, its hidden rule, its correction, the price change, its days away and its stop |
| `cycle.json` | The 28 days, the speed of the harness and the planned failures |

[schema.ts](../demo/market/schema.ts) defines and checks the form.

- **Teams:** 12 for the delivery harness, 10 for the audit, 8 that nothing fits, and 8 with an ambiguous fit.
- **No chance is involved:** there is no random seed, because the same commit gives the same messages and results.
- **Cases:** opt-out, discount, a capability we do not have, hidden instructions, silence and a return after weeks, a contradiction, a conditional yes, somebody who may not decide, a colleague who writes, another time zone and a company that is listed twice.
- **Hidden facts are test data.** A person tells one when a message asks for it, and none while their own question is open ([people.ts](../demo/market/people.ts)). A test checks that no request to a model holds one before that.
- **The owner is simulated.** It signs as `simulated-owner` in a copy of the registries that lives only for the run. None of its decisions is a decision of the real owner.
- **Failures:** mail out of service, a lost answer of the mail service and of the harness, the model away for five hours, events that arrive twice, and a restart of the program.
- All companies and people are invented, and all addresses end in `.example`.

`npm run demo:market -- <new folder>` tries a run in about a minute, offline. `npm run demo:market -- --record` records one from a committed state.
