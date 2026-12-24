import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { delay } from "../../src/util.ts";
import { finish, setUpAgent, until } from "./support.ts";

describe("an agent's process is killed before any one of the graph's writes", () => {
  it("and the order exists once, whichever write it was", async (t) => {
    const whole = await setUpAgent(t, { settleMs: 200 });
    const lines = await finish(whole.launch());
    const { writes } = JSON.parse(lines.at(-1)!) as { writes: number };
    assert.ok(writes > 10, String(writes));
    const seen: string[] = [];
    const attempt = async (n: number) => {
      const { service, provider, store, runId, launch, result } = await setUpAgent(t, { settleMs: 200 });
      assert.equal((await launch({ crash: n }).exited).signal, "SIGKILL");
      await finish(launch());
      assert.deepEqual([service.effects, service.calls, store.queue.run(runId)!.state, result()?.unconfirmed], [1, 1, "succeeded", []], `write ${n}`);
      assert.ok(provider.requests.length <= 3, `write ${n}: ${provider.requests.length} model requests`);
      seen.push(`${n}:${provider.requests.length}`);
    };
    const numbers = Array.from({ length: writes }, (_, i) => i + 1);
    await Promise.all(Array.from({ length: 4 }, async () => { for (let n; (n = numbers.shift()) !== undefined;) await attempt(n); }));
    t.diagnostic(`killed before each of ${writes} writes; write:model requests ${seen.sort((a, b) => parseInt(a) - parseInt(b)).join(" ")}`);
  });
});

describe("other interruptions of an agent", { concurrency: true }, () => {
  it("a frozen process that lost its run neither orders nor saves when it wakes up", async (t) => {
    const { service, provider, store, runId, launch } = await setUpAgent(t, {});
    const frozen = launch();
    // A frozen process never ends by itself, so a failure below would block the whole suite.
    t.after(() => frozen.process.kill("SIGKILL"));
    const answer = provider.script;
    provider.script = (body, i) => { if (i === 0) frozen.process.kill("SIGSTOP"); return answer(body, i); };
    await until(() => provider.requests.length > 0);
    await delay(1550);
    await finish(launch());
    assert.deepEqual([store.queue.run(runId)!.state, service.effects], ["succeeded", 1]);
    const before = store.agentRuns.steps(runId);
    frozen.process.kill("SIGCONT");
    assert.ok((await finish(frozen)).includes('{"ended":"lost"}'));
    assert.deepEqual([store.queue.run(runId)!.state, service.calls, store.agentRuns.steps(runId), provider.requests.length], ["succeeded", 1, before, 3]);
  });

  it("a run that waits for the owner continues in another process, also when that one is killed", async (t) => {
    const { service, provider, store, runId, launch } = await setUpAgent(t, { settleMs: 200 });
    await finish(launch({ owner: "asked" }));
    assert.deepEqual([store.queue.run(runId)!.state, service.calls], ["waiting", 0]);
    store.queue.resume("owner:order");
    assert.equal((await launch({ owner: "approved", crash: "before_checkpoint" }).exited).signal, "SIGKILL");
    await finish(launch({ owner: "approved" }));
    assert.deepEqual([store.queue.run(runId)!.state, service.effects, service.calls, provider.requests.length], ["succeeded", 1, 1, 2]);
  });

  it("three processes at the same time carry out one run once", async (t) => {
    const { service, provider, store, runId, launch } = await setUpAgent(t, { settleMs: 200 });
    await Promise.all([launch(), launch(), launch()].map(finish));
    assert.deepEqual([store.queue.run(runId)!.state, service.calls, provider.requests.length], ["succeeded", 1, 2]);
  });
});
