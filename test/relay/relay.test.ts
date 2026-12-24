import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Logger } from "../../src/log.ts";
import { RelayConnection } from "../../src/relay/connection.ts";
import { RelayWorker, type RelayWorkerOptions } from "../../src/relay/worker.ts";
import { delay } from "../../src/util.ts";
import { EndpointBench, event, start, stop, TOKEN } from "../support/endpoint-bench.ts";
import { FakeRelay, relayItem } from "../support/fake-relay.ts";

let bench: EndpointBench;
let relay: FakeRelay;
let worker: RelayWorker | undefined;
let lines: string[];
beforeEach(async () => { bench = new EndpointBench(); relay = new FakeRelay({ reofferMs: 300 }); lines = []; await relay.start(); });
afterEach(async () => { await worker?.stop(500); worker = undefined; await relay.stop(); await bench.remove(); });

function connect(options: Partial<RelayWorkerOptions> = {}, key = relay.key): RelayWorker {
  const log = new Logger((line) => lines.push(line));
  worker = new RelayWorker({ connection: new RelayConnection(relay.url, key, log, { connectTimeoutMs: 500 }), inbox: bench.store.inbox, reception: bench.reception, log, waitSeconds: 1, pollGraceMs: 500, ...options });
  worker.start();
  return worker;
}
const until = async (done: () => boolean, ms = 8_000) => { for (const end = Date.now() + ms; !done() && Date.now() < end;) await delay(10); assert.ok(done(), "it did not happen in time"); };
async function answered(item: ReturnType<typeof relayItem>) {
  await until(() => relay.repliesFor(item.message_id).length > 0);
  return relay.repliesFor(item.message_id)[0]!;
}

describe("the relay connector", () => {
  it("answers the calls of a contract check, each stored before it is acknowledged", async () => {
    relay.onAck = (id) => assert.ok(bench.store.inbox.get("relay", id), "acknowledged before it was stored");
    connect();
    const health = relayItem("health", "describe");
    relay.enqueue(health);
    assert.deepEqual([(await answered(health)).output?.["contract"], (await answered(health)).output?.["contract_version"]], ["operator", "1"]);
    // As the check of Week 2 sent it: no real address, and a token that has expired.
    const first = relayItem("call", "start_session", start("check-run_id", { world: { mcp_url: "check-mcp_url", operator_token: TOKEN, expires_at: "2020-01-01T00:00:00Z" } }));
    relay.enqueue(first);
    assert.deepEqual((await answered(first)).output, { accepted: true });
    // A repeat arrives in a new message with the same key.
    for (const [tool, args] of [["start_session", start("check-run_id")], ["deliver", event()], ["deliver", event()], ["status", {}], ["stop", stop()], ["stop", stop()]] as const) {
      const item = relayItem("call", tool, args);
      relay.enqueue(item);
      const reply = await answered(item);
      assert.ok(reply.output && reply.status === "accepted", tool);
      assert.ok(reply.at < (item["deadline_ms"] as number), "within its deadline");
    }
    assert.deepEqual([bench.count("sessions"), bench.count("inbound_events"), bench.count("kill_switch")], [1, 1, 1]);
    assert.equal(relay.acks.length, 8);
    const log = lines.join("\n");
    assert.ok(!log.includes(relay.key) && !log.includes(TOKEN), "a secret was logged");
  });

  it("answers a wrong or unknown call with an error that says why", async () => {
    connect();
    const wrong = [relayItem("call", "deliver", { event_id: "x" }), relayItem("call", "other"), relayItem("webhook", "describe"), relayItem("call", "start_session", start(), { deadlineMs: Date.now() - 1 })];
    for (const item of wrong) relay.enqueue(item);
    const codes = await Promise.all(wrong.map(async (item) => (await answered(item)).error?.code));
    assert.deepEqual(codes, ["invalid_arguments", "unknown_tool", "invalid_arguments", "deadline_exceeded"]);
    assert.equal(bench.store.sessions.current(), undefined);
  });

  it("handles a message once that is offered again because the acknowledgement was lost", async () => {
    await bench.endpoint.call("start_session", start());
    connect();
    relay.dropAcks = true;
    const item = relayItem("call", "deliver", event());
    relay.enqueue(item);
    await until(() => bench.store.db.get<{ n: number }>("SELECT repeats AS n FROM endpoint_messages")?.n! >= 1);
    relay.dropAcks = false;
    await until(() => relay.acks.length > 0);
    assert.deepEqual([bench.count("inbound_events"), bench.count("endpoint_messages")], [1, 1]);
    assert.ok(relay.repliesFor(item.message_id).every((reply) => reply.output?.["status"] === "accepted"));
  });

  it("does not let a slow start_session hold up a health check", async () => {
    let release: () => void = () => {};
    bench.work = () => new Promise((resolve) => { release = resolve; });
    bench.loop.start();
    await bench.endpoint.call("start_session", start());
    await bench.endpoint.call("deliver", event());
    await until(() => bench.store.queue.runsIn("running").length === 1);
    connect({ pollers: 1 });
    const slow = relayItem("call", "start_session", start("run-2"));
    const health = relayItem("health", "describe");
    relay.enqueue(slow);
    relay.enqueue(health);
    await answered(health);
    assert.equal(relay.repliesFor(slow.message_id).length, 0);
    release();
    await answered(slow);
  });
});

describe("relay outages and restarts", () => {
  it("reconnects after the relay was gone, and loses no message", async () => {
    connect();
    await until(() => relay.sessionsOpened === 1);
    await relay.stop();
    const item = relayItem("health", "describe");
    relay.enqueue(item);
    await relay.restart();
    await answered(item);
    assert.equal(relay.sessionsOpened, 2);
  });

  it("gives up connections that no longer answer and opens a new one", async () => {
    connect();
    await until(() => relay.concurrentPolls > 0);
    assert.ok(relay.halfOpen() > 0);
    const item = relayItem("health", "describe");
    relay.enqueue(item);
    await answered(item);
  });

  it("brings the answer once the relay takes it again, without carrying the call out twice", async () => {
    await bench.endpoint.call("start_session", start());
    connect();
    relay.onAck = () => { relay.failing = true; };
    const item = relayItem("call", "deliver", event());
    relay.enqueue(item);
    await until(() => bench.store.inbox.get("relay", item.message_id)?.answer_json != null);
    await delay(200);
    assert.equal(relay.repliesFor(item.message_id).length, 0);
    relay.failing = false;
    assert.equal((await answered(item)).output?.["status"], "accepted");
    assert.equal(bench.count("inbound_events"), 1);
  });

  it("after a restart goes on with what was accepted and with answers that never arrived", async () => {
    await bench.endpoint.call("start_session", start());
    // Accepted and acknowledged, then the program ended: the relay does not offer it again.
    const accepted = relayItem("call", "deliver", event("evt-1"));
    relay.knowDelivered(accepted);
    bench.reception.receive("relay", accepted.message_id, accepted, "deliver");
    bench.store.inbox.acked("relay", accepted.message_id);
    // Carried out as well, but the answer was not sent.
    const done = relayItem("call", "deliver", event("evt-2"));
    relay.knowDelivered(done);
    bench.reception.receive("relay", done.message_id, done, "deliver");
    await bench.reception.answer("relay", done.message_id, { tool: "deliver", args: done["args"] as Record<string, unknown> });
    await bench.close();
    bench.open();
    connect();
    assert.equal((await answered(accepted)).output?.["status"], "accepted");
    assert.equal((await answered(done)).output?.["status"], "accepted");
    assert.equal(bench.count("inbound_events"), 2);
    await until(() => bench.store.inbox.unfinished("relay").length === 0);
    assert.equal(bench.store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM endpoint_messages WHERE sealed_item IS NOT NULL")!.n, 0);
  });

  it("tries a call again when our own database failed, and in the end reports an error that can be repeated", async () => {
    await bench.endpoint.call("start_session", start());
    const call = bench.endpoint.call.bind(bench.endpoint);
    let failures = 1;
    bench.endpoint.call = (...args) => (failures-- > 0 ? Promise.reject(new Error("database is locked")) : call(...args));
    connect();
    const item = relayItem("call", "deliver", event());
    relay.enqueue(item);
    assert.equal((await answered(item)).output?.["status"], "accepted");
    failures = 3;
    const failed = relayItem("call", "deliver", event("evt-2"));
    relay.enqueue(failed);
    assert.equal((await answered(failed)).error?.code, "internal_error");
    const repeat = relayItem("call", "deliver", event("evt-2"));
    relay.enqueue(repeat);
    assert.equal((await answered(repeat)).output?.["status"], "accepted");
  });

  it("says that the key was refused, without showing it", async () => {
    connect({}, "swrelay.v1.a-wrong-key");
    await until(() => relay.rejectedAuth > 0 && lines.some((line) => line.includes("relay refused the key")));
    assert.ok(!lines.join().includes("a-wrong-key"));
  });
});
