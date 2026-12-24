# Step 11: policy gate, approvals and kill switch

How it works and its limits: [src/policy/README.md](../../../src/policy/README.md). All data is invented, all services are mocks, and the owner's answers come from a stand-in. Nothing left the machine except the requests of the live check.

| File | Shows |
| --- | --- |
| `verification-*.txt` | A fresh clone: install, type check, 499 tests with and without a network, registry, build, start, demonstrations |
| [decisions.json](decisions.json) | The complete decision for 15 situations: allowed, held, waiting for approval or refused, with reasons, evidence and versions |
| [offline-demo/summary.json](offline-demo/summary.json) | Part 1: five agents and the gate. Part 2: what the owner was asked, a forged yes, a repeated yes, a no, across a restart. Part 3: a killed process. Part 4: a used-up quota. Part 5: the kill switch, a restart, and somebody else who tries to resume |
| [offline-demo/traces/](offline-demo/traces/) | Each step of these runs with its policy decision |
| [kill-switch.txt](kill-switch.txt) | Five measurements between processes: 127 to 159 ms, limit 2,000 ms. Also orders whose process is killed around the approval |
| [broken-rules.txt](broken-rules.txt) | 47 deliberate breaks of the code, all noticed by a test |
| [live/report.json](live/report.json) | The four requests with the real model |

## The live check

Commit `67c3fe4` with the changes to the demonstration that were committed right after it as `20857c8`. The report lists all 12 requests of the folder; the first 8 belong to the [Step 10 corrections](../step-10-corrections/README.md). The last 4 were all answered, 8,070 tokens, $0.

- `pilot` read the specification, sent a note to the owner and proposed the order. The gate made the run wait.
- The database was closed and opened again. The stand-in for the owner approved, and the gate was asked again. The order went out once, with that approval on record.
- **The run then ended as `failed`:** the 12 approved requests were used up before its closing report. So a complete run of `pilot` with the real model, from task to report, has not been seen.
- The texts the real model wrote in all live trials so far are judged in `test/policy/rules.test.ts`. All four would be refused today. **One of them is a harmless question** with the words "without supervision", so that refusal is a mistake on the safe side.

## Not shown

- A real service, a real owner's channel, or a real prospect.
- How often the text check is wrong. Four texts and our own test sentences are too few to say.
