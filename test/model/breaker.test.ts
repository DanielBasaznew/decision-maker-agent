import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { LONGEST_PAUSE_MS, PAUSE_AFTER } from "../../src/model/breaker.ts";
import { ModelPausedError, ModelRefusedError, ModelUnavailableError } from "../../src/model/errors.ts";
import type { ModelRequest } from "../../src/model/types.ts";
import { ask, FALLBACK, ModelBench, PRIMARY, registryWith, type Reply } from "../support/mock-provider.ts";

let bench: ModelBench;
beforeEach(async () => { bench = new ModelBench(); await bench.provider.start(); });
afterEach(() => bench.close());

const DOWN: Reply = { status: 503, body: "{}" };
const failed = (request: Partial<ModelRequest> = {}, options: Parameters<ModelBench["gateway"]>[0] = {}) => bench.gateway(options).complete(ask(request)).then(() => undefined, (error: unknown) => error as Error);
const sent = () => bench.provider.requests.length;
const pause = () => bench.store.modelCalls.breaker.all()[0]!;
/** Two agents meet an outage. */
const goDown = async () => { bench.provider.script = () => DOWN; await failed(); return failed({ agentId: "outreach" }); };

describe("the circuit breaker", () => {
  it("counts the failures of all agents together and then pauses the model for everybody", async () => {
    bench.provider.script = () => DOWN;
    assert.ok(await failed() instanceof ModelUnavailableError);
    assert.equal(sent(), 4, "one call never makes more than four attempts");
    const second = await failed({ agentId: "outreach" }) as ModelPausedError;
    assert.ok(second instanceof ModelPausedError);
    assert.equal(sent(), PAUSE_AFTER);
    assert.equal(second.until.getTime() - bench.state.now, 60_000);
    for (const agentId of ["lead", "conversation", "pilot"]) assert.ok(await failed({ agentId }) instanceof ModelPausedError);
    assert.equal(sent(), PAUSE_AFTER, "nothing is sent and nothing is reserved during a pause");
    assert.equal(bench.rows().length, PAUSE_AFTER);
  });

  it("holds after a restart, because it stands in the database", async () => {
    await goDown();
    const other = bench.state.open();
    try {
      assert.equal(typeof other.modelCalls.breaker.admit(pause().provider, PRIMARY), "object");
    } finally { other.close(); }
  });

  it("sends one probe after the pause and doubles the pause while probes fail, up to half an hour", async () => {
    await goDown();
    const lengths: number[] = [];
    for (let i = 0; i < 8; i++) {
      bench.state.now = Date.parse(pause().retry_at!);
      const before = sent();
      const error = await failed() as ModelPausedError;
      assert.equal(sent(), before + 1, "a probe has one attempt");
      lengths.push(error.until.getTime() - bench.state.now);
    }
    assert.deepEqual(lengths.map((ms) => ms / 60_000), [2, 4, 8, 16, 30, 30, 30, 30]);
    assert.equal(lengths.at(-1), LONGEST_PAUSE_MS);
  });

  it("lets only one of many waiting calls probe, and opens for all of them when it succeeds", async () => {
    await goDown();
    bench.state.now = Date.parse(pause().retry_at!);
    bench.provider.script = () => ({ text: "ok" });
    const results = await Promise.allSettled(["research", "outreach", "conversation", "lead"].map((agentId) => bench.gateway().complete(ask({ agentId }))));
    assert.deepEqual(results.map(({ status }) => status), ["fulfilled", "rejected", "rejected", "rejected"]);
    assert.equal(sent(), PAUSE_AFTER + 1);
    assert.deepEqual([pause().opened_at, pause().failures], [null, 0]);
    for (const agentId of ["outreach", "conversation"]) await bench.gateway().complete(ask({ agentId }));
    assert.equal(sent(), PAUSE_AFTER + 3);
  });

  it("does not stay closed for a probe that died with its process", async () => {
    await goDown();
    bench.state.now = Date.parse(pause().retry_at!);
    const { breaker } = bench.store.modelCalls;
    breaker.probe(pause().provider, PRIMARY, 999);
    assert.equal(typeof breaker.admit(pause().provider, PRIMARY), "object");
    bench.state.now += 120_000;
    assert.equal(breaker.admit(pause().provider, PRIMARY), "probe");
  });

  it("starts to count again after an answer, and does not count a refusal or a rate limit", async () => {
    bench.provider.script = (_, index) => (index % 4 === 3 ? { text: "ok" } : DOWN);
    for (let i = 0; i < 5; i++) await bench.gateway().complete(ask());
    assert.equal(pause().opened_at, null);
    bench.provider.script = () => ({ status: 400, body: "{}" });
    for (let i = 0; i < 6; i++) assert.ok(await failed() instanceof ModelRefusedError);
    bench.provider.script = () => ({ status: 429, headers: { "retry-after": "1" }, body: "{}" });
    for (let i = 0; i < 2; i++) await failed();
    assert.equal(pause().opened_at, null);
  });

  it("is not made longer by a request that was on its way when the pause began", async () => {
    await goDown();
    const { breaker } = bench.store.modelCalls;
    const before = pause();
    assert.equal(breaker.note(before.provider, PRIMARY, 999, "down"), undefined);
    assert.equal(pause().retry_at, before.retry_at);
  });

  it("uses an approved fallback while the first model is paused", async () => {
    const registry = registryWith((data) => { const [model] = data.models.models; data.models.models.push({ ...model!, id: FALLBACK }); model!.fallbacks = [FALLBACK]; });
    bench.provider.script = ({ model }) => (model === PRIMARY ? DOWN : { text: "ok" });
    for (let i = 0; i < 3; i++) assert.equal((await bench.gateway({ registry }).complete(ask())).model, FALLBACK);
    const before = sent();
    await bench.gateway({ registry }).complete(ask());
    assert.equal(sent(), before + 1, "the paused model is not asked");
  });
});
