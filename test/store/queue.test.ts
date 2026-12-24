import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventConflictError, LeaseLostError } from "../../src/store/queue.ts";
import type { Store } from "../../src/store/store.ts";
import { claimOne, event, State } from "../support/state.ts";

let state: State;
let store: Store;
let other: Store;
beforeEach(() => { state = new State(); store = state.open(); other = state.open(); });
afterEach(() => state.remove());
const work = { workflow: "test", maxAttempts: 3 };

describe("incoming events", () => {
  it("a repeat returns the first run and starts nothing", () => {
    const first = store.queue.accept(event("e1", { a: 1, b: 2 }), work);
    const repeat = other.queue.accept(event("e1", { b: 2, a: 1 }), work);
    assert.deepEqual([first.duplicate, repeat.duplicate, repeat.runId === first.runId], [false, true, true]);
    assert.equal(store.queue.jobs(first.runId).length, 1);
    assert.equal(store.db.get<{ duplicate_count: number }>("SELECT duplicate_count FROM inbound_events")?.duplicate_count, 1);
  });

  it("the same ID with other content is refused, and the first event stays as it was", () => {
    const { runId } = store.queue.accept(event("e1", { text: "yes" }), work);
    assert.throws(() => store.queue.accept(event("e1", { text: "no" }), work), EventConflictError);
    assert.throws(() => store.queue.accept({ ...event("e1", { text: "yes" }), kind: "approval" }, work), EventConflictError);
    assert.deepEqual(store.queue.claim("w", 1000)?.event.payload, { text: "yes" });
    assert.equal(store.queue.jobs(runId).length, 1);
  });

  it("the same ID from another source is another event", () => {
    assert.notEqual(store.queue.accept(event("e1"), work).runId, store.queue.accept({ ...event("e1"), source: "calendar" }, work).runId);
  });

  it("an event is not stored without its run and job", () => {
    assert.throws(() => store.queue.accept(event("e1"), { workflow: "test", maxAttempts: 0 }), /CHECK/);
    assert.equal(store.queue.accept(event("e1"), work).duplicate, false);
  });
});

describe("claims and leases", () => {
  it("two connections never hold the same job", () => {
    store.queue.accept(event("e1"), work);
    assert.ok(store.queue.claim("w1", 1000));
    assert.equal(other.queue.claim("w2", 1000), undefined);
  });

  it("a worker that lost its lease cannot change anything, also before somebody else takes the job", () => {
    const stale = claimOne(store);
    state.now += 1000;
    for (const write of [
      () => store.queue.succeed(stale.lease), () => store.queue.fail(stale.lease, "x"), () => store.queue.retry(stale.lease, "x", 0), () => store.queue.renew(stale.lease, 1000),
      () => store.queue.release(stale.lease), () => store.queue.wait(stale.lease, "x", "x"), () => store.queue.fenced(stale.lease, () => store.agentRuns.start(stale.run.run_id, "a", null)),
    ]) assert.throws(write, LeaseLostError);

    const current = other.queue.claim("w2", 1000)!;
    assert.equal(current.job.id, stale.job.id);
    assert.throws(() => store.queue.succeed(stale.lease), LeaseLostError);
    other.queue.succeed(current.lease);
    assert.equal(store.queue.run(stale.run.run_id)?.state, "succeeded");
    assert.throws(() => store.queue.fail(stale.lease, "late"), LeaseLostError);
    assert.equal(store.queue.run(stale.run.run_id)?.state, "succeeded");
  });

  it("a renewed lease stays valid", () => {
    const { lease } = claimOne(store);
    state.now += 900;
    store.queue.renew(lease, 1000);
    state.now += 900;
    assert.equal(other.queue.claim("w2", 1000), undefined);
    store.queue.succeed(lease);
  });
});

describe("retries", () => {
  it("are paused, limited, and end in a failed run that keeps everything", () => {
    const { runId } = store.queue.accept(event("e1"), work);
    const results = [];
    for (let i = 0; i < 3; i++) {
      results.push(store.queue.retry(store.queue.claim("w", 1000)!.lease, "no answer", 500));
      assert.equal(store.queue.claim("w", 1000), undefined);
      state.now += 500;
    }
    assert.deepEqual(results, ["queued", "queued", "failed"]);
    assert.equal(store.queue.claim("w", 1000), undefined);
    assert.deepEqual(store.queue.runsIn("failed").map((run) => [run.run_id, run.last_error]), [[runId, "stopped after 3 attempts: no answer"]]);

    store.queue.redrive(runId);
    assert.throws(() => store.queue.redrive(runId), /only a failed run/);
    const again = store.queue.claim("w", 1000)!;
    assert.deepEqual([again.run.run_id, again.job.attempts, again.event.eventId, store.queue.jobs(runId).length], [runId, 1, "e1", 2]);
  });

  it("a stopped worker uses up no attempt, but a job that keeps stopping workers is ended", () => {
    const { runId } = store.queue.accept(event("e1"), { workflow: "test", maxAttempts: 1 });
    let claims = 0;
    while (store.queue.claim("w", 1000)) {
      assert.equal(store.queue.jobs(runId)[0]!.attempts, 1);
      claims++;
      state.now += 1000;
    }
    assert.equal(claims, 11);
    assert.match(store.queue.run(runId)!.last_error!, /its worker stopped 11 times/);
  });

  it("a waiting run is released only by what it waits for", () => {
    const { lease, run } = claimOne(store);
    store.queue.wait(lease, "action:a", "unclear");
    assert.deepEqual([store.queue.resume("action:b"), store.queue.claim("w", 1000)], [0, undefined]);
    assert.equal(store.queue.resume("action:a"), 1);
    assert.equal(store.queue.claim("w", 1000)?.run.run_id, run.run_id);
  });
});

describe("work for later and for one prospect at a time", () => {
  const about = (id: string, prospect: string) => ({ ...event(id), payload: { prospect } });

  it("starts at its business time, however much real time goes by", () => {
    state.wall = state.now;
    const { runId } = store.queue.accept(event("later"), { ...work, dueAt: new Date(state.now + 86_400_000) });
    state.wall += 10 * 86_400_000;
    assert.deepEqual([store.queue.claim("w", 1000), store.queue.nextDue()], [undefined, undefined]);
    state.now += 86_400_000;
    assert.ok(store.queue.nextDue());
    assert.equal(store.queue.claim("w", 1000)?.run.run_id, runId);
  });

  it("two workers never work on the same prospect together; others go on, and a waiting run keeps nobody out", () => {
    for (const [id, prospect] of [["a1", "ash"], ["a2", "ash"], ["b1", "birch"]] as const) store.queue.accept(about(id, prospect), work);
    const first = store.queue.claim("w1", 1000)!;
    const second = other.queue.claim("w2", 1000)!;
    assert.deepEqual([first.event.eventId, second.event.eventId], ["a1", "b1"]);
    assert.equal(other.queue.claim("w3", 1000), undefined);
    store.queue.wait(first.lease, "the owner", "a question");
    const third = other.queue.claim("w3", 1000)!;
    assert.equal(third.event.eventId, "a2");
    assert.equal(store.queue.resume("the owner"), 1);
    assert.equal(store.queue.claim("w1", 1000), undefined, "the resumed run waits for its turn");
    other.queue.succeed(third.lease);
    assert.equal(store.queue.claim("w1", 1000)?.event.eventId, "a1");
  });

  it("a worker that died does not block its prospect for ever", () => {
    store.queue.accept(about("a1", "ash"), work);
    store.queue.claim("dead", 1000);
    state.now += 1001;
    assert.equal(other.queue.claim("w", 1000)?.event.eventId, "a1");
  });
});
