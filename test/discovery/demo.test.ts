import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { LISTINGS } from "../../demo/discovery/market.ts";
import { singleAgentRegistry } from "../../demo/discovery/setup.ts";
import { loadRegistry } from "../../src/registry/load.ts";

const node = (file: string, args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", file, ...args], { encoding: "utf8", env: { PATH: process.env["PATH"], ...env } });
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "dma-demo-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the demonstration of discovery", () => {
  it("runs offline, checks its own results, writes a trace for each run, and overwrites nothing", () => {
    const { status, stderr } = node("demo/discovery/run.ts", [join(dir, "out")]);
    assert.deepEqual([status, stderr], [0, ""]);
    const traces = readdirSync(join(dir, "out", "traces"));
    assert.equal(traces.filter((name) => /research/.test(name)).length, 10);
    for (const name of traces) for (const { text } of LISTINGS) assert.ok(!readFileSync(join(dir, "out", "traces", name), "utf8").includes(text.slice(0, 40)), "a trace repeats no listing");
    assert.notEqual(node("demo/discovery/run.ts", [join(dir, "out")]).status, 0);
  });

  it("the live version sends nothing without a key, and does not know other teams than the invented ones", () => {
    for (const team of ["hazel-studio", "somebody-real"]) {
      const { status, stderr } = node("demo/discovery/live.ts", ["1", team], { DMA_STATE_DIR: dir });
      assert.notEqual(status, 0);
      assert.match(stderr, team === "hazel-studio" ? /key/i : /which teams of the invented market/);
    }
  });

  it("the invented market names no real address", () => {
    for (const { domain } of LISTINGS) assert.ok(domain === null || /\.example\/?$/.test(domain), domain!);
  });

  it("the single agent of the comparison differs in registry records only, with the same model, tools and budget", () => {
    const [several, single] = [loadRegistry("registries"), singleAgentRegistry()];
    const tools = (registry: typeof several) => [...new Set(registry.agents.filter(({ id, status }) => ["lead", "research"].includes(id) && status === "active").flatMap((agent) => agent.tools.map(({ tool }) => tool)))].sort();
    assert.deepEqual(tools(single), tools(several));
    assert.deepEqual([single.products, single.rules, single.discovery, single.models, single.owner], [several.products, several.rules, several.discovery, several.models, several.owner]);
    assert.equal(single.agents.filter(({ status }) => status === "active").length, several.agents.length - 1);
  });
});
