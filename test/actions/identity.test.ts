import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { mockTools } from "../../demo/agents/mock-tools.ts";
import { ActionRunner } from "../../src/actions/runner.ts";
import { exportTrace } from "../../src/executor/trace.ts";
import { Toolbox } from "../../src/executor/tools.ts";
import { ActionConflictError } from "../../src/store/actions.ts";
import { AgentBench, call, finish, lastResults, say, turnOf } from "../support/agent-bench.ts";
import type { Reply } from "../support/mock-provider.ts";
import { MockService } from "../support/mock-service.ts";
import { claimOne, order, State } from "../support/state.ts";

describe("the identity of an act comes from the runtime", () => {
  let bench: AgentBench;
  beforeEach(async () => { bench = new AgentBench(); await bench.provider.start(); });
  afterEach(() => bench.close());
  const script = (...turns: Reply[]) => { bench.provider.script = (body) => turns[Math.min(turnOf(body), turns.length) - 1]!; };
  const work = () => bench.worker({ tools: new Toolbox(mockTools(bench.service)) }).runNext();
  const reply = (text: string) => call("send_reply", { person: "ada", text });
  const rows = (kind: string) => bench.store.db.all<{ business_key: string; state: string; run_id: string }>("SELECT * FROM action_ledger WHERE kind = ? AND run_id IN (SELECT run_id FROM agent_runs) ORDER BY rowid", kind);

  it("one message is answered once, also in other words, by another run, or after a restart", async () => {
    const about = bench.scenario.reply("Does it run on two repositories?").source.event;
    script(say(reply("One repository."), reply("Only one repository.")), say(finish(["send_reply"])));
    bench.assign("conversation", { about });
    assert.equal(await work(), "succeeded");
    const [first, second] = lastResults(bench.provider.requests[1]!.body);
    assert.match(first!, /^Done/);
    assert.match(second!, /^It did not happen: message "send_reply mail\/.*already recorded as succeeded, with a different/);
    bench.scenario.reopen();
    script(say(reply("One repository.")), say(finish(["send_reply"])));
    bench.assign("conversation", { about });
    assert.equal(await work(), "succeeded");
    assert.match(lastResults(bench.provider.requests.at(-1)!.body)[0]!, /^Already done earlier/);
    assert.deepEqual([bench.service.effects, rows("message").length], [1, 1]);
  });

  it("answers to two messages are two acts, although the words are the same", async () => {
    script(say(reply("Yes.")), say(finish(["send_reply"])));
    for (const text of ["Is it Monday?", "Is it Tuesday?"]) {
      bench.assign("conversation", { about: bench.scenario.reply(text).source.event });
      assert.equal(await work(), "succeeded");
    }
    assert.equal(bench.service.effects, 2);
  });

  it("a model has no field in which it could name an act", async () => {
    script(say(call("send_reply", { person: "ada", text: "Yes.", purpose: "again-1" }), call("submit_pilot_order", { product: "delivery-harness", order: "second" })), say(finish()));
    bench.assign("conversation");
    await work();
    assert.ok(lastResults(bench.provider.requests[1]!.body).every((text) => text.startsWith("Refused")));
    for (const tool of mockTools(bench.service)) {
      if (tool.does === "act") assert.ok(Object.keys(tool.input.shape).every((field) => ["person", "text", "questions", "summary", "product"].includes(field)), tool.id);
    }
  });

  it("an order belongs to the message in which the customer agreed: two tasks for one agreement place it once", async () => {
    script(say(call("submit_pilot_order", { product: "delivery-harness" })), say(finish(["submit_pilot_order"])));
    for (let i = 0; i < 2; i++) { bench.assign("pilot"); assert.equal(await work(), "succeeded"); }
    assert.deepEqual([bench.service.effects, rows("pilot_order").map((row) => row.business_key)], [1, [rows("pilot_order")[0]!.business_key]]);
    assert.match(rows("pilot_order")[0]!.business_key, /^submit_pilot_order mail\/e\d+ delivery-harness$/);
  });

  it("without one confirmed agreement there is nothing to order", async () => {
    script(say(call("submit_pilot_order", { product: "spec-readiness-audit" })), say(finish()));
    bench.assign("pilot");
    await work();
    assert.match(lastResults(bench.provider.requests[1]!.body)[0]!, /no single confirmed agreement/);
    assert.equal(bench.service.calls, 0);
  });

  it("the prospect reads approved words; the evidence IDs stay in our trace", async () => {
    const claim = bench.scenario.registry.sellableClaims("delivery-harness")[4]!;
    script(say(reply(`It works on GitHub (${claim.id}).`), reply(`Thanks. {{${claim.id}}}`)), say(finish(["send_reply"])));
    const runId = bench.assign("conversation");
    assert.equal(await work(), "succeeded");
    assert.match(lastResults(bench.provider.requests[1]!.body)[0]!, /shows the internal name EV-P1-05/);
    const row = bench.store.db.get<{ payload_json: string }>("SELECT payload_json FROM action_ledger WHERE run_id = ?", runId)!;
    const { text } = JSON.parse(row.payload_json) as { text: string };
    assert.ok(text.includes(claim.claim) && text.includes(claim.qualifier) && !text.includes(claim.id));
    assert.deepEqual(exportTrace(bench.store, runId, "x").find((line) => line["result"] === "done")!["evidence"], [claim.id]);
  });
});

describe("the ledger and a proposal with other content", () => {
  let state: State;
  beforeEach(() => { state = new State(); });
  afterEach(() => state.remove());
  const cheaper = order({ payload: { product: "p", price: 90 } });

  it("replaces what was not sent, keeps the note, and never sends the older content", () => {
    const store = state.open();
    const { run, lease } = claimOne(store);
    const old = store.actions.record(run.run_id, order());
    const next = store.actions.record(run.run_id, cheaper);
    assert.deepEqual([next.action_id, JSON.parse(next.payload_json).price], [old.action_id, 90]);
    assert.match(store.actions.history(old.action_id).at(-1)!.note, /replaced by other content/);
    // The worker that still holds the older content comes too late.
    assert.throws(() => store.actions.begin(old.action_id, "pending", lease.token, old.request_sha256), ActionConflictError);
    assert.equal(store.actions.get(old.action_id)!.attempts, 0);
  });

  it("clears up an unclear send first, and only then refuses the other content", async () => {
    const store = state.open();
    const { run, lease } = claimOne(store, "e1", 100_000);
    const service = new MockService(join(state.dir, "s.db"), { settleMs: 0 });
    try {
      const runner = new ActionRunner(store, { authorize: () => {}, sendTimeoutMs: 100 });
      const perform = (spec = order()) => runner.perform(run.run_id, lease, spec, service, new AbortController().signal);
      service.faults = ["lose_answer"];
      await assert.rejects(perform());
      await assert.rejects(perform(cheaper), ActionConflictError);
      assert.deepEqual([store.actions.inState("succeeded").length, service.effects], [1, 1]);
      // It never arrived: then the newer content may go.
      service.faults = ["lose_request"];
      await assert.rejects(perform(order({ key: "k2" })));
      await perform({ ...cheaper, key: "k2" });
      assert.deepEqual([service.effects, store.actions.inState("succeeded").map((row) => JSON.parse(row.payload_json).price).sort()], [2, [100, 90]]);
    } finally {
      service.close();
    }
  });
});
