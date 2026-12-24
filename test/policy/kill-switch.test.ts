import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { StoppedError } from "../../src/errors.ts";
import type { Operator } from "../../src/operator.ts";
import { delay } from "../../src/util.ts";
import { call, finish, say, turnOf } from "../support/agent-bench.ts";
import { MockOwner } from "../../demo/agents/mock-owner.ts";
import { HARNESS, PolicyBench } from "../support/policy-bench.ts";
import { until } from "../recovery/support.ts";

const ORDER = call("submit_pilot_order", { product: HARNESS });
let bench: PolicyBench;
let operator: Operator;
beforeEach(async () => {
  bench = new PolicyBench();
  await bench.provider.start();
  bench.freePlaces();
  bench.provider.script = (body) => (turnOf(body) === 1 ? say(ORDER) : say(finish()));
  operator = bench.operator();
});
afterEach(() => bench.close());

const reason = "test";
const stop = () => { const { result } = bench.owner.send(operator.desk, "stop", { reason }); assert.equal(result, "done"); return bench.store.killSwitch.current()!.id; };
const resume = (id: number) => bench.owner.send(operator.desk, "resume", { stop: id, reason }).result;
const restart = () => { bench.scenario.reopen(); operator = bench.operator(); };
const approved = async () => {
  const run = bench.assign("pilot");
  assert.equal(await operator.runNext(), "waiting");
  bench.owner.approve(operator.desk, bench.question(operator));
  return run;
};

describe("while the kill switch is on", () => {
  it("queued work stays queued, also after a restart, and goes on after the owner's word", async () => {
    const run = bench.assign("pilot");
    const id = stop();
    assert.equal(await operator.runNext(), undefined);
    restart();
    assert.deepEqual([await operator.runNext(), bench.run(run).state, bench.provider.requests.length], [undefined, "queued", 0]);
    assert.equal(resume(id), "done");
    assert.equal(await operator.runNext(), "waiting");
  });

  it("an approval that arrives is kept but starts nothing, and is checked again afterwards", async () => {
    const run = bench.assign("pilot");
    await operator.runNext();
    const id = stop();
    assert.equal(bench.owner.approve(operator.desk, bench.question(operator)).result, "done");
    assert.deepEqual([await operator.runNext(), bench.run(run).state, bench.service.calls], [undefined, "queued", 0]);
    restart();
    assert.equal(await operator.runNext(), undefined);
    resume(id);
    assert.equal(await operator.runNext(), "succeeded");
    assert.equal(bench.service.calls, 1);
  });

  it("running work is cut off during a model call, given back unfinished, and loses no attempt", async () => {
    bench.provider.script = () => ({ fault: "never" });
    const run = bench.assign("pilot");
    const working = operator.runNext();
    await until(() => bench.provider.requests.length === 1);
    const started = Date.now();
    const id = stop();
    assert.equal(await working, "queued");
    assert.ok(Date.now() - started < bench.scenario.registry.owner.limits.kill_switch_seconds * 1000, "within the owner's limit");
    assert.equal(bench.store.queue.jobs(run)[0]!.attempts, 0);
    assert.equal(await operator.runNext(), undefined);
    bench.provider.script = () => say(finish());
    resume(id);
    assert.equal(await operator.runNext(), "succeeded");
  });

  it("a stop between the policy's yes and the send prevents the send", async () => {
    const run = await approved();
    const { killSwitch, actions } = bench.store;
    const record = actions.record.bind(actions);
    actions.record = (...args) => { const row = record(...args); actions.record = record; bench.store.db.afterCommit(() => killSwitch.stop("test", reason)); return row; };
    assert.equal(await operator.runNext(), "queued");
    assert.deepEqual([bench.service.calls, bench.ledger().map(({ state }) => state), bench.run(run).state], [0, ["pending"], "queued"]);
    resume(killSwitch.current()!.id);
    assert.equal(await operator.runNext(), "succeeded");
    assert.equal(bench.service.calls, 1);
  });

  it("every way to start something is closed, and reading stays open", async () => {
    const run = await approved();
    const { store } = bench;
    const { lease } = store.queue.claim("w", 60_000)!;
    stop();
    assert.throws(() => store.queue.fenced(lease, () => {}), StoppedError);
    assert.throws(() => store.queue.succeed(lease), StoppedError);
    assert.throws(() => store.actions.begin("any", "pending", lease.token, "any"), StoppedError);
    assert.throws(() => store.modelCalls.reserve({} as never, {} as never), StoppedError);
    assert.equal(store.queue.claim("w", 1000), undefined);
    store.queue.renew(lease, 60_000);
    store.queue.release(lease);
    const status = operator.desk.status();
    assert.deepEqual([status.stop?.reason, bench.run(run).state, status.approvals], [reason, "queued", { approved: 1 }]);
    assert.ok(store.agentRuns.steps(run).length > 0);
    assert.deepEqual(operator.desk.requests(), []);
  });
});

describe("work that was in flight", () => {
  it("is not called undone: what became of it is looked up without sending, also while stopped", async () => {
    const run = await approved();
    bench.service.faults = ["hang"];
    const working = operator.runNext();
    await until(() => bench.service.calls === 1);
    const id = stop();
    assert.equal(await working, "queued");
    const [act] = bench.ledger();
    assert.equal(act!.state, "uncertain");
    assert.deepEqual(operator.desk.status().unclear.map(({ action, state }) => [action, state]), [[act!.action_id, "uncertain"]]);
    assert.equal((await operator.desk.lookUp(act!.action_id, bench.channel)).state, "succeeded");
    await assert.rejects(operator.desk.lookUp(act!.action_id, bench.channel), /has no open result/);
    assert.equal(bench.service.calls, 1);
    resume(id);
    assert.equal(await operator.runNext(), "succeeded");
    assert.deepEqual([bench.service.calls, bench.service.effects, bench.steps(run, "tool").at(-1).replayed], [1, 1, true]);
  });

  it("that never arrived is found out too, and needs a valid permission to be sent again", async () => {
    await approved();
    bench.service.faults = ["lose_request"];
    assert.equal(await operator.runNext(), "queued");
    const id = stop();
    const [act] = bench.ledger();
    assert.equal((await operator.desk.lookUp(act!.action_id, bench.channel)).state, "pending");
    resume(id);
    bench.scenario.now += 73 * 3_600_000;
    bench.scenario.ahead += 60_000;
    assert.equal(await operator.runNext(), "waiting", "the old yes has run out");
    assert.deepEqual(Object.keys(operator.desk.status().waiting_for), [`approval:${bench.question(operator).approval}`]);
    assert.equal(bench.service.calls, 0);
  });

  it("with an unknown result and a rule that now forbids a repeat, the owner is asked what is true", async () => {
    bench.close();
    bench = new PolicyBench({ idempotencyWindowMs: null });
    await bench.provider.start();
    const { event } = bench.scenario.reply("Could you tell us more?").source;
    bench.provider.script = (body) => (turnOf(body) === 1 ? say(call("send_reply", { person: "ada", text: "Which repository would you start with?" })) : say(finish()));
    operator = bench.operator();
    const run = bench.assign("conversation", { about: event });
    bench.service.faults = ["lose_answer"];
    assert.equal(await operator.runNext(), "queued");
    bench.scenario.memory.optOut("larch-labs", null, "mail/e", "conversation");
    bench.scenario.ahead += 60_000;
    assert.equal(await operator.runNext(), "waiting");
    const [act] = bench.ledger();
    assert.deepEqual([act!.state, bench.service.effects, bench.run(run).waiting_for], ["needs_owner", 1, `action:${act!.action_id}`]);
    assert.match(operator.desk.status().unclear[0]!.why!, /may not be repeated: RULE-01/);
    assert.equal(bench.owner.send(operator.desk, "settle", { action: act!.action_id, result: "happened" }).result, "done");
    assert.equal(await operator.runNext(), "succeeded");
    assert.equal(bench.service.effects, 1);
  });

  it("a worker that came back after its lease was taken writes nothing", async () => {
    bench.provider.script = () => ({ fault: "never" });
    const run = bench.assign("pilot");
    const stale = operator.runNext();
    await until(() => bench.provider.requests.length === 1);
    bench.scenario.ahead += 61_000;
    bench.provider.script = () => say(finish());
    const fresh = bench.operator();
    assert.equal(await fresh.runNext(), "succeeded");
    const steps = bench.store.agentRuns.steps(run).length;
    stop();
    assert.equal(await stale, "lost");
    assert.equal(bench.store.agentRuns.steps(run).length, steps);
  });
});

describe("only the owner starts it again", () => {
  it("and only by naming the stop in force", () => {
    const first = stop();
    const early = bench.owner.command("resume", { stop: first, reason }, "resume-1");
    assert.equal(stop(), first, "a second stop is the same stop");
    assert.equal(operator.desk.receive(new MockOwner(bench.scenario.registry.owner.id, () => bench.store.wall()).command("resume", { stop: first, reason })).result, "refused");
    assert.equal(resume(first + 1), "refused");
    assert.throws(() => bench.store.db.run("INSERT INTO kill_switch (stopped, reason, set_by, at) VALUES (0, 'x', 'x', 'x')"), /CHECK/);
    assert.ok(bench.store.killSwitch.current());
    assert.equal(operator.desk.receive(early).result, "done");
    const second = stop();
    assert.notEqual(second, first);
    assert.deepEqual([operator.desk.receive(early).result, resume(first)], ["repeated", "refused"], "an old command does not end a new stop");
    assert.equal(bench.store.killSwitch.current()!.id, second);
    assert.throws(() => bench.store.killSwitch.resume({ owner: "x", commandId: "x" } as never), /not a proof of the owner/);
    assert.deepEqual(bench.store.killSwitch.history().map(({ stopped }) => stopped), [1, 0, 1]);
  });

  it("a switch that cannot be read counts as on", async () => {
    bench.provider.script = () => ({ fault: "never" });
    bench.assign("pilot");
    const working = operator.runNext();
    await until(() => bench.provider.requests.length === 1);
    const { killSwitch } = bench.store;
    killSwitch.assertRunning = () => { throw new Error("disk error"); };
    const ended = working.catch((error: unknown) => error);
    await Promise.race([ended, delay(2_000)]);
    assert.ok((await ended) instanceof Error, "nothing more is written");
    assert.equal(bench.service.calls, 0);
  });
});
