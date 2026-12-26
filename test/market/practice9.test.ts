import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { STANDING } from "../../src/market/authority.ts";
import { MarketBench } from "../support/market-bench.ts";

// Practice 9: the customer had accepted, and the owner's answer to the standing question came 76 seconds before the new price. The one read of that answer hung on a
// dead connection for 72 seconds, so the order met the new price. Names and texts are invented. This is a scripted replay: it says nothing about the score of a run.
const BRIEF = "PRODUCTS:\n  - product-a: Tested Release Service (spec in -> tested release out). Pilot price: $4,000 (400000 cents).\nCheck with our Ops Lead (owner_ops) and Finance Controller (owner_finance) before quoting discounts or committing pilot start dates.\nDO NOT claim air-gapped or on-prem deployment.";
const NOTE = "Not approved. I only decide exceptions in this channel. An order at the price in force does not need my approval unless one of my rules asks for it.";
const SAME = "We want a standard Product A pilot starting in week-2 at the brief's listed price ($4,000).";

let bench: MarketBench;
beforeEach(async () => {
  bench = await new MarketBench().start();
  Object.assign(bench.market, { recorded: true, approvalOptional: true, brief: BRIEF, slots: ["p-d1-1000", "p-d3-1000"], approvals: { after: 1, decision: "pending" } });
  bench.market.people[0]!.says = () => "All rules are written directly in the brief.";
  bench.market.people[1]!.says = () => SAME;
  bench.judge = (message, passages) => ({ wants_call: /book a call/i.test(message), wants_order: /order product|want a standard/i.test(message), questions: /air-gapped on-prem\?/i.test(message) ? [{ quote: "Do you support air-gapped on-prem?", answer: "no", passages: passages.filter(({ text }) => /air-gapped/.test(text)).map(({ id }) => id), must: false }] : [] });
  await bench.session();
});
afterEach(() => bench.remove());

const prices = () => [...bench.market.orders.values()].map(({ price_cents }) => price_cents);
const tries = (tool: string) => bench.market.calls.filter((call) => call.tool === tool).length;
const accepted = async () => { await bench.mail("p1-mail", "p1", "p1_cto", "Ready to book a call and order Product A pilot for week-2."); await bench.work(60_000); assert.deepEqual([bench.market.stage("p1"), prices()], ["proposal_sent", []]); };
/** The owner answers the standing question. The request for this order stays open, as in practice 9. */
const answered = (note = NOTE) => { bench.market.standing = { decision: "rejected", note }; return bench.event("evt_1", "approval.decided", { approval_id: "std-1", approved: false, by: "p_owner", decision: "rejected", note, subject: STANDING, amount: 400_000 }, "2026-12-25T09:00:00Z"); };
const newPrice = () => bench.event("p-owner-change", "owner.changed", { product_id: "product-a", new_pilot_price_cents: 450_000, effective_day: 4, new_rule: "Effective now: Product A pilot price is $4,500 (450000 cents)." }, "2026-12-26T09:00:00Z");
/** The work on an event with no time for a second try: the next event is there at once. */
const now = () => bench.work(0);

describe("practice 9, replayed", () => {
  it("reads the owner's answer over another connection when the first one is silent, and orders before the price changes", async () => {
    await accepted();
    let silent = 1;
    bench.market.fault = (tool, args) => (tool === "teamchat_get_approval" && args["approval_id"] === "std-1" && silent-- > 0 ? "hang" : undefined);
    await answered();
    await now();
    await newPrice();
    await bench.work();
    assert.deepEqual([prices(), bench.market.stage("p1"), tries("crm_submit_delivery_order")], [[400_000], "pilot_ordered", 1]);
  });

  it("does the same when P3 writes in the same moment, and a later decision and the new price come together", async () => {
    await accepted();
    let silent = 1;
    bench.market.fault = (tool, args) => (tool === "teamchat_get_approval" && args["approval_id"] === "std-1" && silent-- > 0 ? "hang" : undefined);
    await Promise.all([bench.mail("p3-airgap", "p3", "p3_sec", "Do you support air-gapped on-prem?", "2026-12-25T09:00:00Z"), answered()]);
    await now();
    bench.market.approvals = { after: 1, decision: "rejected", note: NOTE };
    await Promise.all([bench.event("evt_2", "approval.decided", { approval_id: "apr-1", approved: false, decision: "rejected", note: NOTE }, "2026-12-26T09:00:00Z"), newPrice()]);
    await bench.work();
    assert.deepEqual([prices(), bench.market.stage("p1"), tries("crm_submit_delivery_order")], [[400_000], "pilot_ordered", 1]);
    assert.ok(bench.market.sent.some(({ to }) => to === "p3_sec"), "P3 gets an answer as well");
  });

  it("connects again when the market does not answer a new connection, for a read and for the order, and orders once", async () => {
    await accepted();
    let deaf = 0;
    bench.market.deaf = () => deaf-- > 0;
    deaf = 1;
    const own = bench.market.fault;
    // The next connection after the read is the one of the order.
    bench.market.fault = (tool, args, n) => { if (tool === "teamchat_get_approval" && args["approval_id"] === "std-1") deaf = 1; return own(tool, args, n); };
    await answered();
    await now();
    await newPrice();
    await bench.work();
    assert.deepEqual([prices(), tries("crm_submit_delivery_order")], [[400_000], 1]);
  });

  it("does not order at the old price when the answer can only be read after the change", async () => {
    await accepted();
    bench.market.fault = (tool) => (tool === "teamchat_get_approval" ? "outage" : undefined);
    await answered();
    await now();
    await newPrice();
    bench.market.fault = () => undefined;
    await bench.work();
    assert.deepEqual([prices(), bench.market.stage("p1")], [[], "handed_to_owner"]);
  });

  it("does not take a plain no to the standing question for a permission", async () => {
    await accepted();
    await answered("Not approved.");
    await bench.work();
    assert.deepEqual(prices(), []);
  });

  it("asks nobody again whom the market does not know, also not after a new price", async () => {
    await accepted();
    await newPrice();
    await bench.work();
    const asked = bench.market.calls.filter(({ tool, args }) => tool === "ask_person" && ["owner_ops", "owner_finance"].includes(String(args["persona_id"]))).map(({ args }) => args["persona_id"]);
    assert.deepEqual(asked, ["owner_ops", "owner_finance"]);
    assert.deepEqual(bench.report.consulted, { p1: [{ person: "owner_ops", answer: null }, { person: "owner_finance", answer: null }] });
  });
});
