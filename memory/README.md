# Memory snapshots

**Status: `week-1/` to `week-4/` are the snapshots of the submitted sales week** of Step 18, run [`20261224T183220Z-0b5b41e-market-scripted`](../evals/market/README.md#the-sales-week-of-step-18-with-a-scripted-model). The model was scripted, the market and its owner are invented. The snapshots of the other runs are kept with those runs. [An example](../evals/unit/step-08/evidence/snapshot-example/week-1/) shows the format.

- `memory/week-1/` to `memory/week-4/`: memory at the end of each simulated week, split into `prospect/`, `operational/` and `business/`.
- Snapshots are made by `exportSnapshot` ([files.ts](../src/memory/files.ts)) and are never edited. A second export with other content is refused. The live files stay in `<state directory>/memory/`, which Git ignores.
- `manifest.json` lists the file hashes and registry versions and names the source run ID, so it can be matched to `traces/<run-id>/`.
- A forgotten record appears only as its tombstone. A snapshot made before the request still holds the content; check that before it is published. No secrets and no real personal data.
- Record format and lifecycle: [CONTEXT.md §2](../CONTEXT.md).
