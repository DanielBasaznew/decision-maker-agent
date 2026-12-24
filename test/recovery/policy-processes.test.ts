// The real operator in processes of their own: approvals and the kill switch must hold when a process is killed, and between
// processes that work at the same time.
import assert from "node:assert/strict";
import { afterEach, describe, it, type TestContext } from "node:test";
import { MockOwner } from "../../demo/agents/mock-owner.ts";
import { assembleOperator } from "../../src/operator.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import type { AgentCrash } from "./agent-process.ts";
import { through } from "../../demo/agents/mock-tools.ts";
import { silent } from "../support/state.ts";
import { finish, setUpAgent, until, type Child } from "./support.ts";

let children: Child[] = [];
afterEach(() => { for (const { process: child } of children) child.kill("SIGKILL"); children = []; });

/** The test's own process has only the owner's side. Agents work in the processes that launch() starts. */
async function setUp(t: TestContext) {
  const world = await setUpAgent(t, { settleMs: 0, idempotencyWindowMs: null });
  const registry = loadRegistry("registries");
  const owner = new MockOwner(registry.owner.id);
  const { desk } = assembleOperator({
    store: world.store, registry: () => registry, tools: [], sandbox: [], ownerKey: owner.key, log: silent, schedule: false,
    transport: { external: false, send: () => { throw new Error("this process runs no agent"); } },
  });
  const launch = (crash?: AgentCrash) => { const child = world.launch({ ownerKey: owner.key, crash }); children.push(child); return child; };
  const approveAll = () => { for (const request of desk.requests()) assert.equal(owner.approve(desk, request).result, "done"); };
  const stateOf = (run = world.runId) => world.store.queue.run(run)!.state;
  return { ...world, desk, owner, launch, approveAll, stateOf };
}

describe("an approval across processes", () => {
  for (const crash of ["before_checkpoint", "marked_but_not_sent", "after_checkpoint"] as const) it(`killed at ${crash}: the order goes out once, with one approval`, async (t) => {
    const { launch, approveAll, stateOf, service, store, provider } = await setUp(t);
    await finish(launch());
    assert.deepEqual([stateOf(), service.effects], ["waiting", 0]);
    approveAll();
    assert.equal((await launch(crash).exited).signal, "SIGKILL");
    await finish(launch());
    assert.deepEqual([stateOf(), service.effects, store.approvals.inState("used").length, store.db.all("SELECT 1 FROM approvals").length], ["succeeded", 1, 1, 1]);
    assert.ok(provider.requests.length <= 3);
  });

  it("two processes, two approved orders and one place: one order, and the other run waits", async (t) => {
    const { launch, approveAll, stateOf, service, desk, owner, store, agreedOrder, runId } = await setUp(t);
    const second = agreedOrder("brine-works", "agreed-2");
    await finish(launch());
    assert.equal(desk.requests().length, 2);
    approveAll();
    await Promise.all([finish(launch()), finish(launch())]);
    assert.deepEqual([[stateOf(runId), stateOf(second)].sort(), service.effects], [["succeeded", "waiting"], 1]);
    const [placed] = store.actions.inState("succeeded");
    assert.equal(owner.send(desk, "close_pilot", { action: placed!.action_id, reason: "delivered" }).result, "done");
    await finish(launch());
    assert.deepEqual([stateOf(runId), stateOf(second), service.effects], ["succeeded", "succeeded", 2]);
  });
});

describe("the kill switch across processes", () => {
  it("reaches a working process within the owner's limit, survives a kill and a restart, and ends only by the owner's word", async (t) => {
    const { launch, stateOf, service, desk, owner, store, provider, runId } = await setUp(t);
    const script = provider.script;
    provider.script = () => ({ fault: "never" });
    const working = launch();
    await until(() => provider.requests.length === 1);
    const stopped = performance.now();
    assert.equal(owner.send(desk, "stop", { reason: "test" }).result, "done");
    await until(() => stateOf() === "queued");
    const took = performance.now() - stopped;
    assert.ok(took < loadRegistry("registries").owner.limits.kill_switch_seconds * 1000, `${took} ms`);
    t.diagnostic(`given back after ${Math.round(took)} ms`);
    await finish(working);

    provider.script = script;
    await finish(launch());
    assert.deepEqual([stateOf(), provider.requests.length, service.calls], ["queued", 1, 0]);
    assert.equal(new MockOwner(owner.command("stop", { reason: "x" }).command.by).send(desk, "resume", { stop: 1, reason: "forged" }).result, "refused");
    assert.ok(store.killSwitch.current());
    assert.equal(owner.send(desk, "resume", { stop: store.killSwitch.current()!.id, reason: "solved" }).result, "done");
    await finish(launch());
    assert.equal(store.queue.run(runId)!.state, "waiting");
    assert.equal(service.calls, 0);
  });

  it("a stop while an order is in flight: the process is killed, and what happened is found out without sending", async (t) => {
    const { launch, approveAll, stateOf, service, hooks, desk, owner, store } = await setUp(t);
    await finish(launch());
    approveAll();
    const child = launch();
    hooks.onAccepted = () => { owner.send(desk, "stop", { reason: "test" }); child.process.kill("SIGKILL"); return true; };
    assert.equal((await child.exited).signal, "SIGKILL");
    const [act] = store.actions.inState("in_progress");
    assert.ok(act, "the last record says that it was being sent");
    await until(() => !store.queue.isLive(act.lease_token!));
    await finish(launch());
    assert.deepEqual([service.calls, store.actions.get(act.action_id)!.state], [1, "in_progress"], "stopped: nobody touches it");
    assert.equal((await desk.lookUp(act.action_id, through(service, "factory-contract-v1"))).state, "succeeded");
    owner.send(desk, "resume", { stop: 1, reason: "solved" });
    await finish(launch());
    assert.deepEqual([stateOf(), service.calls, service.effects], ["succeeded", 1, 1]);
  });
});
