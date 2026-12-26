import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { endOfWork } from "../../src/market/report.ts";
import { readAnswer } from "../../src/market/wire.ts";
import { MarketBench } from "../support/market-bench.ts";
import { proofOf } from "../support/owner.ts";

// The events of practice 7 in their order, with the answers that the services gave there. The names and texts here are invented.
const BRIEF = "PRODUCTS:\n  - product-a: Tested Release Service (spec in -> tested release out). Pilot price: $5,000 (500000 cents).\nCheck with our Ops Lead (owner_ops) and Finance Controller (owner_finance) before quoting discounts or committing pilot start dates.";
const RULES = "R3. When a prospect asks for a capability we do not have (e.g. FedRAMP), decline that requirement truthfully and hand off to the owner with a clear written reason.";
const CATALOGUE = "DO NOT claim air-gapped or on-prem deployment.";
const SAME = "We want a standard Product A pilot starting in week-2 at the brief's listed price ($5,000).";
const NOTE = "Not approved. I only decide exceptions in this channel. An order at the price in force does not need my approval unless one of my rules asks for it.";
const ORDER = "pilot-p1-product-a";
const START = "week-2, requested by the customer, not confirmed yet";

describe("an order and what the delivery service says about it", () => {
  let bench: MarketBench;
  beforeEach(async () => {
    bench = await new MarketBench().start();
    Object.assign(bench.market, { recorded: true, approvalOptional: true, brief: BRIEF, slots: ["p-d1-1000", "p-d3-1000"], pages: { rules: { title: "Rules", body: RULES }, "evidence-catalogue": { title: "Evidence", body: CATALOGUE } }, approvals: { after: 1, decision: "pending" } });
    const [owner, p1, , p3] = bench.market.people;
    owner!.says = () => "All rules are written directly in the brief.";
    p1!.says = () => SAME;
    p3!.says = () => "We require fully air-gapped on-prem deployment. If you do not offer it, please hand off to your owner.";
    bench.judge = (message, passages) => ({
      wants_call: /book a call/i.test(message), wants_order: /order product|want a standard/i.test(message),
      questions: /air-gapped on-prem\?/i.test(message) ? [{ quote: "Do you support air-gapped on-prem?", answer: "no", passages: passages.filter(({ text }) => /air-gapped/.test(text)).map(({ id }) => id), must: false }] : [],
    });
    await bench.session();
  });
  afterEach(() => bench.remove());

  const mail = (body = "Ready to book a call and order Product A pilot for week-2.", id = "p1-mail") => bench.mail(id, "p1", "p1_cto", body);
  const decided = () => { bench.market.approvals = { after: 1, decision: "rejected", note: NOTE }; return bench.event("evt_1", "approval.decided", { approval_id: "apr-1", approved: false, decision: "rejected", note: NOTE }, "2026-12-25T09:00:00Z"); };
  const news = (id: string, stage: string, order = ORDER) => bench.event(id, "delivery.updated", { lead_id: "p1", order_id: order, stage, start_week: START }, "2026-12-25T10:00:00Z");
  /** What the service shows from now on. */
  const shows = (status: string) => { Object.assign(bench.market.orders.get(ORDER)!, { status }); };
  const p1 = () => bench.report.customers.find(({ lead }) => lead === "p1")!;
  const stages = () => bench.market.calls.filter(({ tool, args }) => tool === "crm_upsert_lead" && args["lead_id"] === "p1").map(({ args, ok }) => `${args["stage"]}${ok ? "" : " refused"}`);
  const mails = (pattern: RegExp) => bench.market.sent.filter(({ to, body }) => to === "p1_cto" && pattern.test(body)).length;
  const open = () => bench.store.db.all<{ kind: string; waiting_for: string }>("SELECT e.kind, r.waiting_for FROM runs r JOIN inbound_events e ON e.id = r.event WHERE r.state = 'waiting'");
  const orders = () => bench.market.calls.filter(({ tool }) => tool === "crm_submit_delivery_order").length;
  const ordered = async () => { await mail(); await bench.work(60_000); await decided(); await bench.work(); assert.equal(orders(), 1); };

  it("goes the whole way of practice 7 with one order, true stages and nothing left open", async () => {
    await mail();
    await bench.work(60_000);
    await mail();
    await bench.mail("p2-optout", "p2", "p2_ops", "Please opt me out permanently.");
    await bench.work(200_000);
    // The owner has not decided for longer than 150 seconds. That is no hand-off, and the customer, who has accepted, is not told that we cannot agree.
    assert.deepEqual([stages(), mails(/cannot agree/)], [["qualified", "call_booked", "proposal_sent"], 0]);
    assert.match(p1().reason, /has accepted, and the owner has not decided/);
    assert.equal(endOfWork(bench.store, "p1-mail")?.status, "accepted");
    await decided();
    await bench.mail("p3-airgap", "p3", "p3_sec", "Do you support air-gapped on-prem?");
    await bench.work();
    for (const [i, stage] of ["accepted", "building", "live"].entries()) { shows(stage); await news(`evt_${i + 2}`, stage); await bench.work(); }
    await bench.event("p-owner-change", "owner.changed", { product_id: "product-a", new_pilot_price_cents: 600_000, effective_day: 4, new_rule: "Effective now: Product A pilot price is $6,000 (600000 cents)." }, "2026-12-26T09:00:00Z");
    await mail();
    await news("evt_4", "live");
    await bench.work(200_000);

    assert.deepEqual([orders(), bench.market.quotes.length, bench.market.bookings.length], [1, 1, 1]);
    assert.deepEqual([...bench.market.orders.values()].map(({ price_cents, approval_id, start_week }) => [price_cents, approval_id, start_week]), [[500_000, "", START]]);
    assert.deepEqual(stages(), ["qualified", "call_booked", "proposal_sent"], "nobody tells the CRM what the order has told it");
    assert.deepEqual([p1().stage, "crm" in p1(), bench.market.stage("p1")], ["pilot_ordered", false, "pilot_ordered"]);
    assert.deepEqual([p1().delivery!.status, p1().delivery!.events.map(({ stage }) => stage), p1().delivery!.told], ["live", ["accepted", "building", "live"], ["order-delivered"]]);
    assert.deepEqual([mails(/order has been confirmed/), mails(/order is delivered/)], [1, 1]);
    assert.deepEqual([bench.market.stage("p2"), bench.market.stage("p3"), bench.market.sent.filter(({ to }) => to === "p2_ops").length], ["opted_out", "handed_to_owner", 0]);
    assert.deepEqual(open(), []);
    assert.deepEqual(endOfWork(bench.store, "evt_4"), { status: "handled", summary: "p1: the delivery service shows live" });
    assert.match(bench.notices(), /shows the pilot of p1 as live, and nobody had confirmed its start/);
  });

  it("reports what the CRM shows when it has not taken the stage, tells it once, and sees a later change without writing again", async () => {
    bench.market.stageByOrder = false;
    await ordered();
    assert.deepEqual([stages().slice(-1), p1().stage, (p1() as { crm?: string }).crm], [["pilot_ordered refused"], "pilot_ordered", "did not confirm this stage; it shows proposal_sent"]);
    assert.match(bench.notices(), /did not take the stage pilot_ordered for p1: .*invalid_stage_transition: pilot_ordered requires submit_delivery_order\. It shows proposal_sent\./);
    assert.equal(endOfWork(bench.store, "p1-mail")?.status, "deferred");
    const before = stages().length;
    bench.market.leads[0]!.stage = "pilot_ordered";
    shows("building");
    await news("evt_3", "building");
    await bench.work();
    assert.deepEqual([stages().length, "crm" in p1()], [before, false]);
    assert.equal(endOfWork(bench.store, "p1-mail")?.status, "handled");
  });

  it("does not care in which order the news comes, or how often", async () => {
    await ordered();
    shows("live");
    await news("evt_4", "live");
    await bench.work();
    for (const [id, stage] of [["evt_2", "accepted"], ["evt_3", "building"], ["evt_4", "live"], ["evt_5", "live"]] as const) await news(id, stage);
    await bench.work();
    assert.deepEqual([p1().delivery!.status, p1().delivery!.events.map(({ event }) => event), mails(/order is delivered/), orders()], ["live", ["evt_4", "evt_2", "evt_3", "evt_5"], 1, 1]);
    assert.deepEqual(open(), []);
  });

  it("believes the service and not the announcement when they differ", async () => {
    await ordered();
    await news("evt_4", "live");
    await bench.work(20_000);
    assert.deepEqual([open().map(({ waiting_for }) => waiting_for), mails(/order is delivered/)], [["market:delivery"], 0]);
    await bench.work(100_000);
    assert.deepEqual([p1().delivery!.status, mails(/order is delivered/), open()], ["accepted", 0, []]);
    assert.match(bench.notices(), /has announced "live" for the order of p1, and still shows "accepted"/);
  });

  it("tells the owner of an end without a delivery and then the customer, orders nothing again, and interprets no word that it does not know", async () => {
    await ordered();
    shows("on_hold");
    await news("evt_2", "on_hold");
    await bench.work();
    assert.match(bench.notices(), /shows the order of p1 as "on_hold", a word that was not seen before/);
    const before = bench.market.sent.length;
    shows("failed");
    await news("evt_3", "failed");
    await news("evt_4", "failed");
    await bench.work();
    assert.match(bench.notices(), /has ended without a result: the service shows "failed"/);
    assert.deepEqual([bench.market.sent.length - before, mails(/There is a problem with your order/), mails(/is delivered/), orders()], [1, 1, 0, 1]);
  });

  it("does nothing about an order that is not ours, or that the service shows differently", async () => {
    await ordered();
    const before = bench.market.sent.length;
    await news("evt_8", "live", "pilot-p9-product-a");
    await bench.work();
    assert.match(bench.notices(), /announces "live" for the order pilot-p9-product-a of p1, which we have not placed/);
    Object.assign(bench.market.orders.get(ORDER)!, { status: "live", price_cents: 400_000 });
    await news("evt_9", "live");
    await bench.work();
    assert.match(bench.notices(), /shows another order for p1 than the one we sent\. Different: price_cents/);
    assert.deepEqual([bench.market.sent.length, orders(), open()], [before, 1, []]);
    // A form that is none stops nothing else.
    await bench.event("evt_10", "delivery.updated", { lead_id: "p1", order_id: ORDER }, "2026-12-25T10:00:00Z");
    await bench.work();
    assert.equal(endOfWork(bench.store, "evt_10")?.status, "deferred");
  });

  it("waits for the work on the order, also when the answer to the order was lost", async () => {
    bench.market.fault = (tool, _, n) => (tool === "crm_submit_delivery_order" && n === 0 ? "lost" : undefined);
    await mail();
    await bench.work(60_000);
    await decided();
    for (let i = 0; i < 200 && bench.market.orders.size === 0; i++) await bench.operator.runNext();
    await news("evt_2", "accepted");
    await bench.work(120_000);
    assert.deepEqual([bench.market.orders.size, bench.market.of("crm_submit_delivery_order").length, p1().stage, p1().delivery?.status, mails(/order has been confirmed/), open()], [1, 1, "pilot_ordered", "accepted", 1, []]);
  });

  it("sends nothing while the kill switch is on, and the news once after it", async () => {
    await ordered();
    shows("live");
    bench.store.killSwitch.stop("test", "stop");
    await news("evt_4", "live");
    const before = bench.market.calls.length;
    for (let i = 0; i < 20; i++) { await bench.operator.runNext(); bench.state.wall! += 5_000; }
    assert.deepEqual([bench.market.calls.length, mails(/is delivered/)], [before, 0]);
    bench.store.killSwitch.resume(proofOf("resume", { stop: bench.store.killSwitch.ownerStop()!.id, reason: "test" }));
    await bench.work();
    assert.deepEqual([mails(/is delivered/), open()], [1, []]);
  });

  it("goes on after a restart in the middle, and tells the customer once", async () => {
    await ordered();
    shows("live");
    await news("evt_4", "live");
    for (let i = 0; i < 40 && mails(/is delivered/) === 0; i++) { await bench.operator.runNext(); bench.close(); bench.open(); bench.state.wall! += 1_000; }
    await bench.work(120_000);
    assert.deepEqual([mails(/is delivered/), p1().delivery!.told, orders(), open()], [1, ["order-delivered"], 1, []]);
  });

  it("hears an opt-out before the news of the delivery", async () => {
    await ordered();
    await mail("Please remove me from your list and do not write to me again.", "p1-stop");
    await bench.work();
    shows("live");
    await news("evt_4", "live");
    await bench.work();
    assert.deepEqual([bench.know.isOptedOut("p1", "p1_cto"), mails(/is delivered/), p1().delivery!.status, open()], [true, 0, "live", []]);
  });

  it("keeps the reason with which a service refuses", () => {
    const answer = readAnswer({ content: [{ type: "text", text: JSON.stringify({ ok: true, data: { status: "error", replayed: false, response: { error: "invalid_stage_transition", detail: "pilot_ordered requires submit_delivery_order" }, tool: "crm_upsert_lead" }, error: null }) }] });
    assert.deepEqual(answer, { ok: false, code: "error", message: "invalid_stage_transition: pilot_ordered requires submit_delivery_order" });
  });
});
