import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { CallRefusedError, TOOLS } from "../../src/endpoint/contract.ts";
import { patienceFor } from "../../src/endpoint/endpoint.ts";
import { PermanentError, StoppedError, WaitError } from "../../src/errors.ts";
import { MARKET_SOURCE } from "../../src/jobs/market.ts";
import { KEPT_TABLES, SESSION_TABLES } from "../../src/store/sessions.ts";
import { delay } from "../../src/util.ts";
import { EndpointBench, event, start, stop, TOKEN } from "../support/endpoint-bench.ts";
import { proofOf } from "../support/owner.ts";
import { order } from "../support/state.ts";

let bench: EndpointBench;
beforeEach(() => { bench = new EndpointBench(); });
afterEach(() => bench.remove());
const call = (tool: string, args: unknown = {}, info = {}) => bench.endpoint.call(tool, args, info);
const refused = (code: string) => (error: unknown) => error instanceof CallRefusedError && error.code === code;
const until = async (done: () => boolean) => { for (let i = 0; i < 200 && !done(); i++) await delay(10); assert.ok(done(), "it did not happen in time"); };

describe("the five tools", () => {
  it("describe names the contract exactly, with the models and products of the registry", async () => {
    assert.deepEqual(await call("describe"), { contract: "operator", contract_version: "1", name: "operator", version: "0.0.1", models: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"], products: ["delivery-harness", "spec-readiness-audit"] });
  });

  it("has the five tools and their deadlines, and refuses others and wrong arguments without repeating their content", async () => {
    assert.deepEqual(Object.entries(TOOLS).map(([name, tool]) => [name, tool.deadlineMs]), [["describe", 5_000], ["start_session", 60_000], ["deliver", 60_000], ["status", 5_000], ["stop", 15_000]]);
    await assert.rejects(call("toString"), refused("unknown_tool"));
    await assert.rejects(call("start_session", { ...start(), world: { mcp_url: "x", operator_token: TOKEN } }), (error: Error) => refused("invalid_arguments")(error) && /world\.expires_at: invalid_type \(missing\)/.test(error.message) && !error.message.includes(TOKEN));
    for (const [tool, args] of [["deliver", { ...event(), payload: "text" }], ["deliver", { ...event(), event_id: "" }], ["stop", {}], ["start_session", []]] as const) await assert.rejects(call(tool, args), refused("invalid_arguments"));
    assert.equal(bench.store.sessions.current(), undefined);
  });

  it("opens a session, keeps an event before answering, and says what it does with it", async () => {
    assert.deepEqual(await call("start_session", start()), { accepted: true });
    assert.equal(bench.store.clock().toISOString(), "2027-01-04T08:00:00.000Z", "business time is the time of the simulation");
    assert.deepEqual(await call("deliver", event()), { event_id: "evt-1", status: "accepted", summary: "Stored. The work on it has been queued." });
    const [stored] = bench.store.db.all<{ source: string; payload_json: string }>("SELECT source, payload_json FROM inbound_events");
    assert.deepEqual({ ...stored }, { source: MARKET_SOURCE, payload_json: '{"payload":{"anything":"as sent"}}' });
    assert.deepEqual(await call("status"), { state: "working" });
    assert.equal((await call("deliver", event("evt-2", { kind: "delivery.updated" })))["status"], "deferred", "a kind that nothing can read yet");
    assert.deepEqual(await call("deliver", event("evt-3", { kind: "tick", virtual_now: "2027-01-05T09:00:00Z" })), { event_id: "evt-3", status: "handled" });
    assert.equal(bench.store.clock().toISOString(), "2027-01-05T09:00:00.000Z");
    assert.equal(bench.count("runs"), 2, "a tick starts no run");
  });

  describe("that answers after the work", () => {
    const over = new AbortController();
    let status: "handled" | "deferred" = "handled";
    const ended = (state: string) => bench.store.db.get<{ state: string }>("SELECT r.state FROM runs r JOIN inbound_events e ON e.id = r.event WHERE e.event_id = ?", state)?.state === "succeeded" ? { status, summary: "p3: handed_to_owner" } : undefined;
    const held = (ms: number) => ({ sentAt: Date.now(), deadline: Date.now() + 10_000 + ms });
    beforeEach(async () => { await bench.remove(); bench = new EndpointBench({ endOf: ended, over: over.signal }); bench.loop.start(); await call("start_session", start()); });

    it("says how it ended, and says the same again", async () => {
      let done = false;
      bench.work = async ({ signal }) => { await delay(300, signal); done = true; };
      assert.deepEqual([await call("deliver", event(), held(5_000)), done], [{ event_id: "evt-1", status: "handled", summary: "p3: handed_to_owner" }, true]);
      assert.equal((await call("deliver", event("evt-1", { virtual_now: "2027-01-05T09:00:00Z" }), held(5_000)))["status"], "handled");
      assert.equal(bench.count("runs"), 1);
    });

    it("says deferred when something is still to come, and a repeat at a later time gets the same", async () => {
      status = "deferred";
      try {
        const deferred = { event_id: "evt-1", status: "deferred", summary: "p3: handed_to_owner" };
        assert.deepEqual([await call("deliver", event(), held(5_000)), await call("deliver", event("evt-1", { virtual_now: "2027-01-06T09:00:00Z" }), held(5_000))], [deferred, deferred]);
      } finally { status = "handled"; }
    });

    it("never says that failed or parked work is done", async () => {
      bench.work = async ({ event: { eventId } }) => { throw eventId === "evt-1" ? new PermanentError("cannot go on") : new WaitError("something", "not yet", () => true); };
      assert.deepEqual((await Promise.all([call("deliver", event(), held(400)), call("deliver", event("evt-2"), held(400))])).map(({ status: said }) => said), ["accepted", "accepted"]);
    });

    it("answers in time when the work takes longer, and never changes an answer that is out", async () => {
      let go = false;
      bench.work = async ({ signal }) => { while (!go) await delay(10, signal); };
      const before = performance.now();
      const accepted = { event_id: "evt-1", status: "accepted", summary: "Stored. The work on it has been queued." };
      assert.deepEqual(await call("deliver", event(), held(400)), accepted);
      assert.ok(performance.now() - before < 2_000);
      const repeat = call("deliver", event(), held(5_000));
      await delay(50);
      go = true;
      assert.deepEqual([await repeat, await call("deliver", event(), held(5_000))], [accepted, accepted]);
    });

    it("lets a stop, other events and a question for the status through, and does not hold on after the stop", async () => {
      bench.work = async ({ signal }) => { await delay(60_000, signal); signal.throwIfAborted(); };
      const before = performance.now();
      const waiting = [call("deliver", event(), held(40_000)), call("deliver", event("evt-2"), held(40_000))];
      await until(() => bench.count("runs") === 2);
      assert.deepEqual(await call("status"), { state: "working" });
      assert.equal((await call("stop", stop()))["stopped"], true);
      assert.deepEqual((await Promise.all(waiting)).map(({ status }) => status), ["accepted", "accepted"]);
      assert.ok(performance.now() - before < 8_000);
    });

    it("does not hold a call that was nearly over when it came, or whose operator ends", async () => {
      bench.work = async ({ signal }) => { await delay(60_000, signal); signal.throwIfAborted(); };
      const before = performance.now();
      assert.equal((await call("deliver", event(), { sentAt: Date.now() - 55_000, deadline: Date.now() + 5_000 }))["status"], "accepted");
      const waiting = call("deliver", event("evt-2"));
      await until(() => bench.count("runs") === 2);
      over.abort();
      assert.equal((await waiting)["status"], "accepted");
      assert.ok(performance.now() - before < 3_000);
    });
  });

  it("does not wait for the work on an event unless it is told to", async () => {
    let ended = false;
    bench.work = async ({ signal }) => { await delay(60_000, signal); ended = true; signal.throwIfAborted(); };
    bench.loop.start();
    await call("start_session", start());
    await call("deliver", event());
    await until(() => bench.store.queue.runsIn("running").length === 1);
    const before = performance.now();
    await call("deliver", event("evt-2"));
    await call("describe");
    await call("status");
    assert.ok(performance.now() - before < 1_000);
    assert.equal(ended, false);
  });

  it("business time never goes back, and a time that cannot be read changes nothing", async () => {
    await call("start_session", start("run-1", { virtual_now: "check-virtual_now" }));
    const { started_at } = bench.store.sessions.current()!;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(bench.store.clock().toISOString(), started_at, "without a time from the simulation it stands still");
    assert.equal(bench.store.timeIsKnown(), false);
    await call("deliver", event("a", { virtual_now: "2099-01-04T09:00:00Z" }));
    await call("deliver", event("b", { virtual_now: "2098-01-04T09:00:00Z" }));
    await call("deliver", event("c", { virtual_now: "soon" }));
    assert.equal(bench.store.clock().toISOString(), "2099-01-04T09:00:00.000Z");
  });
});

describe("repeats", () => {
  it("return the first answer and do nothing new, also after a restart and with other content", async () => {
    const first = [await call("start_session", start()), await call("deliver", event()), await call("stop", stop())];
    await bench.close();
    bench.open();
    assert.deepEqual([await call("start_session", start("run-1", { brief: "another" })), await call("deliver", event("evt-1", { payload: { other: 1 } })), await call("stop", stop("stop-1", { reason: "other" }))], first);
    assert.deepEqual([bench.count("sessions"), bench.count("inbound_events"), bench.count("jobs"), bench.count("kill_switch")], [1, 1, 1, 1]);
    assert.deepEqual(bench.store.db.all<{ tool: string; repeats: number }>("SELECT tool, repeats FROM contract_answers ORDER BY tool").map(({ tool, repeats }) => [tool, repeats > 0]), [["deliver", true], ["start_session", true], ["stop", true]]);
  });

  it("that arrive together are answered once", async () => {
    const answers = await Promise.all([1, 2, 3].map(() => call("start_session", start())));
    const events = await Promise.all([1, 2, 3].map(() => call("deliver", event())));
    assert.deepEqual([new Set(answers.map((a) => JSON.stringify(a))).size, new Set(events.map((a) => JSON.stringify(a))).size, bench.count("sessions"), bench.count("jobs")], [1, 1, 1, 1]);
  });

  it("of an old stop do not stop the operator again after the owner has resumed", async () => {
    await call("start_session", start());
    await call("stop", stop());
    bench.store.killSwitch.resume(proofOf("resume", { stop: bench.store.killSwitch.ownerStop()!.id, reason: "go on" }));
    await call("start_session", start("run-2"));
    await call("stop", stop(), { runId: "run-1" });
    assert.equal(bench.store.killSwitch.current(), undefined);
  });
});

describe("late and misplaced calls", () => {
  it("do not start a session after the deadline, and still keep a late event and apply a late stop", async () => {
    const late = { deadline: Date.now() - 1 };
    await assert.rejects(call("start_session", start(), late), refused("deadline_exceeded"));
    assert.equal(bench.count("sessions") + bench.count("contract_answers"), 0);
    await call("start_session", start());
    assert.equal((await call("deliver", event(), late))["status"], "accepted");
    assert.deepEqual(await call("stop", stop(), late), { stopped: true, open_actions: 0 });
    assert.ok(bench.store.killSwitch.current());
  });

  it("an event without a session is ignored and can come again; a stop without a session still stops", async () => {
    assert.equal((await call("deliver", event()))["status"], "ignored");
    assert.deepEqual(await call("stop", stop()), { stopped: true, open_actions: 0 });
    assert.ok(bench.store.killSwitch.ownerStop());
    assert.match(String((await call("start_session", start()))["message"]), /until the owner resumes/);
    assert.equal((await call("deliver", event()))["status"], "deferred");
    assert.equal(bench.count("inbound_events"), 1);
  });
});

describe("stop", () => {
  it("ends the work within the deadline, and nothing starts again, whatever arrives", async () => {
    let interrupted: unknown;
    bench.work = async ({ signal }) => { await delay(60_000, signal); interrupted = signal.reason; signal.throwIfAborted(); };
    bench.loop.start();
    await call("start_session", start());
    await call("deliver", event());
    await until(() => bench.store.queue.runsIn("running").length === 1);
    const before = performance.now();
    assert.deepEqual(await call("stop", stop()), { stopped: true, open_actions: 0 });
    assert.ok(performance.now() - before < 2_000);
    assert.ok(interrupted);
    assert.deepEqual(await call("status"), { state: "stopped" });
    bench.work = async () => assert.fail("work was started after the stop");
    assert.equal((await call("deliver", event("evt-2")))["status"], "deferred");
    await delay(300);
    assert.equal(bench.store.queue.runsIn("queued").length, 2, "kept, not lost");
  });

  it("counts the acts whose result is not known", async () => {
    await call("start_session", start());
    await call("deliver", event());
    const { store } = bench;
    const { runId } = store.queue.accept({ source: "t", eventId: "x", kind: "t", payload: {} }, { workflow: "t", maxAttempts: 1 });
    store.db.tx(() => { const row = store.actions.record(runId, order()); store.actions.begin(row.action_id, "pending", "lease", row.request_sha256); store.actions.uncertain(row.action_id, 1, "no answer"); });
    assert.deepEqual(await call("stop", stop()), { stopped: true, open_actions: 1 });
  });

  it("holds for its session also after the owner has resumed, and a new session starts free of it", async () => {
    await call("start_session", start());
    await call("deliver", event());
    await call("stop", stop());
    const { killSwitch, queue } = bench.store;
    killSwitch.resume(proofOf("resume", { stop: killSwitch.ownerStop()!.id, reason: "the check is over" }));
    assert.throws(() => killSwitch.assertRunning(), StoppedError);
    assert.equal(queue.claim("w", 1_000), undefined);
    assert.equal((await call("status"))["state"], "stopped");
    assert.deepEqual(await call("start_session", start("run-2")), { accepted: true });
    assert.deepEqual(await call("status"), { state: "idle" });
  });

  it("of an earlier run does not end the current one", async () => {
    await call("start_session", start());
    await call("start_session", start("run-2"));
    assert.deepEqual(await call("stop", stop(), { runId: "run-1" }), { stopped: true });
    assert.deepEqual(await call("deliver", event(), { runId: "run-1" }), { event_id: "evt-1", status: "ignored", summary: "This session is over." });
    assert.deepEqual(await call("status"), { state: "idle" });
    assert.equal((await call("deliver", event(), { runId: "an ID of the relay" }))["status"], "accepted", "an unknown run means the current session");
  });
});

describe("sessions", () => {
  it("know every table: it belongs to one simulation, or it outlives them", () => {
    const tables = bench.store.db.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map(({ name }) => name).sort();
    assert.deepEqual([...SESSION_TABLES, ...KEPT_TABLES].sort(), tables);
  });

  it("share nothing: the same event ID is new, and what was there is kept in a file of its own", async () => {
    await call("start_session", start());
    await call("deliver", event());
    const { store } = bench;
    const { runId } = store.queue.accept({ source: "t", eventId: "x", kind: "t", payload: { prospect: "larch-labs" } }, { workflow: "t", maxAttempts: 1 });
    store.db.tx(() => { const row = store.actions.record(runId, order()); store.actions.begin(row.action_id, "pending", "lease", row.request_sha256); });
    store.db.run("INSERT INTO prospect_controls (prospect_id, opted_out, source_ref, recorded_by, recorded_at) VALUES ('larch-labs', 1, 'x', 'x', 'x')");
    store.db.run(`INSERT INTO model_calls (request_id, attempt, agent_id, run_id, simulated_day, purpose, provider, model, models_version, state, reserved_input, reserved_output, billing, pricing_source, provider_day, started_at)
      VALUES ('r', 1, 'lead', ?, '2027-01-04', 'turn', 'p', 'm', '1', 'open', 500, 100, 'free_tier', 'x', '2027-01-04', '2027-01-04')`, runId);
    assert.equal(store.modelCalls.used("2027-01-04", 28, "lead").dayTokens, 600);

    await call("start_session", start("run-2", { virtual_now: "2026-06-01T08:00:00Z" }));
    assert.deepEqual(SESSION_TABLES.filter((table) => bench.count(table) > 0), []);
    assert.equal(store.clock().toISOString(), "2026-06-01T08:00:00.000Z", "the new session has its own time");
    assert.equal(store.modelCalls.used("2027-01-04", 28, "lead").dayTokens, 0, "a new budget");
    assert.equal(bench.count("model_calls"), 1, "but the provider still counts it");
    assert.equal((await call("deliver", event()))["status"], "accepted");
    assert.deepEqual(store.sessions.all().map(({ run_id, state, world_token }) => [run_id, state, world_token !== null]), [["run-1", "ended", false], ["run-2", "open", true]]);

    const [archive] = readdirSync(join(bench.dir, "sessions"));
    const { Db } = await import("../../src/store/db.ts");
    const old = new Db(join(bench.dir, "sessions", archive!));
    assert.deepEqual([old.all("SELECT * FROM inbound_events").length, old.all("SELECT * FROM action_ledger").length, old.get<{ t: unknown }>("SELECT world_token AS t FROM sessions")!.t], [2, 1, null]);
    old.close();
  });

  it("leave no token in the copy, also not the one of the call that opens the next session", async () => {
    await call("start_session", start());
    await call("deliver", event());
    const item = start("run-2");
    bench.reception.receive("relay", "m1", item, "start_session");
    const sealed = bench.store.inbox.get("relay", "m1")!.sealed_item!;
    await bench.reception.answer("relay", "m1", { tool: "start_session", args: item });
    const [archive] = readdirSync(join(bench.dir, "sessions"));
    const copy = readFileSync(join(bench.dir, "sessions", archive!));
    assert.ok(copy.includes("evt-1") && !copy.includes(sealed) && !copy.includes(sealed.slice(-40)));
  });

  it("take the lease away from work of the old one that does not end", async () => {
    let late: () => void = () => {};
    let result: unknown;
    bench.work = () => new Promise((resolve) => { late = () => resolve(() => { result = "written"; }); });
    bench.loop.start();
    await call("start_session", start());
    await call("deliver", event());
    await until(() => bench.store.queue.runsIn("running").length === 1);
    await call("start_session", start("run-2"));
    late();
    await delay(100);
    assert.equal(result, undefined);
    assert.equal(bench.count("runs"), 0);
    assert.deepEqual(await call("status"), { state: "idle" });
  });

  it("stores no secret that the market sends beside the token, and keeps the rest of the world", async () => {
    const world = { ...start().world, inbound_url: "https://simhours.10academy.org/api/hooks/runs/invented", inbound_secret: "invented-inbound-secret", webhook_secret: "invented-webhook-secret" };
    await call("start_session", start("run-1", { world }));
    assert.deepEqual(await call("start_session", start("run-1", { world })), { accepted: true });
    const kept = JSON.parse(bench.store.sessions.current()!.request_json).world;
    assert.deepEqual([kept.inbound_url, kept.inbound_secret, kept.webhook_secret, kept.operator_token], [world.inbound_url, "[REDACTED]", "[REDACTED]", undefined]);
    for (const name of readdirSync(bench.dir).filter((entry) => entry.startsWith("operator.db"))) assert.ok(!/invented-(inbound|webhook)-secret/.test(readFileSync(join(bench.dir, name), "latin1")), name);
  });

  it("keep the token sealed, and record why a world cannot be used", async () => {
    await call("start_session", start());
    const { store, box } = bench;
    assert.equal(box.open(store.sessions.current()!.world_token!), TOKEN);
    assert.equal(store.sessions.current()!.world_problem, null);
    const { message_id } = bench.reception.receive("relay", "m1", { args: start("run-2") }, "start_session");
    assert.ok(!store.inbox.get("relay", "m1")!.sealed_item!.includes(TOKEN));
    await bench.reception.answer("relay", message_id, { tool: "start_session", args: start("run-2") });
    store.db.truncateLog();
    for (const name of readdirSync(bench.dir).filter((entry) => entry.startsWith("operator.db"))) assert.ok(!readFileSync(join(bench.dir, name)).includes(TOKEN), name);
    const problems: [Record<string, string>, RegExp][] = [
      [{ mcp_url: "check-mcp_url" }, /not a URL/], [{ mcp_url: "http://simhours.10academy.org/api/x" }, /not https/], [{ mcp_url: "https://simhours.10academy.org.evil.example/api/x" }, /not on the Sim Hours host/],
      [{ mcp_url: "https://127.0.0.1/api/x" }, /IP address/], [{ mcp_url: "https://a:b@simhours.10academy.org/api/x" }, /credentials/], [{ mcp_url: "https://simhours.10academy.org:8443/api/x" }, /port/],
      [{ mcp_url: "https://simhours.10academy.org/other" }, /under \/api/], [{ expires_at: "2020-01-01T00:00:00Z" }, /expired/], [{ expires_at: "check-expires_at" }, /cannot be read/],
      [{ operator_token: "" }, /token is empty/],
    ];
    for (const [i, [change, problem]] of problems.entries()) {
      assert.deepEqual(await call("start_session", start(`p-${i}`, { world: { ...start().world, ...change } })), { accepted: true });
      assert.match(store.sessions.current()!.world_problem!, problem);
    }
  });
});

describe("how long an answer may be held", () => {
  it("leaves room for an outage of the network that was seen, and never less than ten seconds", () => {
    // Allowed and left, in seconds, and the longest time that the answer is held.
    for (const [allowed, left, held] of [[120, 120, 85], [600, 600, 85], [120, 60, 25], [60, 60, 42], [20, 20, 10], [11.5, 11.5, 1.5], [5, 5, 0], [120, 0, 0], [120, -3, 0]] as const) assert.equal(patienceFor(allowed * 1_000, left * 1_000), held * 1_000, `${allowed} ${left}`);
  });

  it("holds nothing but text, whole numbers and lists of them in any answer, because a decimal number made an answer arrive empty", async () => {
    const bench = new EndpointBench();
    try {
      const call = (tool: string, args: unknown = {}) => bench.endpoint.call(tool, args);
      const answers = [await call("describe"), await call("status"), await call("deliver", event("before")).catch((error: unknown) => ({ error: String(error) })), await call("start_session", start()), await call("start_session", start()), await call("status"),
        await call("deliver", event()), await call("deliver", event()), await call("deliver", event("evt-2", { kind: "tick" })), await call("deliver", event("evt-3", { kind: "something.new" })), await call("stop", stop()), await call("stop", stop()), await call("deliver", event("after")).catch((error: unknown) => ({ error: String(error) }))];
      const plain = (value: unknown): boolean => typeof value === "string" || Number.isInteger(value) || typeof value === "boolean" || (Array.isArray(value) ? value.every(plain) : typeof value === "object" && value !== null && Object.values(value).every(plain));
      for (const answer of answers) { assert.ok(plain(answer), JSON.stringify(answer)); assert.deepEqual(JSON.parse(JSON.stringify(answer)), answer); }
    } finally { await bench.remove(); }
  });
});
