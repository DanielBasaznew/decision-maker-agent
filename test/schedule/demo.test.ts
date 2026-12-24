import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

const run = (out: string) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "demo/operation/run.ts", out], { encoding: "utf8", env: { PATH: process.env["PATH"] } });
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "dma-demo-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the demonstration of four weeks of operation", () => {
  it("runs offline, checks its own results, reports each week and overwrites nothing", () => {
    const out = join(dir, "out");
    const { status, stderr } = run(out);
    assert.deepEqual([status, stderr], [0, ""]);
    const files = readdirSync(out);
    assert.deepEqual(files.filter((name) => name.endsWith(".md")), ["week-1.md", "week-2.md", "week-3.md", "week-4.md"]);
    const { totals } = JSON.parse(readFileSync(join(out, "summary.json"), "utf8")) as { totals: { heartbeats: number; heartbeats_without_a_model: number } };
    assert.ok(totals.heartbeats_without_a_model > totals.heartbeats / 2, "most looks at the goal need no model");
    for (const name of readdirSync(join(out, "traces"))) assert.ok(!/We accept the offer as stated\. The pilot/.test(readFileSync(join(out, "traces", name), "utf8")), "a trace repeats no message of a team");
    assert.notEqual(run(out).status, 0);
  });
});
