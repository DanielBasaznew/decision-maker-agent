import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

it("the demonstration of delivery runs offline, checks its own results, writes no message of a team into a trace and overwrites nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "dma-demo-"));
  try {
    const run = () => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "demo/delivery/run.ts", join(dir, "out")], { encoding: "utf8", env: { PATH: process.env["PATH"] } });
    const { status, stderr } = run();
    assert.deepEqual([status, stderr], [0, ""]);
    const traces = readdirSync(join(dir, "out", "traces")).map((name) => readFileSync(join(dir, "out", "traces", name), "utf8"));
    assert.ok(traces.length > 0);
    for (const trace of traces) assert.doesNotMatch(trace, /We accept the offer as stated|invented-(?:factory|app)-token/);
    assert.notEqual(run().status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
