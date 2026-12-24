import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ActionRunner } from "../../src/actions/runner.ts";
import { PermanentError, TimedWaitError, WaitError } from "../../src/errors.ts";
import { Worker, type Stage } from "../../src/jobs/worker.ts";
import type { Store } from "../../src/store/store.ts";
import { MockService } from "../support/mock-service.ts";
import { event, order, silent, State } from "../support/state.ts";

let state: State;
let store: Store;
let ran: string[];
beforeEach(() => { state = new State(); store = state.open(); ran = []; });
afterEach(() => state.remove());

const stage = (name: string, run: Stage["run"] = async () => ({ output: name })): Stage => ({ name, run: (context) => { ran.push(name); return run(context); } });
const failOnce = (error = new Error("temporary")): Stage["run"] => { let failed = false; return async () => { if (!failed) { failed = true; throw error; } }; };
function worker(...stages: Stage[]): Worker {
  return new Worker({ store, actions: new ActionRunner(store, { authorize: () => {} }), workflows: { test: stages }, log: silent, leaseMs: 1000, retryBaseMs: 100 });
}
const accept = (id = "e1", payload?: unknown) => store.queue.accept(event(id, payload), { workflow: "test", maxAttempts: 2 }).runId;

describe("stages and checkpoints", () => {
  it("run in order, see earlier outputs, and are not repeated after a failure and a reopened database", async () => {
    const runId = accept();
    const stages = [stage("read"), stage("draft"), stage("send", async (context) => {
      if (ran.length === 3) throw new Error("temporary");
      return { output: [context.output("read"), context.output("draft"), context.event.payload] };
    })];
    assert.equal(await worker(...stages).runNext(), "queued");
    store.close();
    store = state.open();
    assert.equal(await worker(...stages).runNext(), undefined);
    state.now += 100;
    assert.equal(await worker(...stages).runNext(), "succeeded");
    assert.deepEqual(ran, ["read", "draft", "send", "send"]);
    assert.deepEqual(store.checkpoints.completed(runId, ["read", "draft", "send"]).at(-1)?.output, ["read", "draft", { text: "yes" }]);
    assert.equal(await worker(...stages).runNext(), undefined);
  });

  it("a stage's local change and its checkpoint are saved together or not at all", async () => {
    store.db.exec("CREATE TABLE note (text TEXT)");
    const notes = () => store.db.all("SELECT * FROM note").length;
    const runId = accept();
    let broken = true;
    const once = worker(stage("note", async () => ({ commit: () => { store.db.run("INSERT INTO note VALUES ('x')"); if (broken) throw new Error("disk"); } })));
    await once.runNext();
    assert.deepEqual([notes(), store.checkpoints.completed(runId, ["note"]).length], [0, 0]);
    broken = false;
    state.now += 100;
    await once.runNext();
    assert.deepEqual([notes(), store.checkpoints.completed(runId, ["note"]).length], [1, 1]);
  });

  it("a damaged checkpoint is not trusted: that stage and every later one run again", async () => {
    const runId = accept();
    const stages = [stage("a"), stage("b"), stage("c"), stage("d", failOnce())];
    await worker(...stages).runNext();
    store.db.run("UPDATE checkpoints SET output_json = '\"changed\"' WHERE stage = 'b'");
    state.now += 100;
    assert.equal(await worker(...stages).runNext(), "succeeded");
    assert.deepEqual(ran, ["a", "b", "c", "d", "b", "c", "d"]);
    assert.equal(store.db.all("SELECT * FROM checkpoints WHERE run_id = ?", runId).length, 6);
  });

  it("a stage built on a repeated one is repeated too, even when another failure comes in between", async () => {
    const runId = accept();
    let version = 0;
    let failC = false;
    const stages = [
      stage("a"),
      stage("b", async () => ({ output: `b${++version}` })),
      stage("c", async ({ output }) => { if (failC) throw new Error("temporary"); return { output: output("b") }; }),
      stage("d", failOnce()),
    ];
    await worker(...stages).runNext();
    store.db.run("UPDATE checkpoints SET sha256 = '' WHERE stage = 'b'");
    failC = true;
    state.now += 100;
    assert.equal(await worker(...stages).runNext(), "failed");
    failC = false;
    store.queue.redrive(runId);
    assert.equal(await worker(...stages).runNext(), "succeeded");
    assert.equal(store.checkpoints.completed(runId, ["a", "b", "c"])[2]?.output, "b2");
  });
});

describe("how a run ends", () => {
  it("fails after its attempts, at once for a permanent error, and for an unknown workflow", async () => {
    const [retried, permanent] = [accept("e1"), accept("e2")];
    const always = worker(stage("x", async (context) => { throw context.event.eventId === "e2" ? new PermanentError("no such product") : new Error("down"); }));
    await always.runNext();
    await always.runNext();
    assert.equal(store.queue.run(permanent)?.state, "failed");
    assert.equal(store.queue.jobs(permanent)[0]!.attempts, 1);
    state.now += 100;
    await always.runNext();
    assert.match(store.queue.run(retried)!.last_error!, /stopped after 2 attempts: down/);
    const unknown = store.queue.accept(event("e3"), { workflow: "nothing", maxAttempts: 2 }).runId;
    await always.runNext();
    assert.match(store.queue.run(unknown)!.last_error!, /no workflow is called nothing/);
  });

  it("a wait uses no attempt, and a release that came first is not missed", async () => {
    const runId = accept();
    let waiting = true;
    const waits = worker(stage("ask", async () => { if (ran.length < 3) throw new WaitError("approval:1", "waits", () => waiting); }));
    assert.equal(await waits.runNext(), "waiting");
    store.queue.resume("approval:1");
    waiting = false;
    assert.equal(await waits.runNext(), "queued");
    assert.equal(await waits.runNext(), "succeeded");
    assert.equal(store.queue.jobs(runId).at(-1)!.attempts, 1);
  });

  it("a wait for a known time parks the run, survives a restart, uses no attempt, and ends by itself", async () => {
    const runId = accept();
    const until = new Date(state.now + 8 * 3_600_000);
    const quota = () => worker(stage("ask", async () => { if (state.now < until.getTime()) throw new TimedWaitError("model:m", "quota used up", until); }));
    assert.equal(await quota().runNext(), "waiting");
    store.close();
    store = state.open();
    const run = store.queue.run(runId)!;
    assert.deepEqual([run.state, run.waiting_for, store.queue.jobs(runId)[0]!.attempts, store.queue.nextDue()], ["waiting", "model:m", 0, until]);
    state.now = until.getTime() - 1;
    assert.equal(await quota().runNext(), undefined);
    state.now += 1;
    assert.equal(await quota().runNext(), "succeeded");
    assert.equal(store.queue.jobs(runId).length, 1);
    assert.equal(store.queue.nextDue(), undefined);
  });

  it("such a wait can be ended early, and a run that is parked again and again is failed, not lost", async () => {
    const runId = accept();
    const always = worker(stage("ask", async () => { throw new TimedWaitError("model:m", "quota used up", new Date(state.now + 60_000)); }));
    await always.runNext();
    assert.equal(store.queue.resume("model:m"), 1);
    assert.deepEqual([store.queue.run(runId)!.state, store.queue.jobs(runId).length], ["queued", 1]);
    let turns = 1;
    while (await always.runNext() !== "failed") { state.now += 60_000; turns++; }
    assert.equal(turns, 30);
    assert.match(store.queue.run(runId)!.last_error!, /stopped after waiting 30 times/);
    store.queue.redrive(runId);
    assert.equal(await always.runNext(), "waiting");
  });

  it("moving business time ends no lease and no wait", async () => {
    const runId = accept();
    state.wall = state.now;
    const jumps = worker(stage("work", async () => { state.now += 7 * 86_400_000; }), stage("ask", async () => { throw new TimedWaitError("model:m", "quota used up", new Date(state.wall! + 60_000)); }));
    assert.equal(await jumps.runNext(), "waiting");
    state.now += 7 * 86_400_000;
    assert.equal(await jumps.runNext(), undefined, "a simulated week does not refill a real quota");
    assert.equal(store.queue.run(runId)!.updated_at.slice(0, 10), "2026-12-30");
    state.wall += 60_000;
    assert.equal(await jumps.runNext(), "waiting");
  });

  it("an orderly shutdown gives the job back without using an attempt", async () => {
    const runId = accept();
    const shutdown = new AbortController();
    const stages = [stage("a", async () => { shutdown.abort(); }), stage("b")];
    assert.equal(await worker(...stages).runNext(shutdown.signal), "queued");
    assert.equal(store.queue.jobs(runId)[0]!.attempts, 0);
    assert.equal(await worker(...stages).runNext(), "succeeded");
    assert.deepEqual(ran, ["a", "b"]);
  });

  it("a worker that was overtaken writes nothing", async () => {
    const runId = accept();
    const late = worker(stage("slow", async () => {
      state.now += 1000;
      const current = store.queue.claim("other", 1000)!;
      store.queue.fenced(current.lease, () => store.checkpoints.save(runId, "slow", "by the other worker"));
      return { output: "by the late worker" };
    }));
    assert.equal(await late.runNext(), "lost");
    assert.deepEqual(store.checkpoints.completed(runId, ["slow"]).map((c) => c.output), ["by the other worker"]);
    assert.equal(store.queue.run(runId)?.state, "running");
  });
});

// Interim Scenario C (dma-pilot-poison-handoff): a release refused orders without a product version, they failed unseen, and
// clearing the failed rows would have deleted the only copy of approved orders.
describe("Scenario C: a bad release refuses half of the approved pilot orders", () => {
  it("keeps the failed orders, and after the rollback a redrive delivers each order once", async () => {
    const service = new MockService(join(state.dir, "service.db"));
    try {
      const submit = (strict: boolean) => worker(
        stage("check", async ({ event: { payload } }) => { if (strict && !("product_version" in (payload as object))) throw new PermanentError("contract validation: product_version is missing"); }),
        stage("order", async ({ event: { eventId, payload }, perform }) => { await perform(order({ scope: eventId, payload }), service); }),
      );
      const drain = async (current: Worker) => { while (await current.runNext()) { /* until nothing is due */ } };
      const orders = ["o1", "o2", "o3", "o4"];
      for (const [i, id] of orders.entries()) accept(id, i % 2 ? { product: "p" } : { product: "p", product_version: "1.0.0" });

      await drain(submit(true));
      const failed = store.queue.runsIn("failed");
      assert.deepEqual([service.effects, failed.length], [2, 2]);
      assert.ok(failed.every((run) => run.last_error === "contract validation: product_version is missing"));

      // Redriving before the repair fails again, but loses nothing.
      for (const run of failed) store.queue.redrive(run.run_id);
      await drain(submit(true));
      assert.deepEqual([service.effects, store.queue.runsIn("failed").length], [2, 2]);

      for (const run of failed) store.queue.redrive(run.run_id);
      await drain(submit(false));
      assert.deepEqual([service.effects, service.calls, store.queue.runsIn("succeeded").length], [4, 4, 4]);
      assert.deepEqual(store.actions.inState("succeeded").map((action) => action.scope).sort(), orders);
    } finally {
      service.close();
    }
  });
});
