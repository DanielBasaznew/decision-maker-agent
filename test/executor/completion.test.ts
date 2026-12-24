import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AgentBench, call, finish, ownerGate, say, turnOf } from "../support/agent-bench.ts";
import type { Reply } from "../support/mock-provider.ts";

let bench: AgentBench;
beforeEach(async () => { bench = new AgentBench(); await bench.provider.start(); });
afterEach(() => bench.close());

const script = (...turns: Reply[]) => { bench.provider.script = (body) => turns[Math.min(turnOf(body), turns.length) - 1]!; };
const order = call("submit_pilot_order", { product: "delivery-harness" });
const hello = (purpose = "first") => call("send_message", { purpose, person: "ada", text: "Hello Ada" });
/** Text without a call: the agent never reports. */
const chatter: Reply = { ...say(), text: "All done!" } as Reply;

describe("the act is done, but the agent's closing report is missing", () => {
  it("the run ends as succeeded, with a result made from the ledger and no further model call", async () => {
    script(say(call("read_pilot_spec"), order), say(call("read_pilot_spec")));
    const runId = bench.assign("pilot");
    assert.equal(await bench.worker().runNext(), "succeeded", bench.run(runId).last_error ?? "");
    const { turns_per_task: limit } = bench.scenario.registry.agent("pilot").budget;
    assert.deepEqual([bench.provider.requests.length, bench.service.effects], [limit, 1]);
    const result = bench.result(runId);
    assert.deepEqual([result.status, result.report, result.acts, result.unconfirmed, result.turns], ["done", "runtime", ["submit_pilot_order"], [], limit]);
    assert.match(result.summary, /Our records confirm 1 act\(s\): submit_pilot_order\. The agent gave no closing report/);
    assert.match(result.open_points[0], /used all|without a result/);
    assert.deepEqual(bench.steps(runId, "finished"), [{ status: "done", unconfirmed: [], turns: limit, report: "runtime", acts: ["submit_pilot_order"], notify: true }]);

    // Neither a retry of this run nor a new task about the same agreement orders again.
    assert.throws(() => bench.store.queue.redrive(runId), /only a failed run/);
    assert.equal(await bench.worker().runNext(), undefined);
    script(say(order), say(finish(["submit_pilot_order"])));
    const again = bench.assign("pilot");
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.deepEqual([bench.service.calls, bench.steps(again, "tool")[0].replayed, bench.result(again).report], [1, true, "agent"]);
  });

  it("the same when the token budget ends, or the model stays away until the last attempt", async () => {
    script(say(hello()), { status: 400 });
    const refused = bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.equal(bench.result(refused).report, "runtime");

    script(say(hello("second")), { status: 500 });
    const away = bench.assign("outreach", {}, 2);
    assert.equal(await bench.worker().runNext(), "queued", "another attempt may still bring the report");
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.deepEqual([bench.result(away).report, bench.service.effects], ["runtime", 2]);

    script({ ...say(hello("third")), usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: bench.scenario.registry.agent("outreach").budget.tokens_per_day } }, say(finish()));
    const broke = bench.assign("outreach");
    const before = bench.provider.requests.length;
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.deepEqual([bench.result(broke).report, bench.provider.requests.length], ["runtime", before + 1]);
    assert.match(bench.result(broke).open_points[0], /model budget reached/);

    const nothing = bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "waiting", "nothing was done, so nothing is reported as done, and the next simulated day has new tokens");
    assert.match(bench.run(nothing).waiting_for!, /^budget:/);
    assert.equal(bench.record(nothing).result_json, null);
  });

  it("names what was tried and did not happen", async () => {
    script(say(hello(), order), { status: 400 });
    const runId = bench.assign("outreach");
    await bench.worker().runNext();
    assert.deepEqual(bench.result(runId).open_points.slice(1), ["submit_pilot_order was tried and did not happen."]);
  });
});

describe("no result is made up", () => {
  it("while an act is unclear, or when the service refused all of them", async () => {
    bench.close();
    bench = new AgentBench({});
    await bench.provider.start();
    bench.service.faults = ["lose_answer"];
    script(say(hello()), { status: 400 });
    const unclear = bench.assign("outreach", {}, 1);
    assert.notEqual(await bench.worker().runNext(), "succeeded");
    assert.equal(bench.record(unclear).result_json, null);

    bench.service.faults = ["refuse"];
    script(say(hello("second")), { status: 400 });
    const failed = bench.assign("outreach", {}, 1);
    assert.equal(await bench.worker().runNext(), "failed");
    assert.equal(bench.record(failed).result_json, null);
  });

  it("while another act of the run waits for the owner", async () => {
    bench.gate = ownerGate(["submit_pilot_order"], new Map());
    script(say(call("request_approval", { summary: "The pilot is agreed." }), order), chatter);
    const runId = bench.assign("pilot");
    assert.equal(await bench.worker().runNext(), "waiting");
    assert.deepEqual([bench.record(runId).result_json, bench.service.effects], [null, 1]);
  });
});
