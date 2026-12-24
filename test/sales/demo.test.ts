import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

const node = (file: string, args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", file, ...args], { encoding: "utf8", env: { PATH: process.env["PATH"], ...env } });
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "dma-demo-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the demonstration of sales", () => {
  it("runs offline, checks its own results, orders nothing and overwrites nothing", () => {
    const { status, stderr } = node("demo/sales/run.ts", [join(dir, "out")]);
    assert.deepEqual([status, stderr], [0, ""]);
    const traces = readdirSync(join(dir, "out", "traces")).map((name) => readFileSync(join(dir, "out", "traces", name), "utf8"));
    assert.ok(traces.length > 0);
    for (const trace of traces) assert.ok(!/We accept the offer as stated/.test(trace), "a trace repeats no message of a team");
    assert.notEqual(node("demo/sales/run.ts", [join(dir, "out")]).status, 0);
  });

  it("the live version sends nothing without a key or for a part it does not know", () => {
    for (const [part, refused] of [["sales", /needs a key/], ["research", /needs a key/], ["everything", /which part/]] as const) {
      const { status, stderr } = node("demo/sales/live.ts", [part], { DMA_STATE_DIR: dir });
      assert.notEqual(status, 0);
      assert.match(stderr, refused);
    }
  });
});
