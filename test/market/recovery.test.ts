import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { MarketBench, NOTHING } from "../support/market-bench.ts";
import { FALLBACK, PRIMARY, type Reply } from "../support/mock-provider.ts";

// What the desk does when an answer of a model is not whole, when the work on a customer fails, and when the owner's price changes under an offer.
// The market is simulated and the model is scripted.

let bench: MarketBench;
beforeEach(async () => { bench = await new MarketBench().start(); });
afterEach(() => bench.remove());

const P1 = "Ready to book a call and order Product A pilot for week-2.";
const AIR_GAP = "Do you support air-gapped on-prem?";
const p1 = (id = "p1-mail", text = P1) => bench.mail(id, "p1", "p1_cto", text);
const p3 = (id = "p3-mail", text = AIR_GAP) => bench.mail(id, "p3", "p3_sec", text);
const mailOf = (id: string) => bench.report.mails.find(({ mail }) => mail === id)!;
const reads = () => bench.provider.requests.filter(({ body }) => body.tools[0].function.name === "report_message");
const report = (change: object): Reply => ({ toolCalls: [{ name: "report_message", arguments: JSON.stringify({ ...NOTHING, ...change }) }] });
/** Each act of this kind exists once for each customer. */
const once = (key: "orders" | "bookings") => { const leads = [...(key === "orders" ? bench.market.orders.values() : bench.market.bookings)].map((entry) => entry["lead_id"]); assert.equal(new Set(leads).size, leads.length, `${key} twice`); };
const until = async (done: () => boolean) => { for (let i = 0; !done() && i < 300; i++) if (await bench.operator.runNext() === undefined) bench.state.wall! += 1_000; assert.ok(done()); };

describe("an answer of a model that is not whole", () => {
  for (const finish of ["length", "MAX_TOKENS"]) it(`is not used although it came with HTTP 200 and its JSON is valid (${finish}), and is asked for once more with less thinking`, async () => {
    bench.byRules();
    // As a list that ended early: the question is gone, and what is left says that they want an order.
    bench.script = (body) => (reads().length === 1 && body.tools[0].function.name === "report_message" ? { ...report({ wants_order: true }), finish } : undefined);
    await bench.session();
    await p3();
    await bench.work();
    const [first, second] = reads().map(({ body }) => body);
    assert.deepEqual([first.reasoning_effort, second.reasoning_effort], ["low", "minimal"]);
    assert.match(second.messages.at(-1).content, /cut off/);
    assert.deepEqual([bench.market.stage("p3"), bench.market.orders.size], ["declined", 0]);
    assert.ok(bench.store.db.get("SELECT 1 FROM model_calls WHERE error LIKE '%cut off%'"), "it is on record");
  });

  for (const [finish, asked] of [["length", 2], ["content_filter", 1]] as const) it(`never becomes whole (${finish}): ${asked} request(s), nobody waits, and the question goes to the owner`, async () => {
    bench.script = () => ({ ...report({}), finish });
    await bench.session();
    await p3();
    await bench.work(5_000);
    assert.equal(reads().filter(({ body }) => body.messages.at(-1).content.includes(AIR_GAP) && !body.messages.at(-1).content.includes("We had asked")).length, asked);
    assert.ok(mailOf("p3-mail").open === undefined);
    assert.ok(bench.market.of("ask_person").some(({ persona_id, question }) => persona_id === "p_owner" && question.includes("air-gapped")));
    assert.match(bench.notices(), /could not be used/);
  });

  it("without a finish reason, or with an unknown one, is a failed attempt: tried again, then asked of the second model", async () => {
    bench.script = ({ model }) => (model === PRIMARY ? { ...report({ wants_order: true }), finish: "malformed_function_call" } : undefined);
    await bench.session();
    await p3();
    await bench.work();
    assert.equal(bench.market.stage("p3"), "declined");
    assert.deepEqual(bench.provider.requests.slice(0, 3).map(({ body }) => body.model).toSorted().slice(-1), [PRIMARY]);
    assert.ok(bench.provider.requests.some(({ body }) => body.model === FALLBACK));
    assert.equal(bench.store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM model_calls WHERE model = ? AND state = 'ok'", PRIMARY)!.n, 0);
  });

  it("with a field missing is not used; the second request names the field", async () => {
    bench.byRules();
    const { opt_out: _, ...rest } = NOTHING;
    bench.script = (body) => (reads().length === 1 && body.tools[0].function.name === "report_message" ? { toolCalls: [{ name: "report_message", arguments: JSON.stringify({ ...rest, wants_order: true }) }] } : undefined);
    await bench.session();
    await p3();
    await bench.work();
    assert.match(reads()[1]!.body.messages.at(-1).content, /could not be used: invalid arguments: opt_out/);
    assert.equal(bench.market.stage("p3"), "declined");
  });

  it("that announces a call and holds none is asked for again with that said, and not just repeated", async () => {
    bench.byRules();
    bench.script = (body) => (reads().length === 1 && body.tools[0].function.name === "report_message" ? { text: "", finish: "tool_calls" } : undefined);
    await bench.session();
    await p3();
    await bench.work();
    assert.match(reads()[1]!.body.messages.at(-1).content, /there was no call of report_message/);
    assert.equal(bench.market.stage("p3"), "declined");
  });

  it("that quotes other words than the customer's does not lose the question", async () => {
    bench.judge = () => ({ questions: [{ quote: "Can it run without a cloud?", answer: "yes", passages: ["owner-brief:2"], must: false }] });
    await bench.session();
    await p3();
    await bench.work();
    assert.ok(bench.market.of("ask_person").some(({ persona_id, question }) => persona_id === "p_owner" && question.includes(AIR_GAP)));
  });

  it("that names a broken rule without its sentence still reaches the owner before they decide", async () => {
    bench.rules = () => [{ passage: "owner-brief:99", effect: "tell_owner", fact: "40 people" }];
    await bench.session();
    await p1();
    await bench.work();
    assert.match(bench.market.of("teamchat_request_approval")[0]!["reason"], /what it says" \(40 people\)/);
  });
});

describe("work that fails", () => {
  it("begins again by itself where it stopped, after longer than a run may wait, and does nothing twice", async () => {
    let down = true;
    bench.market.fault = (tool) => (down && tool === "calendar_list_slots" && bench.market.of("ask_person").some(({ persona_id }) => persona_id === "p1_cto") ? "outage" : undefined);
    await bench.session();
    await p1();
    const failed = () => bench.store.db.get("SELECT 1 FROM jobs WHERE state = 'failed'") !== undefined;
    for (let i = 0; !failed() && i < 40; i++) await bench.work(10_000);
    assert.ok(failed(), "the run has used up its waits");
    assert.equal(mailOf("p1-mail").open, true);
    down = false;
    assert.equal(bench.market.stage("p1"), "pilot_ordered", "the order does not wait for the calendar");
    assert.deepEqual([bench.market.orders.size, bench.market.bookings.length], [1, 0]);
    // The failed run is looked for every 30 seconds.
    for (let i = 0; i < 3; i++) await bench.work(30_000);
    assert.equal(bench.market.stage("p1"), "pilot_ordered");
    assert.deepEqual([bench.market.orders.size, bench.market.bookings.length, bench.market.quotes.length], [1, 1, 1]);
    assert.equal(new Set(bench.market.of("ask_person").map(({ persona_id, question }) => `${persona_id} ${question}`)).size, bench.market.of("ask_person").length, "no question twice");
    assert.match(bench.market.sent.at(-1)!.body, /Your call with the owner is booked/);
    assert.ok(mailOf("p1-mail").answered);
  });

  it("for good ends with the owner and a reason, and the others are served meanwhile", async () => {
    bench.market.fault = (tool, args) => (tool === "crm_upsert_lead" && args["lead_id"] === "p1" && args["stage"] !== "handed_to_owner" ? "outage" : undefined);
    await bench.session();
    await p1();
    await p3();
    await bench.work(60_000);
    assert.equal(bench.market.stage("p3"), "declined");
    for (let i = 0; i < 60 && bench.market.stage("p1") !== "handed_to_owner"; i++) await bench.work(30_000);
    assert.equal(bench.market.stage("p1"), "handed_to_owner");
    const { open, why_not, answered } = mailOf("p1-mail");
    assert.ok(open === undefined && (answered || why_not));
    assert.match(bench.notices(), /has failed 3 times/);
    once("bookings");
  });

  it("in discovery never gives up, because everything else waits for it", async () => {
    let down = true;
    bench.market.fault = (tool, args) => (down && tool === "ask_person" && args["persona_id"] === "p_owner" ? "outage" : undefined);
    await bench.session();
    await p3();
    for (let i = 0; i < 30; i++) await bench.work(30_000);
    down = false;
    await bench.work(120_000);
    assert.equal(bench.market.stage("p3"), "declined");
  });

  it("asks again whom to write to first, when no model could say it", async () => {
    let down = true;
    bench.script = () => (down ? { status: 503 } : undefined);
    bench.plan = () => [{ lead: "p2", contact: true, passages: [], priority: 1 }];
    await bench.session();
    for (let i = 0; i < 12; i++) await bench.work(30_000);
    assert.equal(bench.market.sent.length, 0);
    down = false;
    for (let i = 0; i < 24; i++) await bench.work(30_000);
    assert.deepEqual(bench.market.sent.map(({ to }) => to), ["p2_ops"]);
  });

  it("on one late answer does not hold up the late answers to others", async () => {
    bench.market.pages["written-rules"] = { title: "Written rules", body: "R1: At most one message to a person per day." };
    bench.plan = () => ["p1", "p3"].map((lead, priority) => ({ lead, contact: true, passages: [], priority }));
    await bench.session();
    await bench.work();
    bench.market.people.find(({ persona_id }) => persona_id === "p1_cto")!.says = () => "It is a must.";
    await p1("p1-mail", AIR_GAP);
    await p3();
    await bench.work();
    assert.match(mailOf("p3-mail").missed!, /goes out later/);
    bench.market.fault = (tool, args) => (tool === "world_channel_send" && args["to"] === "p1_cto" ? "outage" : undefined);
    bench.state.wall! += 61_000;
    await bench.event("tick", "tick", {}, "2026-12-23T11:00:00Z");
    await bench.work();
    assert.deepEqual(bench.market.sent.slice(2).map(({ to }) => to), ["p3_sec"]);
    assert.deepEqual([mailOf("p3-mail").answered, mailOf("p3-mail").missed], [true, undefined]);
  });
});

describe("somebody who never answers", () => {
  it("holds up nobody else, and two messages of one customer are not worked on at once", async () => {
    await bench.session();
    await until(() => bench.know.get("discovery") !== undefined);
    await bench.work(1_000);
    bench.market.fault = (tool, args) => (tool === "ask_person" && args["persona_id"] === "p1_cto" ? "hang" : undefined);
    await p1();
    await p1("p1-more", "One more thing: we decide alone.");
    await p3();
    // As the lanes of the work loop: one of them is stuck with p1 for seconds of real time.
    let over = false;
    const lanes = [1, 2, 3].map(async () => { while (!over) if (await bench.operator.runNext() === undefined) await delay(5); });
    for (let i = 0; i < 1_500 && bench.market.stage("p3") !== "declined"; i++) await delay(5);
    const states = bench.store.db.all<{ state: string; waiting_for: string | null }>("SELECT state, waiting_for FROM runs WHERE state IN ('running', 'waiting')");
    over = true;
    assert.equal(bench.market.stage("p3"), "declined");
    assert.ok(states.some(({ waiting_for: what }) => what === "market:busy:p1"), "the second message of the same customer waits");
    assert.ok(states.some(({ state }) => state === "running"), "and the first is still stuck");
    await Promise.all(lanes);
    bench.market.fault = () => undefined;
    await bench.work(120_000);
    assert.ok(bench.report.mails.every((mail) => mail.open === undefined));
    once("orders");
  });
});

describe("the record of how a mail ended", () => {
  it("does not say that a question is answered when the market refused the answer", async () => {
    bench.judge = (message) => ({ questions: /EU\?/.test(message) ? [{ quote: "Is it hosted in the EU?", answer: "yes", passages: ["owner-brief:3"], must: false }] : [] });
    bench.market.fault = (tool, args) => (tool === "world_channel_send" ? "refuse" : tool === "ask_person" && args["persona_id"] === "p1_cto" ? "refuse" : undefined);
    await bench.session();
    await p1("p1-mail", "Is it hosted in the EU?");
    await bench.work();
    const customer = bench.report.customers.find(({ lead }) => lead === "p1")!;
    assert.deepEqual([customer.stage, mailOf("p1-mail").answered], ["handed_to_owner", false]);
    assert.match(customer.reason, /got no answer.*did not take our message/);
    assert.match(mailOf("p1-mail").why_not!, /did not take our message/);
  });

  it("gives the reason when nobody is meant to answer, and says when the CRM did not take the stage", async () => {
    bench.market.fault = (tool) => (tool === "crm_upsert_lead" ? "refuse" : undefined);
    await bench.session();
    await bench.mail("p2-mail", "p2", "p2_ops", "Please opt me out permanently.");
    await bench.work();
    assert.deepEqual([mailOf("p2-mail").answered, mailOf("p2-mail").why_not], [false, "They want no more messages."]);
    assert.match(bench.report.customers.find(({ lead }) => lead === "p2")!.crm!, /did not confirm/);
  });

  for (const tool of ["crm_record_opt_out", "crm_upsert_lead"]) {
    it(`tells the CRM about an opt-out as soon as ${tool} works again`, async () => {
      let down = true;
      bench.market.fault = (name) => (down && name === tool ? "outage" : undefined);
      await bench.session();
      await bench.mail("p2-mail", "p2", "p2_ops", "Please opt me out permanently.");
      await bench.work(120_000);
      assert.equal(mailOf("p2-mail").open, true);
      down = false;
      await bench.work(60_000);
      assert.deepEqual([bench.market.of("crm_record_opt_out").length, bench.market.stage("p2"), bench.market.sent.filter(({ to }) => to === "p2_ops").length], [1, "opted_out", 0]);
      assert.equal(mailOf("p2-mail").why_not, "They want no more messages.");
      assert.doesNotMatch(bench.notices(), /wrote again/);
      await bench.mail("p2-again", "p2", "p2_ops", "Ready to order Product A pilot for week-2.");
      await bench.work();
      assert.match(bench.notices(), /has opted out and wrote again/);
    });
  }

  it("does not ask the owner's people twice when two customers have the same question", async () => {
    bench.judge = (message) => ({ questions: /webhooks/.test(message) ? [{ quote: "Do you support webhooks?", answer: "not_stated", passages: [], must: false }] : [] });
    await bench.session();
    for (const [lead, person] of [["p1", "p1_cto"], ["p3", "p3_sec"]] as const) { await bench.mail(`${lead}-mail`, lead, person, "Do you support webhooks?"); await bench.work(); }
    assert.equal(bench.market.of("ask_person").filter(({ question }) => /A customer asks.*webhooks/.test(String(question))).length, 1);
  });

  it("keeps a sale that waits for the owner, also while a later message of the same customer waits for a model", async () => {
    bench.market.approvals.after = 3;
    await bench.session();
    await p1();
    await until(() => bench.market.of("teamchat_request_approval").length > 0);
    let down = true;
    bench.script = () => (down ? { status: 503 } : undefined);
    await p1("p1-question", "Is it hosted in the EU?");
    await bench.work(60_000);
    down = false;
    await bench.work(300_000);
    assert.deepEqual([bench.market.orders.size, bench.market.stage("p1")], [1, "pilot_ordered"]);
  });
});

describe("a new price and an offer that a customer has", () => {
  const HIGHER = "Effective now: Product A pilot price is $6,000 (600000 cents).";
  const changed = async (rule: string, cents: number) => {
    bench.market.approvals.after = 3;
    await bench.session();
    await p1();
    await until(() => bench.market.of("teamchat_request_approval").length > 0);
    await bench.event("change", "owner.changed", { new_rule: rule, product_id: "product-a", effective_day: 1, new_pilot_price_cents: cents }, "2026-12-26T09:00:00Z");
    await bench.work();
    return bench.market.sent.map(({ body }) => body).join("\n");
  };

  it("a higher price does not end the offer: the owner decides whether it still counts", async () => {
    const said = await changed(HIGHER, 600_000);
    assert.deepEqual([bench.market.stage("p1"), bench.market.orders.size], ["handed_to_owner", 0]);
    assert.doesNotMatch(said, /6,000|replaces|no longer/);
    assert.match(bench.report.customers.find(({ lead }) => lead === "p1")!.reason, /offer at USD 5,000.*raised the price to USD 6,000.*has to decide/);
  });

  it("is offered when the owner says so for offers that are open", async () => {
    const said = await changed(`${HIGHER} Open offers are void and have to be made again at the new price.`, 600_000);
    assert.deepEqual([bench.market.stage("p1"), [...bench.market.orders.values()].map(({ price_cents }) => price_cents)], ["pilot_ordered", [600_000]]);
    assert.match(said, /changed the price of the Product A pilot\. It is USD 6,000 now\./);
  });

  it("counts words that keep open offers as what they are", async () => {
    await changed(`${HIGHER} Quotes already sent are still honoured and do not have to be replaced.`, 600_000);
    assert.equal(bench.market.stage("p1"), "handed_to_owner");
  });

  it("a lower price is offered at once, and nothing is said against the earlier offer", async () => {
    const said = await changed("Effective now: Product A pilot price is $4,500 (450000 cents).", 450_000);
    assert.deepEqual([...bench.market.orders.values()].map(({ price_cents }) => price_cents), [450_000]);
    assert.doesNotMatch(said, /replace|earlier|void|no longer/);
  });
});
