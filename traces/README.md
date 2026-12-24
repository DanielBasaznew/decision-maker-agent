# Traces

**Status: the executor writes traces since Step 10, into the table `trace_steps`.** [trace.ts](../src/executor/trace.ts) exports them in the form below. Examples are in [evals/unit/step-10/evidence/](../evals/unit/step-10/evidence/). The runs here are from the [simulated market](../evals/market/README.md): three with a scripted model, two with the real one. **The submitted sales week is [`20261224T183220Z-0b5b41e-market-scripted`](20261224T183220Z-0b5b41e-market-scripted/steps.jsonl).** The folders with `real-model-compare`, `-plan`, `-late` and `-talk` belong to the [evaluations](../evals/runs/README.md#the-real-model) and hold only the lines of the real model.

- **Path:** `traces/<run-id>/steps.jsonl`, one JSON object per step, append-only.
- **Run ID:** `<UTC start as YYYYMMDDTHHMMSSZ>-<short commit SHA>-<purpose>`, for example `20261224T081500Z-abc1234-slice`.
- **Fields:** the list in [planning/ACCEPTANCE_CRITERIA.md §3](../planning/ACCEPTANCE_CRITERIA.md#3-evidence-tracking-conventions).
- Never edit a recorded trace. Run again and store the result under a new run ID.
- Write traces through the redaction in [src/log.ts](../src/log.ts). No secrets and no real personal data.
- Working traces stay in `data/runtime/`, which Git ignores. Only traces cited as evidence are committed here.
