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

  it("the live version sends nothing without a key, and its rehearsal judges every case with the script", () => {
    const refused = node("demo/sales/live.ts", ["first"], { DMA_STATE_DIR: dir });
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /needs a key/);
    for (const [part, count] of [["first", 5], ["rest", 4]] as const) {
      const { status, stdout } = node("demo/sales/live.ts", [part, "rehearse"], { DMA_STATE_DIR: dir });
      assert.equal(status, 0);
      const { cases, requests, requests_sent, request_limit, orders_that_went_out } = JSON.parse(stdout) as { cases: Record<string, { verdict: string }>; requests: unknown[]; requests_sent: number; request_limit: number; orders_that_went_out: number };
      assert.deepEqual([Object.values(cases).map(({ verdict }) => verdict), requests, requests_sent <= request_limit, orders_that_went_out], [Array(count).fill("right"), [], true, 0]);
    }
  });
});
