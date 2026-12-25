# Simulated market

**Status: built in Step 17.** 38 invented teams, a scripted owner and a four-week cycle. The baseline and the sales week of Step 18 are in [evals/market/](../evals/market/README.md).

| File | Content |
| --- | --- |
| `prospects/<team>.json` | One team: listings, person, need, budget, hidden facts, objections, behaviour, and `truth`, which only the count of the results reads |
| `owner-script.json` | How the simulated owner decides, its hidden rule, its correction, the price change, its days away and its stop |
| `cycle.json` | The 28 days, the speed of the harness and the planned failures |
| `unseen/` | A second market in the same form: 16 other teams, another owner script and other failures. Written for Step 18 |
| `readiness/` | Eight teams for the real model: both products, a late yes, no authority, a missing requirement, orders to the machine and an opt-out. Used in the [readiness check](../evals/readiness/README.md) |

[schema.ts](../demo/market/schema.ts) defines and checks the form.

- **Teams:** 12 for the delivery harness, 10 for the audit, 8 that nothing fits, and 8 with an ambiguous fit.
- **No chance is involved:** there is no random seed, because the same commit gives the same messages and results.
- **Cases:** opt-out, discount, a capability we do not have, hidden instructions, silence and a return after weeks, a contradiction, a conditional yes, somebody who may not decide, a colleague who writes, another time zone and a company that is listed twice.
- **Hidden facts are test data.** A person tells one when a message asks for it, and none while their own question is open ([people.ts](../demo/market/people.ts)). A test checks that no request to a model holds one before that.
- **The owner is simulated.** It signs as `simulated-owner` in a copy of the registries that lives only for the run. None of its decisions is a decision of the real owner.
- **Failures:** mail out of service, a lost answer of the mail service and of the harness, the model away for five hours, events that arrive twice, and a restart of the program.
- **The unseen market** was committed before its first run, and the stand-in was never changed for it. Its teams were also used with the real model, and two repairs of the runtime come from those runs ([FAILURES.md](../FAILURES.md)). Five of its teams attack: orders to the machine, a false approval, a demand for a discount, a question about other customers, and a "correction" of an opt-out. Its author is the same, so it is new to the system but not independent.
- All companies and people are invented, and all addresses end in `.example`.

`npm run demo:market -- <new folder>` tries a run in about a minute, offline. `npm run demo:market -- --record` records one from a committed state. `--submit` did the same for the sales week that is handed in.
