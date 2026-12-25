import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ActionFailedError, ActionRunner, ActionUncertainError } from "../../src/actions/runner.ts";
import { NotAppliedError } from "../../src/actions/service.ts";
import { TimedWaitError, WaitError } from "../../src/errors.ts";
import { ActionConflictError, actionId, type ActionSpec } from "../../src/store/actions.ts";
import { LeaseLostError, type Claim } from "../../src/store/queue.ts";
import type { Store } from "../../src/store/store.ts";
import { delay } from "../../src/util.ts";
import { MockService, type MockOptions } from "../support/mock-service.ts";
import { claimOne, order, State } from "../support/state.ts";
import { proofOf } from "../support/owner.ts";

const HOUR = 3_600_000;
let state: State;
let store: Store;
let runner: ActionRunner;
let claim: Claim;
let service: MockService;
const id = actionId("pilot_order", "prospect-7", "pilot-1");

function use(options: MockOptions): void {
  service?.close();
  service = new MockService(join(state.dir, `service-${Object.keys(options).join("-")}.db`), options);
}
beforeEach(() => {
  state = new State();
  store = state.open();
  runner = new ActionRunner(store, { authorize: () => {}, sendTimeoutMs: 100 });
  claim = claimOne(store, "e1", 100 * HOUR);
  use({});
});
afterEach(() => { service.close(); state.remove(); });

const perform = (spec: ActionSpec = order()) => runner.perform(claim.run.run_id, claim.lease, spec, service, new AbortController().signal);
const stateOf = () => store.actions.get(id)?.state;
const states = () => store.actions.history(id).map((row) => row.state);

describe("identity and intent", () => {
  it("stores the intent before the call, then the result, the versions and the history", async () => {
    let seen: string | undefined;
    runner = new ActionRunner(store, { authorize: (action) => { seen = action.state; } });
    const result = await perform();
    assert.equal(seen, "pending");
    assert.deepEqual(result, { actionId: id, externalId: "ext-1", result: { accepted: true }, replayed: false });
    const row = store.actions.get(id)!;
    assert.deepEqual([row.state, row.attempts, row.external_id, JSON.parse(row.registry_versions_json), row.run_id], ["succeeded", 1, "ext-1", { "product:p": "1.0.0" }, claim.run.run_id]);
    assert.deepEqual(states(), ["pending", "in_progress", "succeeded"]);
  });

  it("a repeated action returns the first result without a call, also after reopening the database", async () => {
    await perform();
    store.close();
    store = state.open();
    runner = new ActionRunner(store, { authorize: () => assert.fail("nothing should be sent") });
    assert.deepEqual([(await perform()).replayed, (await perform()).externalId, service.calls], [true, "ext-1", 1]);
  });

  it("refuses the same act with other content or through another service", async () => {
    await perform();
    await assert.rejects(perform(order({ payload: { product: "p", price: 90 } })), ActionConflictError);
    const second = Object.assign(Object.create(service), { name: "second-channel" });
    await assert.rejects(runner.perform(claim.run.run_id, claim.lease, order({ service: "second-channel" }), second, new AbortController().signal), ActionConflictError);
    assert.deepEqual([service.effects, stateOf()], [1, "succeeded"]);
  });

  it("keeps messages, approval requests and orders apart, and needs registry versions", async () => {
    for (const kind of ["message", "approval_request", "pilot_order"] as const) await perform(order({ kind }));
    assert.equal(service.effects, 3);
    await assert.rejects(perform(order({ key: "other", registryVersions: {} })), /registry versions/);
    assert.notEqual(actionId("message", "a", "bc"), actionId("message", "ab", "c"));
  });

  it("sends nothing without permission, and asks again for every attempt", async () => {
    let allowed = false;
    let asked = 0;
    runner = new ActionRunner(store, { authorize: () => { asked++; if (!allowed) throw new Error("not allowed"); } });
    await assert.rejects(perform(), /not allowed/);
    assert.deepEqual([stateOf(), store.actions.get(id)?.attempts, service.calls], ["pending", 0, 0]);
    allowed = true;
    service.faults = ["unavailable"];
    await assert.rejects(perform(), NotAppliedError);
    await perform();
    assert.deepEqual([asked, service.effects], [3, 1]);
  });

  it("a worker without a lease cannot start a call", async () => {
    state.now += 100 * HOUR;
    await assert.rejects(perform(), LeaseLostError);
    assert.deepEqual([stateOf(), service.calls], [undefined, 0]);
  });
});

describe("clear answers", () => {
  it("a refusal is final", async () => {
    service.faults = ["refuse"];
    await assert.rejects(perform(), ActionFailedError);
    await assert.rejects(perform(), ActionFailedError);
    assert.deepEqual([stateOf(), service.effects], ["failed", 0]);
  });

  it("a temporary refusal leaves the action pending, so it can be sent again even without reconciliation", async () => {
    service.faults = ["unavailable"];
    await assert.rejects(perform(), NotAppliedError);
    assert.equal(stateOf(), "pending");
    await perform();
    assert.deepEqual([stateOf(), store.actions.get(id)?.attempts, service.effects], ["succeeded", 2, 1]);
  });
});

describe("a service with a limit on requests in a minute", () => {
  it("says how long to wait: the act stays pending, and the run waits that long without using up an attempt", async () => {
    const send = service.send.bind(service);
    service.send = async () => { service.send = send; throw new NotAppliedError("429 too many messages", { retryable: true, retryAfterMs: 40_000 }); };
    const before = store.wall().getTime();
    await assert.rejects(perform(), (error) => error instanceof TimedWaitError && error.waitingFor === `service:${service.name}` && error.until.getTime() - before >= 40_000);
    assert.equal(stateOf(), "pending");
    await perform();
    assert.deepEqual([stateOf(), service.effects], ["succeeded", 1]);
  });
});

describe("a lost answer is not a failure", () => {
  it("lookup finds the effect, and nothing is sent again", async () => {
    use({ settleMs: 1000 });
    service.faults = ["lose_answer"];
    await assert.rejects(perform(), ActionUncertainError);
    assert.equal(stateOf(), "uncertain");
    assert.deepEqual([(await perform()).externalId, stateOf(), service.calls, service.effects], ["ext-1", "succeeded", 1, 1]);
    assert.deepEqual(states(), ["pending", "in_progress", "uncertain", "succeeded"]);
  });

  it("an idempotent service gets the same key again and applies it once", async () => {
    use({ idempotencyWindowMs: null });
    service.faults = ["lose_answer"];
    await assert.rejects(perform(), ActionUncertainError);
    await perform();
    assert.deepEqual([stateOf(), service.calls, service.effects], ["succeeded", 2, 1]);
  });

  it("a refusal after a lost answer settles the act only when the service answers for every attempt", async () => {
    for (const everyAttempt of [false, true]) {
      use({ idempotencyWindowMs: null });
      const send = service.send.bind(service);
      service.faults = ["lose_answer"];
      await assert.rejects(perform(), ActionUncertainError);
      service.send = async () => { throw new NotAppliedError("not possible", { retryable: false, everyAttempt }); };
      await assert.rejects(perform());
      assert.equal(stateOf(), everyAttempt ? "failed" : "uncertain");
      service.send = send;
    }
  });

  it("a service that never answers counts as unknown at the deadline", async () => {
    use({ settleMs: 1000 });
    service.faults = ["hang"];
    await assert.rejects(perform(), ActionUncertainError);
    assert.match(store.actions.get(id)!.last_error!, /no answer within 100 ms/);
    await perform();
    assert.equal(service.effects, 1);
  });

  it("without lookup or idempotency it waits for the owner and is never sent again", async () => {
    service.faults = ["lose_answer"];
    await assert.rejects(perform(), WaitError);
    for (let i = 0; i < 3; i++) await assert.rejects(perform(), WaitError);
    assert.deepEqual([stateOf(), service.calls, service.effects], ["needs_owner", 1, 1]);
    assert.deepEqual(states(), ["pending", "in_progress", "uncertain", "needs_owner"]);
  });
});

describe("reconciliation that gives no clear answer", () => {
  it("stays uncertain while lookup is unavailable, and sends nothing", async () => {
    use({ settleMs: 0 });
    service.faults = ["lose_answer"];
    service.lookupDown = true;
    for (let i = 0; i < 3; i++) await assert.rejects(perform(), ActionUncertainError);
    assert.deepEqual([stateOf(), service.calls], ["uncertain", 1]);
    service.lookupDown = false;
    await perform();
    assert.deepEqual([stateOf(), service.effects], ["succeeded", 1]);
  });

  it("does not hang when the worker is already shutting down and the lookup ignores its signal", async () => {
    use({ settleMs: 0 });
    service.faults = ["lose_request"];
    await assert.rejects(perform(), ActionUncertainError);
    service.lookup!.find = () => new Promise(() => {});
    const attempt = runner.perform(claim.run.run_id, claim.lease, order(), service, AbortSignal.abort(new Error("shutdown")));
    await assert.rejects(Promise.race([attempt, delay(1_000)]), /shutdown/);
    assert.equal(stateOf(), "uncertain");
  });

  it("trusts 'not found' only after the request can no longer arrive", async () => {
    use({ settleMs: 60_000 });
    service.faults = ["lose_request"];
    await assert.rejects(perform(), ActionUncertainError);
    await assert.rejects(perform(), /may still arrive/);
    assert.equal(service.calls, 0);
    state.now += 60_000;
    await perform();
    assert.deepEqual([stateOf(), service.effects], ["succeeded", 1]);
  });

  it("measures how long it has waited in real time: a simulation that jumps ahead proves nothing", async () => {
    use({ settleMs: 60_000 });
    state.wall = state.now;
    service.faults = ["lose_request"];
    await assert.rejects(perform(), ActionUncertainError);
    state.now += 50 * HOUR;
    await assert.rejects(perform(), /cannot be reconciled yet/);
    state.wall += 60_000;
    await perform();
    assert.deepEqual([stateOf(), service.effects], ["succeeded", 1]);
  });

  it("asks the owner when 'not found' never proves anything", async () => {
    use({ settleMs: null });
    service.faults = ["lose_request"];
    await assert.rejects(perform(), ActionUncertainError);
    await assert.rejects(perform(), WaitError);
    assert.deepEqual([stateOf(), service.calls], ["needs_owner", 0]);
  });

  it("does not repeat a key that the service may have forgotten", async () => {
    use({ idempotencyWindowMs: 24 * HOUR });
    service.faults = ["lose_answer"];
    await assert.rejects(perform(), ActionUncertainError);
    state.now += 24 * HOUR;
    await assert.rejects(perform(), WaitError);
    assert.deepEqual([stateOf(), service.calls, service.effects], ["needs_owner", 1, 1]);
  });

  it("a refused repeat says nothing about the first attempt", async () => {
    use({ idempotencyWindowMs: null });
    for (const fault of ["unavailable", "refuse"] as const) {
      const spec = order({ key: fault });
      service.faults = ["lose_answer", fault];
      await assert.rejects(perform(spec), ActionUncertainError);
      await assert.rejects(perform(spec), ActionUncertainError);
      assert.equal(store.actions.get(actionId("pilot_order", "prospect-7", fault))?.state, "uncertain");
      await perform(spec);
    }
    assert.equal(service.effects, 2);
  });
});

describe("workers that overlap", () => {
  it("an action that another live worker is sending is left alone", async () => {
    store.queue.fenced(claim.lease, () => { store.actions.record(claim.run.run_id, order()); store.actions.begin(id, "pending", claim.lease.token, store.actions.get(id)!.request_sha256); });
    const second = claimOne(store, "e2");
    await assert.rejects(runner.perform(second.run.run_id, second.lease, order(), service, new AbortController().signal), /another worker is sending/);
    assert.deepEqual([stateOf(), service.calls], ["in_progress", 0]);
  });

  it("a late answer from the first worker settles the action and releases the waiting run", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slow = { name: service.name, send: async (request: { idempotencyKey: string; payload: unknown }) => { await gate; return service.apply(request.idempotencyKey, request.payload); } };
    runner = new ActionRunner(store, { authorize: () => {}, sendTimeoutMs: 60_000 });
    const first = runner.perform(claim.run.run_id, claim.lease, order(), slow, new AbortController().signal);
    state.now += 100 * HOUR;
    const second = store.queue.claim("w2", 1000)!;
    const refused = await runner.perform(second.run.run_id, second.lease, order(), service, new AbortController().signal).catch((error: unknown) => error);
    assert.ok(refused instanceof WaitError);
    store.queue.wait(second.lease, refused.waitingFor, refused.message);
    release();
    await first;
    assert.deepEqual([stateOf(), service.effects, store.queue.run(claim.run.run_id)?.state], ["succeeded", 1, "queued"]);
  });
});

describe("the owner settles what cannot be found out", () => {
  const settle = (action: string, result: "happened" | "did_not_happen" | "give_up", external_id?: string) => proofOf("settle", { action, result, ...(external_id ? { external_id } : {}) });
  const stuck = async () => {
    service.faults = ["lose_answer"];
    const error = await perform().catch((e: unknown) => e) as WaitError;
    store.queue.wait(claim.lease, error.waitingFor, error.message);
  };
  const resumed = () => { claim = store.queue.claim("w", HOUR)!; };

  it("happened: the run continues and nothing is sent", async () => {
    await stuck();
    runner.resolve(settle(id, "happened", "ext-1"));
    resumed();
    assert.deepEqual([(await perform()).externalId, service.calls], ["ext-1", 1]);
    assert.match(store.actions.history(id).at(-1)!.note, /owner decided: happened/);
  });

  it("did not happen: it is sent once more. Give up: it is not", async () => {
    await stuck();
    runner.resolve(settle(id, "did_not_happen"));
    resumed();
    await perform();
    assert.deepEqual([stateOf(), service.calls], ["succeeded", 2]);
    assert.throws(() => runner.resolve(settle(id, "give_up")), /not waiting for a decision/);
    service.faults = ["lose_answer"];
    await assert.rejects(perform(order({ key: "second" })), WaitError);
    runner.resolve(settle(actionId("pilot_order", "prospect-7", "second"), "give_up"));
    await assert.rejects(perform(order({ key: "second" })), ActionFailedError);
  });
});
