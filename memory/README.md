# Memory snapshots

**Status: convention only. No snapshot exists yet.** Memory is built in Step 8; the submitted snapshots come from Step 18.

- `memory/week-1/` to `memory/week-4/`: memory at the end of each simulated week, split into `prospect/`, `operational/` and `business/`.
- Snapshots are copies and are never edited. The live files stay in `<state directory>/memory/`, which Git ignores.
- A snapshot names its source run ID, so it can be matched to `traces/<run-id>/`.
- A forgotten record appears only as its tombstone. No secrets and no real personal data.
- Record format and lifecycle: [CONTEXT.md §2](../CONTEXT.md).
