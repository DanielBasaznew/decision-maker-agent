import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { emptyCheckpoint } from "@langchain/langgraph-checkpoint";
import { PermanentError } from "../../src/errors.ts";
import { keepTracesHere } from "../../src/executor/graph.ts";
import { exportTrace } from "../../src/executor/trace.ts";
import { LeasedSaver } from "../../src/executor/saver.ts";
import { ModelGateway } from "../../src/model/gateway.ts";
import type { Transport } from "../../src/model/types.ts";
import type { Registry } from "../../src/registry/load.ts";
import { silent } from "../support/state.ts";
import { nextDay } from "../../src/model/ledger.ts";
import { AgentBench, allowAll, call, finish, lastResults, offered, ownerGate, say, systemOf, turnOf } from "../support/agent-bench.ts";
import { FALLBACK, oneModel, PRIMARY, registryWith, type Reply } from "../support/mock-provider.ts";

let bench: AgentBench;
beforeEach(async () => { bench = new AgentBench(); await bench.provider.start(); });
afterEach(() => bench.close());

const script = (...turns: Reply[]) => { bench.provider.script = (body) => turns[Math.min(turnOf(body), turns.length) - 1]!; };
const hello = (purpose = "first", text = "Hello Ada") => call("send_message", { purpose, person: "ada", text });
const order = call("submit_pilot_order", { product: "delivery-harness" });
const saved = () => bench.store.db.get<{ n: number }>("SELECT (SELECT COUNT(*) FROM graph_checkpoints) + (SELECT COUNT(*) FROM graph_writes) AS n")!.n;
/** Claims the run's job as another worker would, after the first lease has ended. */
const takeOver = () => { bench.scenario.wall = (bench.scenario.wall ?? Date.now()) + 120_000; return bench.store.queue.claim("other", 60_000)!; };
const DAILY: Reply = { status: 429, body: '{"error":{"status":"RESOURCE_EXHAUSTED","quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}}' };

describe("a run that waits for the owner", () => {
  let decisions: Map<string, "approved" | "rejected">;
  beforeEach(() => { decisions = new Map(); bench.gate = ownerGate(["submit_pilot_order", "send_message"], decisions); });
  const decide = (runId: string, answer: "approved" | "rejected") => { const key = bench.run(runId).waiting_for!; decisions.set(key, answer); return bench.store.queue.resume(key); };

  it("is parked by a LangGraph interrupt, survives a restart, and goes on without asking the model again", async () => {
    script(say(call("read_pilot_spec"), order), say(finish(["submit_pilot_order"])));
    const runId = bench.assign("pilot");
    assert.equal(await bench.worker().runNext(), "waiting");
    assert.deepEqual([bench.service.calls, bench.provider.requests.length, bench.run(runId).waiting_for], [0, 1, `owner:${runId}:submit_pilot_order`]);
    assert.ok(saved() > 0);
    bench.scenario.reopen();
    assert.equal(await bench.worker().runNext(), undefined, "nothing is due while the owner thinks");
    decide(runId, "approved");
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.deepEqual([bench.service.effects, bench.provider.requests.length, bench.result(runId).unconfirmed], [1, 2, []]);
    assert.equal(bench.steps(runId, "tool").filter((step) => step.tool === "read_pilot_spec").length, 1, "the finished call before it is not repeated");
    assert.equal(bench.store.queue.jobs(runId).at(-1)!.attempts, 1);
  });

  it("a rejection reaches the agent as a refusal, and nothing is sent", async () => {
    script(say(order), say(finish([], "The owner said no.")));
    const runId = bench.assign("pilot");
    await bench.worker().runNext();
    decide(runId, "rejected");
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.match(lastResults(bench.provider.requests[1]!.body)[0]!, /^Refused, it did not happen: the owner rejected it/);
    assert.equal(bench.service.calls, 0);
  });

  it("being woken without a decision changes nothing: the gate is asked, not the wake-up believed", async () => {
    script(say(order), say(finish()));
    const runId = bench.assign("pilot");
    await bench.worker().runNext();
    for (let i = 0; i < 3; i++) {
      assert.equal(bench.store.queue.resume(bench.run(runId).waiting_for!), 1);
      assert.equal(await bench.worker().runNext(), "waiting");
    }
    assert.deepEqual([bench.service.calls, bench.provider.requests.length], [0, 1]);
  });

  it("a decision that comes while the run is being parked is not missed", async () => {
    script(say(order), say(finish(["submit_pilot_order"])));
    const runId = bench.assign("pilot");
    const gate = bench.gate;
    bench.gate = { decide: (proposed) => { const verdict = gate.decide(proposed); if (verdict.verdict === "wait") decisions.set(verdict.waitFor, "approved"); return verdict; } };
    assert.equal(await bench.worker().runNext(), "queued");
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.deepEqual([bench.service.effects, bench.run(runId).state], [1, "succeeded"]);
  });

  it("two calls that wait are decided one after the other; a call that needs nobody is not held back", async () => {
    bench.gate = { decide: ({ input }) => {
      const key = `owner:${String(input["purpose"])}`;
      if (input["purpose"] === "free") return { verdict: "allow" };
      return decisions.has(key) ? { verdict: "allow" } : { verdict: "wait", waitFor: key, reason: "asks", stillWaiting: () => !decisions.has(key) };
    } };
    script(say(hello("one"), hello("free"), hello("two")), say(finish(["send_message"])));
    const runId = bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "waiting");
    assert.equal(bench.service.effects, 1);
    decide(runId, "approved");
    assert.equal(await bench.worker().runNext(), "waiting");
    assert.equal(bench.service.effects, 2);
    decide(runId, "approved");
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.deepEqual([bench.service.effects, bench.service.calls, bench.provider.requests.length], [3, 3, 2]);
  });

  it("the registry is read again: a tool withdrawn during the wait does not run", async () => {
    script(say(order), say(finish()));
    const runId = bench.assign("pilot");
    await bench.worker().runNext();
    bench.scenario.registry = registryWith((data) => { const pilot = data.agents.find((agent) => agent.id === "pilot")!; pilot.tools = pilot.tools.filter(({ tool }) => tool !== "submit_pilot_order"); });
    decide(runId, "approved");
    assert.equal(await bench.worker().runNext(), "succeeded", bench.run(runId).last_error ?? "");
    assert.equal(bench.service.calls, 0);
    assert.ok(!offered(bench.provider.requests[1]!.body).includes("submit_pilot_order"));
  });
});

describe("quota and time limits", () => {
  it("a used-up daily quota parks the run until the provider's day ends; simulated time does not wake it", async () => {
    bench.scenario.wall = Date.parse("2026-12-24T09:00:00Z");
    script(say(hello()), DAILY);
    const runId = bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "waiting");
    const until = new Date(nextDay(bench.scenario.wall, "America/Los_Angeles").getTime() + 60_000);
    assert.equal(until.toISOString(), "2026-12-25T08:01:00.000Z");
    assert.deepEqual([bench.store.queue.nextDue(), bench.run(runId).waiting_for, bench.store.queue.jobs(runId)[0]!.attempts], [until, "model:gemini-3.5-flash-lite", 0]);

    script(say(hello()), say(finish(["send_message"])));
    bench.scenario.nextDay(3);
    bench.scenario.reopen();
    assert.equal(await bench.worker().runNext(), undefined);
    assert.equal(bench.provider.requests.length, 2, "no request while the quota is used up");
    bench.scenario.wall = until.getTime();
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.deepEqual([bench.service.effects, bench.service.calls, bench.result(runId).turns, bench.provider.requests.length], [1, 1, 2, 3]);
    assert.deepEqual(new Set(bench.provider.requests.map(({ body }) => body.model)), new Set(["gemini-3.5-flash-lite"]));
  });

  it("other runs do not ask the provider either; each is parked with its work", async () => {
    bench.scenario.registry = oneModel();
    bench.scenario.wall = Date.parse("2026-12-24T09:00:00Z");
    bench.provider.script = () => DAILY;
    const runs = ["lead", "research", "pilot"].map((agent) => bench.assign(agent));
    const worker = bench.worker();
    for (const _ of runs) assert.equal(await worker.runNext(), "waiting");
    assert.equal(await worker.runNext(), undefined);
    assert.equal(bench.provider.requests.length, 1);
    bench.scenario.wall = bench.store.queue.nextDue()!.getTime();
    script(say(finish()));
    for (const _ of runs) assert.equal(await worker.runNext(), "succeeded");
  });

  it("our own limit of requests per minute parks a run for seconds, not for a day", async () => {
    bench.scenario.registry = oneModel();
    bench.scenario.wall = Date.parse("2026-12-24T09:00:00Z");
    script(say(call("read_prospect")), say(finish()));
    const worker = bench.worker({ maxWaitMs: 0 });
    let state;
    let runs = 0;
    do { bench.assign("research"); runs++; state = await worker.runNext(); } while (state === "succeeded");
    assert.deepEqual([state, bench.provider.requests.length, runs], ["waiting", 12, 7]);
    assert.ok(bench.store.queue.nextDue()!.getTime() - bench.scenario.wall <= 60_001);
    bench.scenario.wall = bench.store.queue.nextDue()!.getTime();
    assert.equal(await worker.runNext(), "succeeded");
  });

  it("a provider that never answers is given up after bounded attempts, and the run continues where it was", async () => {
    let silent = true;
    bench.provider.script = (body) => (turnOf(body) === 1 ? say(hello()) : silent ? { fault: "never" } : say(finish(["send_message"])));
    const runId = bench.assign("outreach");
    assert.equal(await bench.worker({ timeoutMs: 40 }).runNext(), "queued");
    assert.equal(bench.provider.requests.length, 3);
    silent = false;
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.deepEqual([bench.service.effects, bench.service.calls, bench.result(runId).turns], [1, 1, 2]);
  });

  it("a provider that stays away ends as a failed run that can be continued", async () => {
    script(say(call("read_prospect")), { status: 503 });
    const runId = bench.assign("outreach", {}, 2);
    assert.equal(await bench.worker().runNext(), "queued");
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(await bench.worker().runNext(), "failed");
    assert.equal(bench.provider.requests.length, 5);
    script(say(call("read_prospect")), say(finish()));
    bench.store.queue.redrive(runId);
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.equal(bench.provider.requests.length, 6, "the first turn was not asked again");
  });
});

describe("a run whose first model goes away", () => {
  it("is finished by the second model, also after a restart, and nothing is sent twice", async () => {
    let firstIsBack = false;
    bench.provider.script = (body) => (body.model === PRIMARY && !firstIsBack ? { status: 503 } : turnOf(body) === 1 ? say(call("send_status_update", { purpose: "first", person: "ada", text: "Hello Ada" })) : turnOf(body) === 2 ? say(order) : say(finish(["send_status_update", "submit_pilot_order"])));
    const decisions = new Map<string, "approved" | "rejected">();
    bench.gate = ownerGate(["submit_pilot_order"], decisions);
    const runId = bench.assign("pilot");
    assert.equal(await bench.worker().runNext(), "waiting");
    const before = bench.provider.requests.length;
    firstIsBack = true;
    bench.scenario.reopen();
    const waitsFor = bench.run(runId).waiting_for!;
    decisions.set(waitsFor, "approved");
    bench.store.queue.resume(waitsFor);
    assert.equal(await bench.worker().runNext(), "succeeded");

    const answered = bench.steps(runId, "model").filter((step) => step.model);
    assert.deepEqual([...new Set(answered.map((step) => step.model))], [FALLBACK], "a conversation with tools stays with the model that began it");
    assert.equal(answered[0].instead_of.model, PRIMARY);
    assert.ok(bench.provider.requests.slice(before).every(({ body }) => body.model === FALLBACK));
    assert.deepEqual([bench.service.effects, bench.service.calls, bench.result(runId).unconfirmed], [2, 2, []], "one message, one order");
  });

  it("gives the second model no act that the first would not have", async () => {
    bench.provider.script = (body) => (body.model === PRIMARY ? { status: 503 } : turnOf(body) === 1 ? say(order) : say(finish([], "Refused.")));
    bench.gate = { decide: () => ({ verdict: "refuse", reason: "not allowed" }) };
    bench.assign("pilot");
    assert.equal(await bench.worker().runNext(), "succeeded");
    const [first, second] = [PRIMARY, FALLBACK].map((model) => bench.provider.requests.find(({ body }) => body.model === model)!.body);
    assert.deepEqual([offered(second), systemOf(second)], [offered(first), systemOf(first)], "the same tools and the same rules");
    assert.equal(bench.service.calls, 0);
  });
});

describe("an outside act and the saved state", () => {
  it("an answer that is lost is looked up, not sent again", async () => {
    bench.service.faults = ["lose_answer"];
    script(say(hello()), say(finish(["send_message"])));
    const runId = bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "queued");
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.deepEqual([bench.service.effects, bench.service.calls, bench.provider.requests.length, bench.steps(runId, "tool").at(-1).replayed], [1, 1, 2, true]);
  });

  it("without a safe way to find out, the run waits for the owner and sends nothing more", async () => {
    bench.close();
    bench = new AgentBench({});
    await bench.provider.start();
    bench.service.faults = ["lose_answer"];
    script(say(hello()), say(finish(["send_message"])));
    const runId = bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "waiting");
    assert.match(bench.run(runId).waiting_for!, /^action:/);
    assert.equal(bench.service.calls, 1);
  });

  it("the same act proposed again is not sent twice, not even with other words or in another run", async () => {
    script(say(hello()), say(hello(), hello("first", "Hi Ada, again")), say(finish(["send_message"])));
    bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "succeeded");
    const [same, reworded] = lastResults(bench.provider.requests[2]!.body);
    assert.match(same!, /^Already done earlier, not repeated/);
    assert.match(reworded!, /^It did not happen: /);
    bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.equal(bench.service.effects, 1);
  });
});

describe("a worker that lost its run", () => {
  it("sends nothing and saves nothing when it was overtaken during a model call", async () => {
    script(say(hello()));
    const runId = bench.assign("outreach");
    const original = bench.provider.script;
    let before: unknown;
    bench.provider.script = (body, i) => { takeOver(); before = bench.store.db.all("SELECT * FROM graph_checkpoints"); return original(body, i); };
    assert.equal(await bench.worker().runNext(), "lost");
    assert.equal(bench.service.calls, 0);
    assert.deepEqual(bench.store.db.all("SELECT * FROM graph_checkpoints"), before);
    assert.equal(bench.run(runId).state, "running");
    assert.deepEqual(bench.steps(runId, "tool"), []);
  });

  it("is refused by the gate's caller too: a call after the loss of the lease is not even decided", async () => {
    let decided = 0;
    bench.gate = { decide: () => { decided++; takeOver(); return { verdict: "allow" }; } };
    script(say(hello("one"), hello("two")));
    bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "lost");
    assert.deepEqual([decided, bench.service.calls], [1, 0]);
  });

  it("a save by LangGraph itself is refused after the loss of the lease", async () => {
    script(say(call("read_prospect")), say(finish()));
    bench.assign("outreach");
    const { agentRuns, db } = bench.store;
    const addStep = agentRuns.addStep.bind(agentRuns);
    let before: unknown;
    // The other worker takes over between our last record and the next write of the graph.
    agentRuns.addStep = (runId, kind, detail) => { addStep(runId, kind, detail); if (kind === "model" && !before) { takeOver(); before = [db.all("SELECT * FROM graph_checkpoints"), db.all("SELECT * FROM graph_writes")]; } };
    assert.equal(await bench.worker().runNext(), "lost");
    assert.deepEqual([db.all("SELECT * FROM graph_checkpoints"), db.all("SELECT * FROM graph_writes")], before);
  });

  it("nothing of the run is still going on when the worker returns after a shutdown", async () => {
    const shutdown = new AbortController();
    const runId = bench.assign("outreach");
    // A transport that needs a moment to stop.
    const slow: Transport = { external: false, send: async (_, signal) => { shutdown.abort(); await new Promise((resolve) => setTimeout(resolve, 30)); signal.throwIfAborted(); throw new Error("not reached"); } };
    const gateway = (registry: Registry) => new ModelGateway({ registry, store: bench.store, transport: slow, log: silent });
    assert.equal(await bench.worker({ gateway }).runNext(shutdown.signal), "queued");
    assert.equal(bench.store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM model_calls WHERE state = 'open'")!.n, 0);
    script(say(finish()));
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.equal(bench.store.queue.jobs(runId)[0]!.attempts, 1);
  });

  it("two workers at the same time never work on the same run", async () => {
    script(say(hello()), say(finish(["send_message"])));
    // Real time stands still, also for the jobs: one that is planned after it would never start.
    bench.scenario.wall = Date.parse("2026-12-24T09:00:00Z");
    const runs = Array.from({ length: 6 }, (_, i) => bench.assign("outreach", { prospect: `team-${i}` }));
    const drain = async () => { const worker = bench.worker(); const states = []; for (let state; (state = await worker.runNext());) states.push(state); return states; };
    const states = (await Promise.all([drain(), drain(), drain()])).flat();
    assert.deepEqual([states, bench.service.effects, bench.service.calls], [Array(6).fill("succeeded"), 6, 6]);
    for (const runId of runs) assert.equal(bench.steps(runId, "started").length, 1);
  });
});

describe("what the graph state holds", () => {
  const wait = () => { bench.gate = { decide: ({ tool }) => (tool.id === "submit_pilot_order" || tool.id === "send_message" ? { verdict: "wait", waitFor: "w", reason: "asks", stillWaiting: () => bench.gate !== allowAll } : { verdict: "allow" }) }; };
  const release = () => { bench.gate = allowAll; bench.store.queue.resume("w"); };

  it("no instructions, context, price or read text; a change during the wait is seen", async () => {
    wait();
    script(say(call("read_offer", { product: "delivery-harness" }), call("read_prospect")), say(hello()), say(finish(["send_message"])));
    bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "waiting");
    const state = bench.savedState();
    assert.ok(state.includes("read_offer"));
    const registry = bench.scenario.registry;
    for (const text of ["Twelve people", "flaky releases", "pricing", "How to work", registry.agent("outreach").instructions[0]!]) assert.ok(!state.includes(text), text);

    const source = bench.scenario.reply("We are thirty now.").source;
    const session = bench.scenario.session("research");
    const old = session.read("prospect", ["fact"]).find((entry) => entry.key === "team-size")!;
    session.write({ kind: "fact", key: "team-size", value: { text: "Thirty people", important: true }, source, confidence: "confirmed", replaces: old.id });
    release();
    assert.equal(await bench.worker().runNext(), "succeeded");
    const last = JSON.stringify(bench.provider.requests.at(-1)!.body);
    assert.ok(last.includes("Thirty people") && !last.includes("Twelve people\\\\\\\""));
  });

  it("a request to forget discards it: the old state cannot be saved again, and the run starts over without the text", async () => {
    wait();
    script(say(call("read_prospect")), say(hello("first", "You lose two days a week")), say(finish()));
    const runId = bench.assign("outreach");
    await bench.worker().runNext();
    assert.ok(bench.savedState().includes("You lose two days a week"));
    const request = bench.scenario.owner("Larch Labs asked us to delete everything about them.");
    bench.scenario.session("conversation").forget({}, request);
    assert.deepEqual([saved(), bench.record(runId).generation], [0, 1]);
    release();
    script(say(finish()));
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.doesNotMatch(JSON.stringify(bench.provider.requests.at(-1)!.body), /flaky|two days/);
  });

  it("a request to forget during a model call stops that worker from saving", async () => {
    const request = bench.scenario.owner("Larch Labs asked us to delete everything about them.");
    let first = true;
    bench.provider.script = (body) => { if (first) { first = false; bench.scenario.session("conversation").forget({}, request); return say(hello()); } return turnOf(body) === 1 ? say(finish()) : say(finish()); };
    const runId = bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "queued");
    assert.match(bench.run(runId).last_error!, /state of .* was discarded/);
    assert.equal(bench.service.calls, 0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(await bench.worker().runNext(), "succeeded");
  });

  it("damaged state is discarded, and a run that has sent something stops: the model could name the same act differently", async () => {
    for (const damage of ["UPDATE graph_checkpoints SET checkpoint = x'7b7d'", "UPDATE graph_writes SET value = x'6e756c6c'", "UPDATE graph_checkpoints SET sha256 = ''"]) {
      const purpose = `m${damage.length}`;
      // The act is done, and another one breaks, so the run is not finished by our records.
      let down = true;
      bench.gate = { decide: ({ input }) => { if (down && input["purpose"] === "breaks") throw new PermanentError("down"); return { verdict: "allow" }; } };
      script(say(hello(purpose), hello("breaks")));
      const runId = bench.assign("outreach");
      assert.equal(await bench.worker().runNext(), "failed");
      down = false;
      assert.ok(bench.store.db.run(damage).changes > 0);
      script(say(hello(`${purpose}-again`)), say(finish(["send_message"])));
      const { effects } = bench.service;
      for (let i = 0; i < 2; i++) {
        bench.store.queue.redrive(runId);
        assert.equal(await bench.worker().runNext(), "failed");
        assert.match(bench.run(runId).last_error!, /1 of its acts may have reached the outside/);
      }
      assert.deepEqual([bench.steps(runId, "state_discarded").length, bench.record(runId).generation, bench.service.effects], [1, 1, effects]);
    }
  });

  it("damaged state of a run that has sent nothing: it starts again", async () => {
    script(say(call("read_prospect")), { status: 400 });
    const runId = bench.assign("outreach");
    assert.equal(await bench.worker().runNext(), "failed");
    bench.store.db.run("UPDATE graph_checkpoints SET sha256 = ''");
    script(say(hello()), say(finish(["send_message"])));
    bench.store.queue.redrive(runId);
    assert.equal(await bench.worker().runNext(), "succeeded");
    assert.deepEqual([bench.steps(runId, "state_discarded").length, bench.service.effects, bench.result(runId).turns], [1, 1, 2]);
  });

  it("the trace names what was used and repeats none of it", async () => {
    script(say(call("read_prospect"), call("draft_message", { text: "SECRET DRAFT" }), hello("first", "SECRET MESSAGE")), say(finish([], "SECRET SUMMARY")));
    const runId = bench.assign("outreach");
    await bench.worker().runNext();
    const trace = JSON.stringify(bench.store.agentRuns.steps(runId));
    assert.doesNotMatch(trace, /SECRET|Twelve|flaky|Ada\b/);
    assert.deepEqual(bench.store.agentRuns.steps(runId).map(({ kind }) => kind), ["started", "context", "model", "tool", "tool", "tool", "context", "model", "review", "finished"]);
    const [context] = bench.steps(runId, "context");
    assert.match(context.sha256, /^[0-9a-f]{64}$/);
    assert.ok(systemOf(bench.provider.requests[0]!.body).length > 500);
  });
});

describe("the exported trace", () => {
  it("has the agreed fields, what the ledger counted, and nothing anybody wrote", async () => {
    script(say(hello("first", "SECRET MESSAGE"), order), say(finish(["send_message"], "SECRET SUMMARY")));
    const runId = bench.assign("outreach");
    await bench.worker().runNext();
    const lines = exportTrace(bench.store, runId, "abc123");
    assert.deepEqual(lines.map(({ step }) => step), ["started", "context", "model", "tool", "tool", "context", "model", "review", "finished"]);
    for (const line of lines) assert.deepEqual([line.run_id, line.git_sha, line["agent_id"], line["trigger"], line["agent_version"], line.sim_day], [runId, "abc123", "outreach", "task_assigned", bench.scenario.registry.agent("outreach").version, bench.scenario.session("lead", null).today]);
    const [, context, model, sent, refused] = lines as any[];
    assert.ok(context.context_summary.sections.length > 3);
    assert.deepEqual([model.model, model.tokens_in, model.tokens_out, model.tokens_total, model.cost_usd, model.attempts], ["gemini-3.5-flash-lite", 100, 20, 130, 0, 1]);
    assert.deepEqual([sent.action, sent.policy_tier, sent.result, sent.idempotency_key], ["send_message", "act_and_notify", "done", bench.store.actions.inState("succeeded").find((row) => row.run_id === runId)!.action_id]);
    assert.deepEqual([refused.action, refused.result, refused.reason], ["submit_pilot_order", "refused", "outreach has no tool with this name"]);
    assert.doesNotMatch(JSON.stringify(lines), /SECRET|Twelve/);
  });

  it("shows every failed attempt at the model, before an answer and in a run that never got one", async () => {
    bench.scenario.registry = oneModel();
    const down: Reply = { status: 503, body: '{"error":{"message":"SECRET WORDS"}}' };
    bench.provider.script = (_, index) => (index === 1 ? say(finish()) : down);
    const [first, second] = [bench.assign("outreach"), bench.assign("lead")];
    await bench.worker().runNext();
    const lines = exportTrace(bench.store, first, "abc123") as any[];
    assert.deepEqual(lines.map(({ step }) => step), ["started", "context", "model_attempt", "model", "review", "finished"]);
    assert.deepEqual([lines[2].result, lines[2].http_status, lines[2].attempt, lines[2].agent_id, lines[2].tokens_total, lines[2].cost_usd], ["failed", 503, 1, "outreach", null, 0]);
    for (let i = 0; i < 2; i++) { await bench.worker().runNext(); bench.scenario.ahead += 60_000; }
    const failed = exportTrace(bench.store, second, "abc123") as any[];
    assert.deepEqual(failed.filter(({ step }) => step.startsWith("model")).map(({ step, http_status }) => [step, http_status]), Array(4).fill(["model_attempt", 503]));
    const traced = [...lines, ...failed].filter(({ step }) => step === "model" || step === "model_attempt");
    assert.equal(traced.length, bench.provider.requests.length, "the traces hold every request");
    assert.equal(new Set(traced.map(({ trace_id }) => trace_id)).size, traced.length);
    assert.doesNotMatch(JSON.stringify([...lines, ...failed]), /SECRET/);
  });

  it("counts the weeks from the start of the owner's cycle, and names none before a cycle has started", async () => {
    script(say(finish()));
    const runId = bench.assign("outreach");
    await bench.worker().runNext();
    const weeks = () => new Set(exportTrace(bench.store, runId, "abc123").map(({ sim_week }) => sim_week));
    assert.deepEqual([...weeks()], [null]);
    const today = Date.parse(`${bench.scenario.session("lead", null).today}T00:00:00.000Z`);
    bench.store.schedule.see("cycle_start", new Date(today - 7 * 86_400_000).toISOString());
    assert.deepEqual([...weeks()], [2]);
  });
});

describe("the saver", () => {
  const config = (runId: string, id?: string) => ({ configurable: { thread_id: runId, checkpoint_ns: "", ...(id ? { checkpoint_id: id } : {}) } });
  const open = () => {
    const runId = bench.assign("outreach");
    const { lease } = bench.store.queue.claim("w", 60_000)!;
    bench.store.agentRuns.start(runId, "outreach", null);
    return { runId, lease, saver: new LeasedSaver(bench.store.db, runId, (write) => bench.store.queue.fenced(lease, write)) };
  };
  const meta = { source: "loop" as const, step: 0, parents: {} };

  it("returns the newest checkpoint with its parent and writes, for its own run only", async () => {
    const { runId, saver } = open();
    const [one, two] = [{ ...emptyCheckpoint(), id: "1" }, { ...emptyCheckpoint(), id: "2" }];
    assert.equal(await saver.getTuple(config(runId)), undefined);
    await saver.put(config(runId), one, meta);
    await saver.put(config(runId, "1"), two, meta);
    await saver.putWrites(config(runId, "2"), [["messages", { a: 1 }], ["messages", 2]], "task");
    const newest = (await saver.getTuple(config(runId)))!;
    assert.deepEqual([newest.checkpoint.id, newest.parentConfig?.configurable?.["checkpoint_id"], newest.pendingWrites], ["2", "1", [["task", "messages", { a: 1 }], ["task", "messages", 2]]]);
    assert.equal((await saver.getTuple(config(runId, "1")))!.checkpoint.id, "1");
    const listed = [];
    for await (const { checkpoint } of saver.list(config(runId), { limit: 5 })) listed.push(checkpoint.id);
    assert.deepEqual(listed, ["2", "1"]);
    await assert.rejects(saver.getTuple(config("another-run")), /belongs to/);
    await assert.rejects(saver.put(config("another-run"), one, meta), /belongs to/);
    await assert.rejects(saver.deleteThread(), /deleted by AgentRuns/);
  });

  it("refuses every write of a worker without a lease", async () => {
    const { runId, saver } = open();
    await saver.put(config(runId), { ...emptyCheckpoint(), id: "1" }, meta);
    takeOver();
    await assert.rejects(saver.put(config(runId), { ...emptyCheckpoint(), id: "2" }, meta), /no longer held/);
    await assert.rejects(saver.putWrites(config(runId, "1"), [["messages", 1]], "t"), /no longer held/);
    assert.equal(saved(), 1);
  });
});

describe("tracing to other services", () => {
  it("is switched off, whatever the environment says", () => {
    const names = ["LANGSMITH_TRACING", "LANGSMITH_TRACING_V2", "LANGCHAIN_TRACING", "LANGCHAIN_TRACING_V2", "LANGCHAIN_VERBOSE"];
    for (const name of names) process.env[name] = "true";
    keepTracesHere();
    assert.deepEqual(names.filter((name) => name in process.env), []);
  });
});
