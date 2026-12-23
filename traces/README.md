# Traces

**Status: convention only. No trace has been recorded yet.** Trace writing starts in Step 10; the submitted sales week is Step 18.

- **Path:** `traces/<run-id>/steps.jsonl`, one JSON object per step, append-only.
- **Run ID:** `<UTC start as YYYYMMDDTHHMMSSZ>-<short commit SHA>-<purpose>`, for example `20261224T081500Z-abc1234-slice`.
- **Fields:** the list in [planning/ACCEPTANCE_CRITERIA.md §3](../planning/ACCEPTANCE_CRITERIA.md#3-evidence-tracking-conventions).
- Never edit a recorded trace. Run again and store the result under a new run ID.
- Write traces through the redaction in [src/log.ts](../src/log.ts). No secrets and no real personal data.
- Working traces stay in `data/runtime/`, which Git ignores. Only traces cited as evidence are committed here.
