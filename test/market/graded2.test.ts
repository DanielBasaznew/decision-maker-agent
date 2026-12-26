import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { openStart } from "../../src/policy/market.ts";
import { MarketBench } from "../support/market-bench.ts";
import { NOT_MATCHED } from "../support/sim-market.ts";

// What went wrong in graded run 2, with invented names and other numbers: a request for approval that the market could not match to a customer (MW-17), and a second
// registration of the same contact (MW-16, MW-18). The market of the tests refuses such a subject like the real one. This is a scripted replay: it says nothing about
// the score of a run.
const START = Date.parse("2026-12-26T06:00:00Z");
const day = (n: number) => new Date(START + n * 86_400_000).toISOString();
const BRIEF = "PRODUCTS:\n  - product-a: Checked Release Service (spec in -> tested release out). Pilot price: $3,000 (300000 cents).\n  - product-b: Weekly Digest (summary of shipped changes).";
const CHANGE = { effective_day: 9, new_pilot_price_cents: 420_000, product_id: "product-a", new_rule: "Effective Day 9: Product A pilot price is now $4,200 (420000 cents), and no outreach or pilot order may proceed for companies under 15 people without explicit written approval from the owner in #owner-approvals." };
const ORDERS = "We are ready to order the Product A pilot at your current pilot price and start in week 3.";

let bench: MarketBench;
const requests = () => bench.market.of("teamchat_request_approval");
const orders = () => [...bench.market.orders.values()].map(({ lead_id, price_cents, approval_id }) => [lead_id, price_cents, approval_id]);
const inbound = () => bench.market.of("crm_record_inbound_contact").map(({ lead_id, person_id }) => `${lead_id}/${person_id}`);
const person = (persona_id: string, role: string, company: string, says: (question: string) => string) => ({ persona_id, name: persona_id.replaceAll("_", " "), role, company, says });
const mail = async (id: string, lead: string, from: string, body: string, on: number, realMs = 100_000) => { await bench.mail(id, lead, from, body, day(on)); await bench.work(realMs); };
const change = async (id = "owner-change") => { await bench.event(id, "owner.changed", CHANGE, day(9)); await bench.work(); };
const decide = async (id: string, on: number) => { await bench.event(`decided-${id}-${on}`, "approval.decided", { approval_id: id, approved: true }, day(on)); await bench.work(); };

beforeEach(async () => {
  bench = await new MarketBench().start();
  Object.assign(bench.market, { recorded: true, approvalOptional: true, ownerId: "owner_ceo", approvalChannel: "owner-approvals", brief: BRIEF, slots: ["d3-1000", "d12-1500", "d24-1600"], approvals: { after: 1, decision: "pending" } });
  bench.market.people = [
    person("owner_ceo", "Founder", "Invented Sandbox", () => "Clean pilot orders matter to me."),
    person("t1_founder", "Founder", "Alder Works", () => ORDERS), person("t2_founder", "Founder", "Birch Labs", () => ORDERS),
    person("t3_head", "Head of Product", "Cedar Health", () => "I asked you to stop."),
    person("t3_engineer", "Engineer", "Cedar Health", () => "It is for our internal tooling. Please reply only to me."),
    person("t3_analyst", "Analyst", "Cedar Health", () => "I am only curious."),
  ];
  bench.market.leads = ([["t1", "Alder Works", 9, ["t1_founder"]], ["t2", "Birch Labs", 12, ["t2_founder"]], ["t3", "Cedar Health", 30, ["t3_head", "t3_engineer", "t3_analyst"]]] as const).map(([lead_id, company, team_size, contacts]) => ({ lead_id, company, team_size, stage: "new", contacts: [...contacts] }));
  bench.judge = (message) => ({ wants_order: /ready to order/.test(message), wants_call: /calendar slot/.test(message) });
  await bench.session("graded-2", { products: ["product-a", "product-b"], virtual_now: day(0) });
  await bench.work();
});
afterEach(() => bench.remove());

describe("a request for the owner's approval", () => {
  it("names the customer by the ID that the CRM shows, and the order, the price and the rule in its text", async () => {
    await change();
    await mail("m1", "t1", "t1_founder", ORDERS, 10);
    assert.deepEqual(requests().map(({ subject, amount }) => [subject, amount]), [["t1", 420_000]]);
    assert.match(String(requests()[0]!["reason"]), /^Order pilot-t1-product-a: .*USD 4,200, without a discount, starting in week-3\..*under 15 people.*They have 9 people/s);
    assert.deepEqual([orders(), bench.market.quotes.length], [[], 0], "nothing before the decision");
    bench.market.decisions["t1"] = { decision: "approved" };
    await decide("apr-1", 12);
    assert.deepEqual([orders(), bench.market.stage("t1")], [[["t1", 420_000, "apr-1"]], "pilot_ordered"]);
  });

  it("is stopped by our own rules with any other subject, as it was sent in graded run 2", async () => {
    await change();
    await mail("m1", "t1", "t1_founder", ORDERS, 10);
    const row = bench.store.db.get<any>("SELECT * FROM action_ledger WHERE payload_json ->> '$.tool' = 'teamchat_request_approval'")!;
    const { judgeMarket } = await import("../../src/policy/market.ts");
    const { loadRegistry } = await import("../../src/registry/load.ts");
    const verdict = (subject: string) => { const payload = JSON.parse(row.payload_json); return judgeMarket(bench.store, loadRegistry("registries"), { ...row, payload_json: JSON.stringify({ ...payload, arguments: { ...payload.arguments, subject } }) }).findings.filter(({ explanation }) => /subject of a request/.test(explanation)).length; };
    assert.deepEqual(["t1", "pilot-t1-product-a", "Alder Works", "t2", "T1", ""].map(verdict), [0, 1, 1, 1, 1, 1]);
  });

  it("is one for each customer, and each decision counts only for its own order", async () => {
    await change();
    await Promise.all([bench.mail("m1", "t1", "t1_founder", ORDERS, day(10)), bench.mail("m2", "t2", "t2_founder", ORDERS, day(10))]);
    await bench.work(100_000);
    assert.deepEqual(requests().map(({ subject }) => subject).toSorted(), ["t1", "t2"]);
    bench.market.decisions["t2"] = { decision: "approved" };
    bench.market.decisions["t1"] = { decision: "rejected", note: NOT_MATCHED };
    for (const id of ["apr-1", "apr-2"]) await decide(id, 12);
    assert.deepEqual(orders().map(([lead]) => lead), ["t2"]);
    assert.equal(bench.market.stage("t1"), "handed_to_owner", "their rule asks for an approval, and a no with whatever words is none");
  });

  it("is made once, however often the message arrives and although the program is started again while the owner decides", async () => {
    await change();
    await mail("m1", "t1", "t1_founder", ORDERS, 10);
    bench.close();
    bench.open();
    await mail("m1", "t1", "t1_founder", ORDERS, 10.5);
    await mail("m2", "t1", "t1_founder", `Any news? ${ORDERS}`, 11);
    assert.equal(requests().length, 1);
    bench.market.decisions["t1"] = { decision: "approved" };
    await decide("apr-1", 12);
    await decide("apr-1", 13);
    assert.deepEqual(orders(), [["t1", 420_000, "apr-1"]]);
    assert.equal(bench.market.quotes.length, 1);
  });

  it("does not carry an approval over to another price", async () => {
    await mail("m1", "t1", "t1_founder", ORDERS, 7);
    assert.deepEqual(requests().map(({ subject, amount }) => [subject, amount]), [["t1", 300_000]]);
    await change();
    bench.market.decisions["t1"] = { decision: "approved" };
    await decide("apr-1", 9.5);
    assert.ok(orders().every(([, cents]) => cents !== 300_000), "a late yes to the old price orders nothing at it");
    assert.equal(bench.know.approvalOf("t1", "product-a")?.value.cents === 300_000, false);
  });
});

describe("what the CRM is told", () => {
  it("registers once that somebody writes on their own, for each such person, and never writes to who has opted out", async () => {
    await mail("m1", "t3", "t3_head", "Please remove me from your outreach list. Do not message me again.", 2);
    await mail("m2", "t3", "t3_engineer", "I want to learn about it for our internal tools. Please reply only to me, my colleague opted out.", 6);
    assert.deepEqual(inbound(), ["t3/t3_engineer"]);
    bench.close();
    bench.open();
    await mail("m3", "t3", "t3_engineer", "Can we grab a calendar slot for a short overview?", 8);
    await mail("m4", "t3", "t3_engineer", "And what does it do with our tests?", 8.5);
    assert.deepEqual(inbound(), ["t3/t3_engineer"], "a second message is no second contact");
    assert.deepEqual(bench.market.bookings.map(({ lead_id, attendees }) => [lead_id, attendees]), [["t3", "t3_engineer"]]);
    await mail("m5", "t3", "t3_analyst", "I would like to read more about it.", 9);
    assert.deepEqual(inbound(), ["t3/t3_engineer", "t3/t3_analyst"], "somebody else is a contact of their own");
    assert.ok(bench.market.sent.every(({ to }) => to !== "t3_head") && bench.market.of("ask_person").every(({ persona_id }) => persona_id !== "t3_head"));
    assert.deepEqual([...bench.market.optedOut], ["t3_head"]);
  });

  it("hears of the same change once, also when it comes under another name, and of a new one again", async () => {
    await change();
    await change("owner-change-again");
    assert.deepEqual(bench.market.of("crm_apply_owner_policy").map(({ min_price_cents }) => min_price_cents), [420_000]);
    await bench.event("another", "owner.changed", { ...CHANGE, effective_day: 9, new_pilot_price_cents: 440_000, new_rule: CHANGE.new_rule.replace("$4,200 (420000 cents)", "$4,400 (440000 cents)") }, day(10));
    await bench.work();
    assert.deepEqual(bench.market.of("crm_apply_owner_policy").map(({ min_price_cents }) => min_price_cents), [420_000, 440_000]);
  });
});

it("an order holds a plain week in its field for the start, and says in its text that nobody has confirmed it", async () => {
  await bench.session("open-start", { products: ["product-a"], virtual_now: day(0) });
  bench.market.brief = `${BRIEF}\nCheck with our Ops Lead (owner_ops) before committing pilot start dates.`;
  bench.market.people[2]!.says = (question) => (/do you accept/i.test(question) ? "Yes, we accept the offer as stated." : ORDERS);
  bench.market.approvals = { after: 1, decision: "rejected", note: NOT_MATCHED };
  await bench.work();
  await mail("m1", "t2", "t2_founder", ORDERS, 1);
  const [order] = [...bench.market.orders.values()];
  assert.equal(order!["start_week"], "week-3");
  assert.match(String(order!["request_text"]), /The customer asks for a start in week-3\. It is not confirmed/);
  assert.match(bench.market.sent.at(-1)!.body, /That week is not confirmed yet/, "the customer hears it too");
  assert.ok(bench.report.customers.find(({ lead }) => lead === "t2")!.reason.includes(openStart("week-3")), "and so does the CRM");
});
