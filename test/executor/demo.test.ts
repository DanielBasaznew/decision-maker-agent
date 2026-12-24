import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

const node = (file: string, args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", file, ...args], { encoding: "utf8", env: { PATH: process.env["PATH"], ...env } });

describe("the demonstration of the five agents", () => {
  it("runs offline, checks its own results and writes a trace for each run", () => {
    const dir = mkdtempSync(join(tmpdir(), "dma-demo-"));
    try {
      const { status, stderr } = node("demo/agents/run.ts", [join(dir, "out")]);
      assert.deepEqual([status, stderr], [0, ""]);
      assert.deepEqual(readdirSync(join(dir, "out", "traces")).sort(), ["conversation", "killed-and-continued", "lead", "outreach", "pilot", "quota-used-up", "research", "stopped-and-resumed"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the live version sends nothing without a key", () => {
    const dir = mkdtempSync(join(tmpdir(), "dma-demo-"));
    try {
      const { status, stderr } = node("demo/agents/live.ts", ["1", "outreach"], { DMA_STATE_DIR: dir });
      assert.notEqual(status, 0);
      assert.match(stderr, /key/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
