import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { join } from "node:path";
import { Scheduler } from "../../src/schedule/scheduler.ts";
import { wakeLead } from "../../src/schedule/lead.ts";
import { Store } from "../../src/store/store.ts";
import { call, finish, say } from "../support/agent-bench.ts";
import { listing } from "../support/discovery-bench.ts";
import { first, reply } from "../support/sales-bench.ts";
import { forecast, NUMBERS, ScheduleBench } from "../support/schedule-bench.ts";

let bench: ScheduleBench;
beforeEach(async () => { bench = await new ScheduleBench().open(); });
afterEach(() => bench.shut());

const HOUR = 3_600_000;
const plan = (...teams: string[]) => bench.will("lead", [call("read_pipeline"), forecast(), ...teams.map((prospect) => call("delegate_task", { prospect }))]);

describe("the heartbeat", () => {
  it("asks no model while there is nothing to do, however often it looks", async () => {
    const before = bench.provider.requests.length;
    for (let i = 0; i < 10; i++) await bench.later(1);
    assert.equal(bench.provider.requests.length, before);
    assert.deepEqual(bench.store.schedule.heartbeats("2027-01-04").filter(({ run_id }) => run_id === null).map(({ digest }) => digest), ["nothing"]);
  });

  it("wakes the lead for work that is left, once a day for the same state, so an idle lead is not asked in a circle", async () => {
    bench.receive(listing("Alder Works"));
    await bench.work();
    assert.deepEqual(bench.planned("new_prospect").length, 1);
    assert.equal(bench.planned("heartbeat").length, 1, "the first run gave nothing away");
    for (let i = 0; i < 5; i++) await bench.later(1);
    assert.equal(bench.planned("heartbeat").length, 1);
    await bench.later(24);
    assert.equal(bench.planned("heartbeat").length, 2, "the next day it is asked once more");
    plan("alder-works");
    await bench.later(24);
    assert.equal(bench.view("alder-works").research, "done");
    const runs = bench.planned().length;
    await bench.later(24);
    assert.equal(bench.planned().length, runs, "the work is given away");
  });

  it("stops at the limit for one day, also when the plan keeps changing", async () => {
    for (let i = 0; i < 20; i++) {
      const { prospect } = bench.receive(listing(`Team ${"abcdefghijklmnopqrst"[i]}`));
      await bench.work();
      bench.lead().delegate(prospect);
      await bench.work();
    }
    assert.equal(bench.planned("heartbeat").length, 12);
    assert.equal(bench.store.schedule.heartbeats("2027-01-04").filter(({ digest }) => digest === "limit").length, 1);
  });

  it("does not plan for a lead that the owner has paused, and says so", async () => {
    bench.change((data) => { data.agents.find(({ id }) => id === "lead")!.status = "paused"; });
    bench.receive(listing("Alder Works"));
    await bench.work();
    assert.deepEqual([bench.planned("new_prospect"), bench.planned("heartbeat")], [[], []]);
    assert.match(bench.store.schedule.heartbeats().at(-1)!.why, /no lead is active/);
  });
});

describe("scheduling twice", () => {
  it("gives one task for several occasions while none of them was looked at", () => {
    const { store, scenario: { registry } } = bench;
    const runs = ["a", "b", "c"].map((occasion) => wakeLead(store, registry, "owner_decision", occasion));
    assert.deepEqual([new Set(runs).size, bench.planned().length], [1, 1]);
  });

  it("happens in one of two processes only", async () => {
    bench.receive(listing("Alder Works"));
    await bench.work();
    bench.scenario.now += 24 * HOUR;
    const other = bench.scenario.connect();
    const registry = () => bench.scenario.registry;
    const jobs = () => bench.count("jobs");
    new Scheduler({ store: bench.store, registry }).sync();
    const after = jobs();
    for (const store of [other, bench.store, other]) new Scheduler({ store, registry }).sync();
    other.close();
    assert.equal(jobs(), after);
    assert.equal(bench.count("runs", "state = 'queued' AND workflow = 'agent'"), 1);
  });

  it("never lets two agents plan at once, while the work on teams goes on", () => {
    const { store } = bench;
    for (const [eventId, prospect] of [["p1", null], ["p2", null], ["t1", "alder"], ["t2", "alder"], ["t3", "birch"]] as const) store.queue.accept({ source: "runtime", eventId, kind: "agent_task", payload: { prospect } }, { workflow: "agent", maxAttempts: 1 });
    const claimed = [1, 2, 3, 4, 5].map((n) => store.queue.claim(`w${n}`, 60_000)?.event.eventId);
    assert.deepEqual(claimed, ["p1", "t1", "t3", undefined, undefined]);
  });
});

describe("time", () => {
  it("that nobody has told us starts nothing, and the owner is told once", () => {
    const store = Store.forMarket(join(bench.scenario.dir, "market.db"));
    const scheduler = new Scheduler({ store, registry: () => bench.scenario.registry });
    scheduler.sync();
    assert.equal(store.notices.all().length, 0, "there is no session yet");
    store.sessions.open({ runId: "r", request: {}, worldUrl: "x", worldToken: null, worldProblem: null, virtualNow: null }, () => {});
    scheduler.sync();
    scheduler.sync();
    assert.deepEqual([store.notices.all().map(({ kind }) => kind), store.db.all("SELECT * FROM jobs"), store.schedule.seen("cycle_start")], [["no_time"], [], undefined]);
    store.sessions.advance(new Date("2027-01-04T08:00:00Z"));
    scheduler.sync();
    assert.equal(store.schedule.seen("cycle_start"), "2027-01-04T00:00:00.000Z");
    assert.equal(store.db.get<{ due_at: string }>("SELECT due_at FROM jobs WHERE due_at IS NOT NULL")!.due_at, "2027-01-11T00:00:00.000Z");
    store.close();
  });

  it("is only read, never moved", async () => {
    const now = bench.scenario.now;
    await bench.wait(24 * 60);
    assert.equal(bench.store.clock().getTime(), now, "a day of real time is no simulated day");
    assert.equal(bench.count("owner_reports"), 0);
  });
});

describe("a changed record", () => {
  it("is told to the owner, and planned with at once if the plan rests on it", async () => {
    bench.change((data) => { data.products[0]!.version = "1.2.0"; data.products[0]!.pricing.pilot.amount = 1_600; });
    await bench.work();
    await bench.work();
    assert.equal(bench.told("owner_change").length, 1);
    assert.match(bench.told("owner_change")[0]!, /product:delivery-harness 1\.0\.0 -> 1\.2\.0/);
    assert.equal(bench.planned("owner_change").length, 1);
    bench.change((data) => { data.products[0]!.version = "1.2.0"; data.agents[0]!.version = "9.0.0"; });
    await bench.work();
    assert.deepEqual([bench.told("owner_change").length, bench.planned("owner_change").length], [2, 1], "another way to work needs no new plan");
  });
});

describe("requests and offers whose time ends", () => {
  it("remind the owner a day before, are closed after it, and send nothing", async () => {
    bench.change((data) => { data.messages.approved = null; });
    const team = await bench.fitting("Alder Works");
    plan(team);
    bench.will("outreach", [first()]);
    await bench.later(24);
    assert.equal(bench.operator().desk.requests().length, 1);
    assert.equal(bench.told("waits_for_you").length, 0);
    await bench.later(50);
    assert.match(bench.told("waits_for_you").join(), /message to alder-works\) waits for your decision until/);
    await bench.later(24);
    assert.match(bench.told("request_expired").join(), /ended without an answer from you\. It was not carried out/);
    assert.deepEqual([bench.sent(team), bench.operator().desk.requests()], [[], []]);
  });

  it("an offer that nobody accepted is reported once and not repeated to the customer", async () => {
    const team = await bench.fitting("Alder Works");
    bench.will("conversation", [reply("{{PRICE-delivery-harness-pilot}}")]);
    await bench.writes(team, "What does it cost?");
    await bench.approve();
    assert.equal(bench.sent(team).length, 1);
    await bench.later(24 * 7 + 1);
    await bench.later(24);
    assert.deepEqual(bench.told("offer_expired").length, 1);
    assert.match(bench.told("offer_expired")[0]!, /offer of delivery-harness to alder-works ended on/);
  });
});

describe("a task that ended without its message", () => {
  const again = (prospect: string) => bench.command("start_again", { prospect, reason: "Try it again." });
  const why = () => bench.told("look_at").join("\n");

  it("is told to the owner when their answer came too late, and is done once they start it again", async () => {
    const team = await bench.fitting("Alder Works");
    bench.will("conversation", [reply("{{PRICE-delivery-harness-pilot}}")]);
    await bench.writes(team, "What does it cost?");
    assert.match(again(team).note, /no task for alder-works has ended/, "it still waits for the owner");
    await bench.later(73);
    assert.match(why(), /alder-works: their message of 2027-01-04 has no answer, and nobody works on it/);
    assert.equal(bench.lead().plan().owner_has_to_look.filter(({ prospect }) => prospect === team).length, 1);
    const told = bench.told("look_at").length;
    await bench.later(24);
    assert.deepEqual([bench.told("look_at").length, bench.sent(team)], [told, []], "it is said once, and nothing is sent by itself");

    bench.will("conversation", [reply("{{PRICE-delivery-harness-pilot}}")]);
    assert.equal(again(team).result, "done");
    assert.equal(again(team).result, "refused", "one task is enough");
    await bench.work();
    assert.equal(bench.sent(team).length, 0, "a price still needs the owner");
    await bench.approve();
    assert.equal(bench.sent(team).length, 1);
    assert.deepEqual(bench.lead().plan().owner_has_to_look, []);
  });

  it("is told to the owner when no first message was allowed, and the limits hold for the second try too", async () => {
    const team = await bench.fitting("Alder Works");
    plan(team);
    bench.will("outreach", [call("send_message", { template: "first-contact", observation: "engineers", claim: "EV-INVENTED", question: null })]);
    await bench.later(24);
    assert.match(why(), /alder-works: the task to write to them ended without a message/);
    bench.will("outreach", [first()]);
    assert.equal(again(team).result, "done");
    await bench.work();
    assert.equal(bench.sent(team).length, 1);
    assert.match(again(team).note, /no task for alder-works has ended/);
    assert.match(again("nobody-here").note, /no task for nobody-here has ended/);
  });

  it("is not started for a team that wants no messages any more", async () => {
    const team = await bench.fitting("Alder Works");
    bench.will("conversation", [call("set_opt_out", { person: null })]);
    await bench.writes(team, "Please do not write to us again.");
    assert.equal(why(), "");
    assert.equal(again(team).result, "refused");
  });
});

describe("failures", () => {
  it("of the outside are tried again later by themselves, at most twice, and then left to the owner", async () => {
    // Forgetting the breaker each time stands for failures that never come five in a row. A real outage pauses the model instead; see below.
    bench.provider.script = () => { bench.store.db.exec("DELETE FROM model_breakers"); return { status: 500, body: "{}" }; };
    // Requests without an answer count against the token limit in full, and that would park the run first.
    bench.change((data) => { data.agents.find(({ id }) => id === "lead")!.budget.tokens_per_day = 1_000_000; data.owner.limits.model.tokens_per_day = 1_000_000; });
    const run = wakeLead(bench.store, bench.scenario.registry, "owner_decision", "x")!;
    // Attempts follow each other after short pauses in real time.
    const settle = async () => { for (let i = 0; i < 12; i++) await bench.wait(5); };
    await settle();
    const failures = () => bench.store.queue.jobs(run).filter(({ state }) => state === "failed").length;
    assert.deepEqual([failures(), bench.store.queue.run(run)!.state], [1, "failed"]);
    await bench.wait(48 * 60);
    assert.equal(failures(), 1, "real time alone does not start it again");
    await bench.later(1);
    await settle();
    assert.equal(failures(), 2);
    assert.equal(bench.told("run_failed").length, 0);
    await bench.later(5);
    await settle();
    assert.equal(failures(), 2);
    await bench.later(1);
    await settle();
    await bench.later(24);
    assert.equal(failures(), 3);
    assert.match(bench.told("run_failed").join(), new RegExp(`Run ${run} failed 3 times`));
  });

  for (const second of [false, true]) it(`of the model cost a few requests and no attempt: one pause for all, one notice, and the work goes on by itself${second ? ", also when the second model is down too" : ""}`, async () => {
    bench.change((data) => { if (!second) data.models.models[0]!.fallbacks = []; data.agents.find(({ id }) => id === "lead")!.budget.tokens_per_day = 1_000_000; data.owner.limits.model.tokens_per_day = 1_000_000; });
    const [requests, script] = [bench.provider.requests.length, bench.provider.script];
    bench.provider.script = () => ({ status: 503, body: "{}" });
    const run = wakeLead(bench.store, bench.scenario.registry, "owner_decision", "x")!;
    // Five hours of real time, looked at every five minutes.
    for (let i = 0; i < 60; i++) await bench.wait(5);
    const used = bench.provider.requests.length - requests;
    assert.ok(used >= 10 && used <= (second ? 40 : 20), `${used} requests`);
    assert.deepEqual([bench.store.queue.run(run)!.state, bench.told("model_paused").length, bench.told("run_failed").length], ["waiting", second ? 2 : 1, 0]);
    bench.provider.script = script;
    await bench.wait(31);
    assert.deepEqual([bench.store.queue.run(run)!.state, bench.told("model_back").length], ["succeeded", 1]);
  });

  it("with an act whose result is unclear are not tried again by themselves", async () => {
    const team = await bench.fitting("Alder Works");
    plan(team);
    bench.will("outreach", [first()]);
    bench.service.faults = ["lose_answer"];
    // It repeats an effect for a repeated key, and cannot be asked for now.
    Object.assign(bench.service, { idempotency: undefined, lookupDown: true });
    await bench.later(24);
    for (let i = 0; i < 12; i++) await bench.wait(5);
    const [run] = bench.store.queue.runsIn("failed");
    assert.equal(bench.store.actions.inState("uncertain").length + bench.store.actions.inState("needs_owner").length, 1);
    bench.service.lookupDown = false;
    await bench.later(24);
    assert.deepEqual([bench.store.queue.jobs(run!.run_id).length, bench.service.effects], [1, 1]);
    assert.match(bench.told("run_failed").join(), /the result of one of its acts is unclear, and does not go on by itself/);
  });

  it("that cannot get better by themselves go to the owner at once", async () => {
    const { runId } = bench.store.queue.accept({ source: "runtime", eventId: "broken", kind: "agent_task", payload: { nonsense: true } }, { workflow: "agent", maxAttempts: 5 });
    await bench.work();
    await bench.wait(48 * 60);
    assert.equal(bench.store.queue.jobs(runId).length, 1);
    assert.equal(bench.told("run_failed").length, 1);
  });

  it("of the scheduler itself do not hold up queued work", async () => {
    bench.store.db.exec("DROP TABLE heartbeats");
    const { runId } = bench.store.queue.accept({ source: "runtime", eventId: "x", kind: "owner_correction", payload: {} }, { workflow: "owner_answer", maxAttempts: 1 });
    await bench.work();
    assert.equal(bench.store.queue.run(runId)!.state, "succeeded");
  });
});

describe("the limits of the models", () => {
  it("of the provider park the work in real time, and nothing new is planned meanwhile", async () => {
    // Noon at the provider, so that its day does not end during the test.
    bench.scenario.ahead = Date.parse(`${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T19:00:00Z`) - Date.now();
    bench.receive(listing("Alder Works"));
    const { requests_per_day } = bench.scenario.registry.models.limits;
    bench.change((data) => { data.models.models[0]!.fallbacks = []; data.models.limits.requests_per_day = bench.count("model_calls"); });
    await bench.work();
    const requests = bench.provider.requests.length;
    for (let i = 0; i < 4; i++) { bench.receive(listing(`Team ${"abcd"[i]}`)); await bench.later(24); }
    assert.equal(bench.provider.requests.length, requests);
    assert.equal(bench.planned("heartbeat").length + bench.planned("new_prospect").length, 1);
    assert.match(bench.told("quota_used").join(), /goes on by itself at .*, in real time/);
    bench.change((data) => { data.models.limits.requests_per_day = requests_per_day; });
    await bench.wait(25 * 60);
    assert.ok(bench.provider.requests.length > requests);
    assert.equal(bench.store.queue.runsIn("waiting").length, 0);
  });

  it("of the owner park the work until the next simulated day, not for a time that is real", async () => {
    bench.change((data) => { data.agents.find(({ id }) => id === "lead")!.budget.tokens_per_day = 9_000; });
    wakeLead(bench.store, bench.scenario.registry, "owner_decision", "before");
    await bench.work();
    bench.store.db.run("UPDATE model_calls SET total_tokens = 5000 WHERE agent_id = 'lead'");
    const run = wakeLead(bench.store, bench.scenario.registry, "owner_decision", "x")!;
    await bench.work();
    assert.equal(bench.store.queue.run(run)!.waiting_for, "budget:2027-01-04");
    await bench.wait(48 * 60);
    assert.equal(bench.store.queue.run(run)!.state, "waiting");
    assert.equal(bench.told("budget_used").length, 1);
    await bench.later(24);
    assert.equal(bench.store.queue.run(run)!.state, "succeeded");
  });
});

describe("the kill switch", () => {
  it("stops the scheduler too, also after a restart, and what fell due meanwhile happens once afterwards", async () => {
    bench.receive(listing("Alder Works"));
    assert.equal(bench.command("stop", { reason: "test" }).result, "done");
    const dump = () => JSON.stringify([bench.dump(), bench.store.db.all("SELECT * FROM jobs"), bench.store.schedule.heartbeats(), bench.store.notices.all(), bench.store.db.all("SELECT * FROM approvals")]);
    const before = dump();
    await bench.later(24 * 8);
    bench.scenario.reopen();
    await bench.later(24);
    assert.equal(dump(), before);
    assert.equal(bench.command("resume", { stop: bench.store.killSwitch.current()!.id, reason: "test" }).result, "done");
    await bench.work();
    await bench.work();
    assert.deepEqual([bench.count("owner_reports"), bench.planned("report_due").length, bench.planned("new_prospect").length], [1, 1, 0], "one planning run sees the week and the new team");
  });
});

describe("the end of a week", () => {
  it("asks for no forecast before a single team is known, and for one as soon as there is something to count", async () => {
    assert.equal(bench.lead().plan().forecast!.needed, false);
    await bench.fitting("Alder Works");
    assert.equal(bench.lead().plan().forecast!.needed, true);
  });

  it("compares the forecast with what came, reports, notes a goal at risk and asks the lead for the next forecast", async () => {
    const team = await bench.fitting("Alder Works");
    assert.throws(() => bench.lead().delegate(team), /record the forecast for this week first/);
    plan(team);
    bench.will("outreach", [first()]);
    await bench.later(24);
    assert.equal(bench.sent(team).length, 1, "with a forecast the outreach starts");
    const again = bench.lead().recordForecast({ ...NUMBERS, first_messages: 99 }, "later I know better", "run_x");
    assert.match(again, /on record already and stays/);

    await bench.later(24 * 7);
    const report = bench.report(1);
    assert.deepEqual(report.forecasts.map(({ measure, expected, came, off_by }) => [measure, expected, came, off_by]), [["first_messages", 2, 1, -1], ["answering_teams", 1, 0, -1], ["qualified_calls", 0, 0, 0], ["signed_pilots", 0, 0, 0]]);
    assert.equal(report.goal[0]!.at_risk, null, "the owner's thresholds start with week 2");
    assert.deepEqual(bench.planned("report_due"), ["report_due:week-1"]);
    const { forecast: next } = bench.lead().plan();
    assert.deepEqual([next!.week, next!.needed, next!.earlier[0]!.came.first_messages], [2, true, 1]);

    await bench.later(24 * 7);
    assert.match(bench.report(2).goal[0]!.at_risk!, /0 of 6 qualified calls at the end of week 2, and fewer than 2/);
    assert.equal(bench.told("goal_at_risk").length, 1);
    assert.deepEqual(bench.scenario.session("lead", null).read("operational", ["risk"]).map(({ key, value }) => [key, value.status]), [["goal-qualified_calls", "open"]]);
  });

  it("counts every request to a model in exactly one agent and one day", async () => {
    await bench.fitting("Alder Works");
    await bench.later(24 * 7);
    const { total, by_agent, by_day } = bench.report(1).model;
    for (const part of [by_agent, by_day]) {
      assert.equal(Object.values(part).reduce((sum, { tokens }) => sum + tokens, 0), total.tokens);
      assert.equal(Object.values(part).reduce((sum, { requests }) => sum + requests, 0), total.requests);
    }
    assert.ok(total.requests > 0);
  });

  it("is not skipped when time jumps, and ends with the cycle", async () => {
    await bench.later(24 * 400);
    assert.deepEqual([1, 2, 3, 4].map((week) => bench.report(week).week), [1, 2, 3, 4]);
    assert.equal(bench.count("owner_reports"), 4);
    assert.equal(bench.count("jobs", "state = 'pending'"), 0);
    assert.equal(bench.lead().plan().forecast, null);
    assert.throws(() => bench.lead().recordForecast(NUMBERS, "x", "run_x"), /cycle is not running/);
  });
});

describe("an idle operator", () => {
  it("looks at its records only when something has changed", async () => {
    const store = Store.forMarket(join(bench.scenario.dir, "market.db"));
    store.sessions.open({ runId: "r", request: {}, worldUrl: "x", worldToken: null, worldProblem: null, virtualNow: new Date("2027-01-04T08:00:00Z") }, () => {});
    let plans = 0;
    const real = store.approvals.inState.bind(store.approvals);
    store.approvals.inState = (...states) => { plans++; return real(...states); };
    const operator = bench.operator({ store, registry: () => bench.scenario.registry });
    bench.provider.script = () => say(finish());
    while (await operator.runNext()) { /* the start of the cycle */ }
    const [looked, written] = [plans, store.db.version()];
    for (let i = 0; i < 50; i++) assert.equal(await operator.runNext(), undefined);
    assert.deepEqual([plans, store.db.version()], [looked, written]);
    store.sessions.advance(new Date("2027-01-04T09:00:00Z"));
    await operator.runNext();
    assert.ok(plans > looked);
    store.close();
  });
});
