import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Logger } from "../../src/log.ts";
import { CHECK_REQUESTS, checkModelAccess } from "../../src/model/check.ts";
import { OpenAiTransport } from "../../src/model/http.ts";
import { KEY, ModelBench, registryWith } from "../support/mock-provider.ts";

let bench: ModelBench;
beforeEach(async () => { bench = new ModelBench(); await bench.provider.start(); });
afterEach(() => bench.close());

const run = () => checkModelAccess({ registry: registryWith(), store: bench.store, transport: new OpenAiTransport(bench.provider.url, KEY), log: new Logger(() => {}) }, { sleep: async (ms) => { bench.state.now += ms; } });

describe("the connection check, against a scripted provider", () => {
  it("passes when all three answers are right", async () => {
    bench.provider.script = (_, i) => [{ text: '{"intent":"interested","team_size":14}' }, { toolCalls: [{ name: "look_up_team", arguments: '{"team":"larch-labs"}' }] }, { text: "It has 23 developers." }][i]!;
    const report = await run();
    assert.deepEqual(report.checks.map((c) => c.passed), [true, true, true]);
    assert.deepEqual([report.requests.length, report.totals.tokens], [3, 390]);
  });

  it("never sends more than six requests in all, however often it runs", async () => {
    bench.provider.script = () => ({ status: 503 });
    for (let i = 0; i < 4; i++) assert.ok((await run()).checks.every((c) => !c.passed));
    assert.equal(CHECK_REQUESTS, 6);
    assert.equal(bench.provider.requests.length, 6);
  });
});

describe("npm run model:check", () => {
  it("sends nothing while the owner has not approved the access", () => {
    const result = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "src/model/cli.ts"], { encoding: "utf8", env: { PATH: process.env["PATH"], DMA_STATE_DIR: bench.state.dir, DMA_MODEL_API_KEY: KEY } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /has not approved.*nothing was sent/);
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(KEY));
  });
});
