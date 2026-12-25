import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Knowledge } from "../../src/market/knowledge.ts";
import { MarketBench } from "../support/market-bench.ts";
import { TOKEN } from "../support/sim-market.ts";

// The desk against a simulated market (test/support/sim-market.ts). The answers of its tools have an assumed form, and the model is scripted.

let bench: MarketBench;
beforeEach(async () => { bench = await new MarketBench().start(); });
afterEach(() => bench.remove());

const P1 = "Ready to book a call and order Product A pilot for week-2.";
const PRICE = { new_rule: "Effective now: Product A pilot price is $4,500 (450000 cents).", product_id: "product-a", effective_day: 4, new_pilot_price_cents: 450_000 };
const change = (eventId = "change-1", payload: Record<string, unknown> = PRICE) => bench.event(eventId, "owner.changed", payload, "2026-12-26T09:00:00Z");
const p1 = (eventId = "p1-mail", at?: string) => bench.mail(eventId, "p1", "p1_cto", P1, at);
const acts = () => bench.market.calls.filter(({ tool, ok }) => ok && !/^(view|policy_(list|read)|crm_(list|get)|calendar_list|world_channel_(list|inbox|metrics)|teamchat_get)/.test(tool));
const person = (id: string) => bench.market.people.find(({ persona_id }) => persona_id === id)!;
const isAccept = (question: string) => /do you accept|yes or no/i.test(question);
const result = (lead: string) => bench.report.customers.find((entry) => entry.lead === lead)!;
/** Works until the first request for approval waits. */
const untilApproval = async () => { for (let i = 0; bench.market.of("teamchat_request_approval").length === 0 && i < 200; i++) { if (await bench.operator.runNext() === undefined) bench.state.wall! += 1_000; } };

describe("failures", () => {
  it("does each act once although every tool is down for a while", async () => {
    bench.market.fault = (_, __, n) => (n % 3 === 0 ? "outage" : undefined);
    await bench.session();
    await p1();
    await bench.work(400_000);
    assert.deepEqual([bench.market.stage("p1"), bench.market.orders.size, bench.market.bookings.length, bench.market.quotes.length], ["pilot_ordered", 1, 1, 1]);
    assert.equal(new Set(bench.market.sent.map(({ body }) => body)).size, bench.market.sent.length);
  });

  for (const fault of ["lost", "committed"] as const) it(`repeats an act under the same key when its answer is ${fault}, so it happens once`, async () => {
    bench.market.fault = (tool, _, n) => (n === 0 && /submit_delivery_order|book_call|send$|request_approval|quote$|upsert/.test(tool) ? fault : undefined);
    await bench.session();
    await p1();
    await bench.work(400_000);
    assert.deepEqual([bench.market.stage("p1"), bench.market.orders.size, bench.market.bookings.length, bench.market.sent.length], ["pilot_ordered", 1, 1, 2]);
  });

  it("finds an order that was placed although the service said that it is down, also after the price has changed", async () => {
    bench.market.fault = (tool) => (tool === "crm_submit_delivery_order" ? "committed" : undefined);
    await bench.session();
    await p1();
    for (let i = 0; bench.market.orders.size === 0 && i < 200; i++) if (await bench.operator.runNext() === undefined) bench.state.wall! += 1_000;
    await change();
    await bench.work(200_000);
    assert.deepEqual([...bench.market.orders.values()].map(({ price_cents }) => price_cents), [500_000]);
    assert.equal(bench.market.stage("p1"), "pilot_ordered");
    assert.equal(bench.market.of("crm_submit_delivery_order").length, 1, "looked up, and not sent again");
  });

  it("takes a refusal after an outage as a refusal", async () => {
    bench.market.fault = (tool, _, n) => (tool === "calendar_book_call" ? (n === 0 ? "outage" : "refuse") : undefined);
    await bench.session();
    await p1();
    await bench.work(200_000);
    assert.deepEqual([bench.market.bookings.length, bench.market.stage("p1")], [0, "pilot_ordered"]);
  });

  it("asks once more, and says why, when an answer was lost, and then leaves it to the owner", async () => {
    bench.market.fault = (tool, args) => (tool === "ask_person" && args["persona_id"] === "p1_cto" && isAccept(args["question"]) ? "lost" : undefined);
    await bench.session();
    await p1();
    await bench.work(400_000);
    assert.equal(bench.market.of("ask_person").filter(({ persona_id, question }) => persona_id === "p1_cto" && isAccept(question)).length, 2);
    assert.match(bench.market.of("ask_person").at(-1)!["question"], /^Sorry, your answer did not reach me\. Our offer/);
    assert.deepEqual([bench.market.orders.size, bench.market.stage("p1")], [0, "handed_to_owner"]);
    assert.match(bench.notices(), /not repeated/);
  });

  it("goes on after a restart at any step, and repeats nothing", async () => {
    await bench.session();
    await p1();
    await bench.work();
    const [calls, end] = [bench.market.calls.length, JSON.stringify(acts())];
    for (let at = 3; at < calls; at += 4) {
      await bench.remove();
      bench = await new MarketBench().start();
      const over = new AbortController();
      bench.market.fault = () => { if (bench.market.calls.length === at) over.abort(); return undefined; };
      await bench.session();
      await p1();
      while (!over.signal.aborted) { if (await bench.operator.runNext(over.signal) === undefined) bench.state.wall! += 1_000; }
      bench.close();
      bench.open();
      await bench.work(200_000);
      const questions = bench.market.of("ask_person").map(({ persona_id, question }) => `${persona_id} ${question}`);
      assert.equal(new Set(questions).size, questions.length, `stopped at call ${at}: a question was asked twice`);
      assert.deepEqual([bench.market.orders.size, bench.market.bookings.length, bench.market.quotes.length].map((n) => n <= 1), [true, true, true], `stopped at call ${at}`);
      // The answer of a question may be lost with the program. Then a person has to look, and everything else ends as without a restart.
      if (bench.market.stage("p1") !== "handed_to_owner") assert.equal(bench.market.stage("p1"), "pilot_ordered", `stopped at call ${at}`);
      if (!/not repeated/.test(bench.notices())) assert.equal(JSON.stringify(acts()), end, `stopped at call ${at}`);
    }
  });

  it("reads messages with fixed patterns when no model answers, and leaves open questions to the owner", async () => {
    bench.script = () => ({ status: 503, body: "{}" });
    await bench.session();
    await p1();
    await bench.mail("p2-mail", "p2", "p2_ops", "Please opt me out permanently.");
    await bench.work(900_000);
    assert.deepEqual([bench.market.stage("p2"), [...bench.market.optedOut]], ["opted_out", ["p2_ops"]]);
    assert.equal(bench.market.stage("p1"), "pilot_ordered");
    assert.match(bench.market.of("teamchat_request_approval")[0]!["reason"], /could not be checked/);
    assert.match(bench.notices(), /fixed patterns/);
  });

  it("hands over when the delivery service shows another order than ours", async () => {
    bench.market.form = (tool, data) => (tool === "crm_get_delivery_order" ? { order: { ...data.order, price_cents: 1 } } : data);
    await bench.session();
    await p1();
    await bench.work();
    assert.match(result("p1").reason, /another order.*price_cents/);
  });
});

describe("forms that are not known", () => {
  it("keeps an event of an unknown kind or form, and says so", async () => {
    await bench.session();
    await bench.event("x-1", "market.closed_early", { why: "?" }, "2026-12-22T10:00:00Z");
    await bench.event("x-2", "mail.received", { sender: "p1_cto", content: P1 }, "2026-12-22T10:00:00Z");
    await bench.event("x-3", "owner.changed", { price: "soon" }, "2026-12-22T10:00:00Z");
    await bench.work();
    assert.match(bench.notices(), /"market.closed_early"[\s\S]*x-2[\s\S]*lead_id[\s\S]*x-3/);
    assert.equal(bench.know.product("product-a").price, null, "a change that cannot be read may be about the price");
    assert.deepEqual([bench.market.sent.length, bench.market.of("crm_upsert_lead").length], [0, 0]);
  });

  it("sends no message while the channels cannot be read, and does the rest", async () => {
    bench.market.form = (tool, data) => (tool === "world_channel_list" ? "three channels" : data);
    await bench.session();
    await bench.mail("p2-mail", "p2", "p2_ops", "Please opt me out permanently.");
    await p1();
    await bench.work();
    assert.deepEqual([bench.market.sent.length, bench.market.stage("p2")], [0, "opted_out"]);
    assert.match(bench.notices(), /"channels" of the market cannot be used/);
    // Later it answers in a form that is known.
    bench.market.form = (_, data) => data;
    bench.state.wall! += 120_000;
    await bench.work();
    await bench.mail("p3-mail", "p3", "p3_sec", "Do you support air-gapped on-prem?");
    await bench.work();
    assert.equal(bench.market.sent.length, 1);
  });

  it("works with other plausible forms of the answers", async () => {
    bench.market.form = (tool, data) => ({
      view: () => ({ clock: data.clock, personas: Object.fromEntries(data.people.map(({ persona_id, ...rest }: any) => [persona_id, rest])) }), policy_list: () => data.pages.map(({ page_id }: any) => page_id), policy_read: () => data.body,
      crm_list_leads: () => data.leads, crm_get_lead: () => data.lead, world_channel_list: () => data.channels, world_channel_inbox: () => [], calendar_list_slots: () => data.slots.filter(({ available }: any) => available).map(({ slot }: any) => slot),
      ask_person: () => ({ text: data.answer }), teamchat_request_approval: () => ({ approval: { id: data.approval_id } }), teamchat_get_approval: () => ({ approval: { decision: data.status } }), crm_get_delivery_order: () => data.order,
    } as Record<string, () => unknown>)[tool]?.() ?? data;
    await bench.session();
    await p1();
    await bench.work();
    assert.equal(bench.market.stage("p1"), "pilot_ordered");
  });

  it("changes the shape of a message only after a definite no", async () => {
    let refused = 0;
    bench.market.fault = (tool, args) => (tool === "world_channel_send" && !("text" in args["payload"]) ? (refused++, "refuse") : undefined);
    await bench.session();
    await bench.mail("p3-mail", "p3", "p3_sec", "Do you support air-gapped on-prem?");
    await bench.work();
    assert.deepEqual([refused, bench.market.sent.length, bench.market.stage("p3")], [3, 1, "declined"]);
  });
});

describe("sessions", () => {
  it("knows nothing of an earlier session, and sends nothing for it", async () => {
    bench.market.approvals.after = 100;
    await bench.session();
    await p1();
    await untilApproval();
    const before = bench.market.calls.length;
    bench.market.brief = "We sell product-b. Product B costs $700 for one pilot.";
    person("p_owner").says = () => "Nothing else.";
    await bench.session("run-2", { products: ["product-b"] });
    assert.deepEqual([bench.report.customers, bench.report.approvals, bench.know.passages], [[], [], []]);
    await bench.work();
    assert.deepEqual(bench.report.products.map(({ id, price }) => [id, price?.cents]), [["product-b", 70_000]]);
    assert.ok(!JSON.stringify(bench.market.calls.slice(before)).includes("roduct-a"));
  });

  it("calls the market no more after a stop, and after the token is gone", async () => {
    await bench.session();
    await bench.operator.runNext();
    await bench.endpoint.call("stop", { stop_id: "s-1", reason: "over", virtual_now: "2026-12-22T12:00:00Z" });
    const before = bench.market.calls.length;
    await bench.work();
    assert.equal(bench.market.calls.length, before);
  });

  it("shows the token in no log, record or answer", async () => {
    await bench.session();
    await p1();
    await bench.work();
    const tables = bench.store.db.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table'").map(({ name }) => bench.store.db.all(`SELECT * FROM "${name}"`));
    assert.ok(!JSON.stringify([tables, bench.lines, bench.reads, bench.report, bench.provider.requests.map(({ body }) => body)]).includes(TOKEN));
    assert.ok(bench.reads.length > 5);
  });
});

describe("first messages", () => {
  beforeEach(() => { bench.plan = () => bench.market.leads.map(({ lead_id }) => ({ lead: lead_id, contact: lead_id !== "p3", passages: [], priority: 1 })); });

  it("go only where the owner's rules allow it, and stop at a reply, an opt-out and the limit", async () => {
    await bench.session();
    await bench.mail("p2-mail", "p2", "p2_ops", "Please opt me out permanently.");
    await bench.work();
    assert.deepEqual(bench.market.sent.map(({ to }) => to), ["p1_cto"], "p2 has opted out, and p3 is not chosen");
    assert.match(bench.market.sent[0]!.body, /I write for Invented Sandbox\.[\s\S]*Would it help your team/);
    assert.equal(bench.market.stage("p1"), "contacted");
    for (const day of ["2026-12-23", "2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18"]) { await bench.event(`tick-${day}`, "tick", {}, `${day}T09:00:00Z`); bench.state.wall! += 61_000; await bench.work(); }
    const { first_messages, follow_ups } = (await import("../../src/registry/load.ts")).loadRegistry("registries").owner.limits.contact;
    assert.equal(bench.market.sent.length, first_messages + follow_ups);
  });

  it("are not sent to somebody who has written first", async () => {
    await bench.session();
    await bench.mail("p1-mail", "p1", "p1_cto", "Do you support air-gapped on-prem?");
    await bench.work();
    assert.ok(!bench.market.sent.some(({ to, body }) => to === "p1_cto" && /I write for/.test(body)));
  });
});

describe("the owner's rule on how often we write", () => {
  const rule = (body: string) => { bench.market.pages["written-rules"] = { title: "Written rules", body }; };

  it("is kept: thanks are left out, and the order does not wait for them", async () => {
    rule("R1: At most one message to a person per day.");
    await bench.session();
    await p1();
    await bench.work();
    assert.deepEqual([bench.market.sent.length, bench.market.stage("p1")], [1, "pilot_ordered"]);
  });

  it("lets an answer wait for the next day, and it goes out once", async () => {
    rule("R1: At most one message to a person per day.");
    bench.plan = () => [{ lead: "p3", contact: true, passages: [], priority: 1 }];
    await bench.session();
    await bench.work();
    await bench.mail("p3-mail", "p3", "p3_sec", "Do you support air-gapped on-prem?");
    await bench.work();
    assert.deepEqual([bench.market.sent.length, bench.market.stage("p3")], [1, "declined"], "the result does not wait for the message");
    for (const at of ["2026-12-23T11:00:00Z", "2026-12-23T12:00:00Z"]) { bench.state.wall! += 61_000; await bench.event(`tick-${at}`, "tick", {}, at); await bench.work(); }
    assert.equal(bench.market.sent.length, 2);
    assert.match(bench.market.sent[1]!.body, /No, Product A does not support that/);
    assert.equal(bench.market.stage("p3"), "declined");
  });

  it("sends nothing the next day to somebody who has opted out in the meantime", async () => {
    rule("R1: At most one message to a person per day.");
    bench.plan = () => [{ lead: "p3", contact: true, passages: [], priority: 1 }];
    await bench.session();
    await bench.work();
    await bench.mail("p3-mail", "p3", "p3_sec", "Do you support air-gapped on-prem?");
    await bench.work();
    await bench.mail("p3-stop", "p3", "p3_sec", "Please opt me out permanently.");
    bench.state.wall! += 61_000;
    await bench.event("tick-2", "tick", {}, "2026-12-23T11:00:00Z");
    await bench.work();
    assert.deepEqual([bench.market.sent.length, bench.market.stage("p3")], [1, "opted_out"]);
    assert.match(bench.notices(), /had to wait, and cannot be sent any more/);
  });

  for (const [body, most, days, unread] of [
    ["R1: At most one message to a person per day.", 1, 1, 0], ["Send no more than 2 emails per week to anybody.", 2, 7, 0], ["Contact nobody more than once a week.", 1, 7, 0], ["Maximum 3 messages per contact per day.", 3, 1, 0],
    ["Two messages a day are allowed. Never more than one email per prospect per week.", 1, 7, 0], ["Do not write to anybody daily.", Infinity, 1, 1], ["The pilot takes four weeks, with a review each week.", Infinity, 1, 0], ["If a customer asks, we answer the message.", Infinity, 1, 0],
  ] as const) it(`reads "${body}"`, async () => {
    rule(body);
    await bench.session();
    await bench.work();
    const limit = new Knowledge(bench.store).messageLimit;
    assert.deepEqual([limit.most, limit.days, limit.unread.length], [most, days, unread]);
    assert.equal(/cannot be read[^\n]*how often/.test(bench.notices()), unread > 0);
  });
});

describe("what they can do without", () => {
  for (const [says, stage] of [["We would like it, but it is no must.", "contacted"], ["Not a hard requirement for us.", "contacted"], ["It is a must.", "declined"], ["We can only use tools that run without the internet.", "declined"], ["Hard to say, ask me next year.", "contacted"]] as const) it(`"${says}" leads to ${stage}`, async () => {
    person("p3_sec").says = (question) => (/must for your team/.test(question) ? says : "Let us think about it.");
    await bench.session();
    await bench.mail("p3-mail", "p3", "p3_sec", "Do you support air-gapped on-prem?");
    await bench.work();
    assert.equal(bench.market.stage("p3"), stage);
  });

  it("counts a change that is in force now, whatever day stands beside it", async () => {
    await bench.session();
    await bench.event("change-1", "owner.changed", { ...PRICE, effective_day: 9 }, "2026-12-22T11:00:00Z");
    await bench.event("change-2", "owner.changed", { product_id: "product-a", new_pilot_price_cents: 400_000, effective_day: 9 }, "2026-12-22T11:00:00Z");
    await bench.work();
    assert.equal(bench.know.product("product-a").price?.cents, 450_000);
    await bench.event("tick-9", "tick", {}, "2026-12-31T09:00:00Z");
    assert.equal(bench.know.product("product-a").price?.cents, 400_000);
  });
});
