import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { patienceFor } from "../../src/endpoint/endpoint.ts";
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
  it("brings the answer of a finished event, or of one that takes too long, before the deadline of its message, and lets a status through meanwhile", async () => {
    await bench.remove();
    const over = new AbortController();
    bench = new EndpointBench({ over: over.signal, endOf: (id) => (bench.store.db.get<{ state: string }>("SELECT r.state FROM runs r JOIN inbound_events e ON e.id = r.event WHERE e.event_id = ?", id)?.state === "succeeded" ? { status: "handled" as const, summary: "p3: handed_to_owner" } : undefined) });
    bench.work = async ({ event: { eventId }, signal }) => { await delay(eventId === "quick" ? 500 : 60_000, signal); signal.throwIfAborted(); };
    connect();
    bench.loop.start();
    const session = relayItem("call", "start_session", start());
    relay.enqueue(session);
    await answered(session);
    const quick = relayItem("call", "deliver", event("quick"));
    const status = relayItem("call", "status");
    relay.enqueue(quick);
    await until(() => bench.store.queue.runsIn("running").length === 1);
    relay.enqueue(status);
    assert.deepEqual((await answered(status)).output, { state: "working" });
    assert.equal(relay.repliesFor(quick.message_id).length, 0, "the event is still being worked on");
    assert.deepEqual((await answered(quick)).output, { event_id: "quick", status: "handled", summary: "p3: handed_to_owner" });
    const slow = relayItem("call", "deliver", event("slow"), { deadlineMs: Date.now() + 11_500 });
    relay.enqueue(slow);
    const reply = await answered(slow);
    assert.equal(reply.output?.["status"], "accepted");
    assert.ok(reply.at < (slow["deadline_ms"] as number) - 8_000);
  });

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

  // The official check of 2026-12-24: every call was answered except start_session, whose token was not text. Which form it had
  // was not kept, so each one is tried. The order of the calls is that of the check.
  for (const [form, token] of [["missing", {}], ["null", { operator_token: null }], ["object", { operator_token: { value: TOKEN } }]] as const) {
    it(`passes the calls of the official check when the world's token is ${form}`, async () => {
      connect();
      const begin = start("check-run_id", { world: { mcp_url: "check-mcp_url", expires_at: "check-expires_at", ...token } });
      const deliver = event("check-event_id", { kind: "check-kind", virtual_now: "check-virtual_now", payload: {} });
      const end = stop("check-stop_id", { reason: "check-reason", virtual_now: "check-virtual_now" });
      const replies = [];
      for (const [tool, args] of [["describe", {}], ["start_session", begin], ["describe", {}], ["deliver", deliver], ["status", {}], ["stop", end], ["deliver", deliver], ["stop", end], ["start_session", begin]] as const) {
        const item = relayItem("call", tool, args);
        relay.enqueue(item);
        const reply = await answered(item);
        assert.ok(reply.output && reply.status === "accepted", `${tool}: ${JSON.stringify(reply.error)}`);
        replies.push(reply.output);
      }
      assert.deepEqual(replies[1], { accepted: true });
      assert.deepEqual([replies[6], replies[7], replies[8]], [replies[3], replies[5], replies[1]], "a repeat gets the first answer");
      // Accepted, but with nothing that could be sent to a world.
      const session = bench.store.sessions.current()!;
      assert.deepEqual([bench.count("sessions"), session.world_token, session.world_problem], [1, null, `the token is no text (${form})`]);
      assert.ok(!session.request_json.includes("operator_token") && !lines.join("\n").includes(TOKEN));
    });
  }

  it("answers a wrong or unknown call with an error that says why", async () => {
    connect();
    const wrong = [relayItem("call", "deliver", { event_id: "x" }), relayItem("call", "other"), relayItem("webhook", "describe"), relayItem("call", "start_session", start(), { deadlineMs: Date.now() - 1 })];
    for (const item of wrong) relay.enqueue(item);
    const codes = await Promise.all(wrong.map(async (item) => (await answered(item)).error?.code));
    assert.deepEqual(codes, ["invalid_arguments", "unknown_tool", "invalid_arguments", "deadline_exceeded"]);
    assert.equal(bench.store.sessions.current(), undefined);
  });

  it("keeps the news of a service of the market once, although it is sent four times, and says so when it cannot read it", async () => {
    await bench.endpoint.call("start_session", start("run-news"));
    connect();
    // The form of practice 5: webhook_id is the same in each try, and message_id is not.
    const news = (id: string, attempt: number, type: string, runId = "run-news") => ({ ...relayItem("webhook", "", {}, { messageId: `msg_${id}.a${attempt}`, runId }), type, webhook_id: id, target: "operator", body: { type, timestamp: "2026-12-25T17:34:42Z", data: { by: "p_owner", note: "Not approved.", approved: false, decision: "rejected", approval_id: "ap_1" } } });
    const items = [1, 2, 3, 4].map((attempt) => news("evt_1", attempt, "approval.decided"));
    for (const item of [...items, news("evt_2", 1, "price.guessed"), news("evt_3", 1, "approval.decided", "another-run")]) relay.enqueue(item);
    await until(() => relay.replies.length >= 6);
    for (const item of items) assert.deepEqual((await answered(item)).output, { received: true });
    const kept = bench.store.db.all<{ event_id: string; kind: string }>("SELECT event_id, kind FROM inbound_events WHERE event_id LIKE 'evt%' ORDER BY id");
    assert.deepEqual(kept.map(({ event_id, kind }) => [event_id, kind]), [["evt_1", "approval.decided"], ["evt_2", "price.guessed"]]);
    assert.equal(bench.store.db.all("SELECT 1 FROM owner_notices WHERE text LIKE '%price.guessed%'").length, 1);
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

  // Graded run 2, MW-09: the answer was ready 11 seconds before its deadline, and the one attempt to bring it hung on a dead connection for 14.
  it("sends an answer again over a new connection when the first one is silent, long before its deadline", async () => {
    await bench.endpoint.call("start_session", start());
    connect({ replyMs: 300, pollGraceMs: 15_000 });
    relay.onAck = () => { relay.halfOpen(); };
    const item = relayItem("call", "deliver", event());
    const began = Date.now();
    relay.enqueue(item, { expiresAt: began + 5_000 });
    const reply = await answered(item);
    assert.deepEqual([reply.status, reply.output?.["status"]], ["accepted", "accepted"]);
    assert.ok(reply.at - began < 4_000, `after ${reply.at - began} ms`);
    assert.equal(bench.count("inbound_events"), 1);
  });

  it("brings the answer in time through an outage of the length that was seen, when it is ready as early as it has to be", async () => {
    await bench.endpoint.call("start_session", start());
    connect({ replyMs: 200 });
    // A tenth of the real times: 120 seconds for the call, and a network that is gone for 26 from the moment of the answer.
    const item = relayItem("call", "deliver", event());
    let again: NodeJS.Timeout | undefined;
    relay.onAck = () => { relay.halfOpen(); relay.blackhole = true; again = setTimeout(() => { relay.blackhole = false; }, 2_600); };
    relay.enqueue(item, { expiresAt: Date.now() + (120_000 - patienceFor(120_000, 120_000)) / 10 });
    try { assert.equal((await answered(item)).status, "accepted"); } finally { clearTimeout(again); }
    assert.equal(bench.count("inbound_events"), 1);
  });

  it("counts an answer as brought when the relay had it already and only its receipt was lost", async () => {
    await bench.endpoint.call("start_session", start());
    connect({ replyMs: 300 });
    const item = relayItem("call", "deliver", event());
    relay.enqueue(item);
    await answered(item);
    relay.loseReceipt = true;
    const second = relayItem("call", "deliver", event("evt-2"));
    relay.enqueue(second);
    await until(() => bench.store.inbox.unfinished("relay").length === 0 && relay.repliesFor(second.message_id).length === 2);
    assert.deepEqual(relay.repliesFor(second.message_id).map(({ status }) => status), ["accepted", "duplicate"]);
    assert.equal(bench.count("inbound_events"), 2);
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
