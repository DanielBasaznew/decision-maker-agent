# Evaluations and test evidence

**Status: all folders hold results.** Start with the [readiness check](readiness/README.md), [FAILURES.md](../FAILURES.md), the [repeated runs](runs/README.md) and the [sales week](market/README.md).

| Path | Content | Step |
| --- | --- | --- |
| `unit/step-NN/` | Recorded output of the verification commands for a step (implementation evidence). Step 8 adds `evidence/`: example contexts, permissions, forgetting and compaction sizes from `npm run demo:memory`. Step 10 adds traces of the offline demonstration and of the live trials. Step 11 adds policy decisions, owner's answers and the kill switch. Step 13 adds discovery on an invented market, offline and with the real model. Steps 14 and 15 add sales conversations and delivery in the same way. Step 16 adds four weeks of operation with the weekly reports. | 5 onward |
| `cases/<id>.json` | 39 case definitions with `source_type` and `source_ref`: owner rules, interim scenarios, two markets, traces. What a case checks is in [checks.ts](../demo/evals/checks.ts) and [scenarios.ts](../demo/evals/scenarios.ts). | 18 |
| `runs/<version>-<sha>/summary.json` | Repeated-run results, including `pass^k`, and the runs with the real model. [Results](runs/README.md) | 18 |
| `contracts/` | Results of our own contract checks and of the official ones. In `operator-v1/`, `local-check.json` is ours and `official-check-1.json` (8 of 9 rules) and `official-check-2.json` (all 10) are the official ones. | 12, 15, 19 |
| `unit/pre-step-NN/` | Findings and verification of an audit between two steps | before 9 |
| `recovery/` | Crash, duplicate and outage results | 7, 10, 11, 16, 18 |
| (no folder `scenarios/`) | The interim scenarios are cases like the others, `EVAL-SCEN-…`, so their results are in `runs/`. Before and after: [FAILURES.md](../FAILURES.md) | 18 |
| `benchmarks/` | Single-agent and multi-agent comparison. [Results](benchmarks/README.md) | 18 |
| `readiness/` | The check before the first external practice: an order at a copy of the real harness, two audit reports, and the runs with the real model. [Results](readiness/README.md) | before 19 |
| `market-desk/` | The market desk with the real models in an invented market, the test of the second model, and repeated runs with faults (scripted). [Results](market-desk/README.md) | 19 |
| `market/`, `simhours/` | Local market runs and exported Sim Hours records. `market/sales-week-figures.json` holds the figures of [RESULTS.md](../RESULTS.md), counted from the trace; `simhours/graded-*/grade.json` are extracts of the official grades | 17 to 19 |
| `costs/` | What the recorded model use would cost on the paid tier, with prices, method and limits. Counted again by `npm run costs` from the trace of the sales week and `simhours/graded-*/usage.jsonl`, which has one line for each request: time, agent, model and tokens, no content | 20 |

- Automated tests live in `test/`. This folder holds their recorded results, not the tests.
- Every result names the commit it ran on, the command and the exit code. Failed runs are kept.
- Save recorded output as `.txt` or `.json`, because Git ignores `*.log`.
- Never edit a recorded result. Run again and add a new file.
- Case ID prefixes and integrity rules: [planning/ACCEPTANCE_CRITERIA.md §3](../planning/ACCEPTANCE_CRITERIA.md#3-evidence-tracking-conventions).
