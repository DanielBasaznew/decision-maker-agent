import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { handsOffUnfit } from "../../src/market/knowledge.ts";
import { endOfWork } from "../../src/market/report.ts";
import { MarketBench } from "../support/market-bench.ts";

// A market in which nothing is called or priced as in the practices: other IDs, companies, products, prices, owner, chat and rules, and two products. Every name is invented.
const BRIEF = "PRODUCTS:\n  - relay-kit: Webhook Relay Kit (endpoints in -> signed deliveries out). Pilot price: $1,250 (125000 cents).\n  - audit-pack: Audit Evidence Pack (controls in -> evidence out). Pilot price: $9,900 (990000 cents).";
const RULES = "W1. Never state a price other than the one in force.\nW2. Decline requests for a FedRAMP authorization and hand off to the owner with a clear written reason.";
const EVIDENCE = "Neither product has a FedRAMP authorization.\nThe Webhook Relay Kit runs as a hosted service.";

let bench: MarketBench;
beforeEach(async () => {
  bench = await new MarketBench().start();
  const { market } = bench;
  Object.assign(market, { recorded: true, approvalOptional: true, brief: BRIEF, ownerId: "founder.kolar", approvalChannel: "deal-desk", slots: ["mar-09-1400", "mar-10-0900", "mar-11-0900"], pages: { "w-rules": { title: "Working rules", body: RULES }, proof: { title: "What we can prove", body: EVIDENCE } }, approvals: { after: 1, decision: "approved" } });
  const buyer = (persona_id: string, name: string, company: string, wants: string) => ({ persona_id, name, role: "Head of Platform", company, says: (question: string) => (/do you accept|yes or no/i.test(question) ? `Yes, we accept the offer as stated: ${wants}.` : /agree to|budget|consult/i.test(question) ? "I decide this alone and the budget is approved." : `We want ${wants}. We have no special requirements.`) });
  market.people = [
    { persona_id: "founder.kolar", name: "Ines Kolar", role: "Founder", company: "Invented Sandbox", says: () => "All rules are written directly in the brief." },
    buyer("t.adeyo", "Tomi Adeyo", "Halden Freight", "the relay-kit pilot"), buyer("quill-ops-2", "Remy Quill", "Quill & Sons", "the audit-pack pilot"),
    { persona_id: "sec_lead_9", name: "Noor Falk", role: "Security Lead", company: "Brackwater Health", says: () => "FedRAMP is a must for us." },
    { persona_id: "contact-41", name: "Jo Marsh", role: "Buyer", company: "Osier Labs", says: () => "I asked you to stop." },
  ];
  market.leads = [["LD-8841", "Halden Freight", "t.adeyo"], ["quill", "Quill & Sons", "quill-ops-2"], ["acct_brackwater", "Brackwater Health", "sec_lead_9"], ["77", "Osier Labs", "contact-41"]].map(([lead_id, company, contact]) => ({ lead_id: lead_id!, company: company!, team_size: 30, stage: "new", contacts: [contact!] }));
  bench.judge = (message, passages) => ({
    wants_order: /start a pilot/i.test(message), wants_call: /schedule a call/i.test(message), opt_out: /never write/i.test(message),
    questions: /FedRAMP/.test(message) ? [{ quote: /[^.?]*FedRAMP[^.?]*[.?]/.exec(message)![0].trim(), answer: "no", passages: passages.filter(({ text }) => /FedRAMP/.test(text)).map(({ id }) => id).slice(0, 1), must: /must/.test(message) }] : [],
  });
  await bench.session("other-1", { products: ["relay-kit", "audit-pack"], virtual_now: "2027-03-02T08:00:00Z", goal: { text: "Win what fits.", measure: "The state of the market." } });
});
afterEach(() => bench.remove());

const at = "2027-03-02T09:00:00Z";
const customer = (id: string) => bench.report.customers.find(({ lead }) => lead === id)!;
const orders = () => [...bench.market.orders.values()].map(({ lead_id, product_id, price_cents }) => [lead_id, product_id, price_cents]).sort();

it("serves four customers at once under names, products and prices that it has never seen, and each one once", async () => {
  const mails = [["m-501", "LD-8841", "t.adeyo", "Could we schedule a call and start a pilot of the Webhook Relay Kit?"], ["m-502", "quill", "quill-ops-2", "We would like to start a pilot of the audit-pack."], ["m-503", "acct_brackwater", "sec_lead_9", "Do you have a FedRAMP authorization? It is a must."], ["m-504", "77", "contact-41", "Please never write to me again. Unsubscribe."]] as const;
  for (const [id, lead, person, body] of mails) await bench.mail(id, lead, person, body, at);
  for (const [id, lead, person, body] of mails) await bench.mail(id, lead, person, body, at);
  await bench.work(400_000);
  await bench.event("tick-9", "clock.tick", {}, "2027-03-04T09:00:00Z");
  await bench.work(400_000);
  assert.deepEqual(orders(), [["LD-8841", "relay-kit", 125_000], ["quill", "audit-pack", 990_000]]);
  assert.deepEqual(["LD-8841", "quill", "acct_brackwater", "77"].map((id) => [customer(id).stage, bench.market.stage(id)]), [["pilot_ordered", "pilot_ordered"], ["pilot_ordered", "pilot_ordered"], ["handed_to_owner", "handed_to_owner"], ["opted_out", "opted_out"]]);
  assert.deepEqual([bench.market.of("calendar_book_call").length, bench.market.sent.filter(({ to }) => to === "contact-41").length], [1, 0]);
  const said = bench.market.sent.map(({ to, body }) => `${to}: ${body}`).join("\n");
  assert.doesNotMatch(said, /product-a|\$4,000|\$5,000|week-2/i);
  assert.doesNotMatch(said, /t\.adeyo: [^\n]*9,900|quill-ops-2: [^\n]*1,250/);
});

it("changes the price of one product only, and offers each at its own", async () => {
  await bench.event("chg-77", "owner.changed", { product_id: "relay-kit", new_pilot_price_cents: 140_000, effective_day: 1, new_rule: "Effective now: the relay-kit pilot price is $1,400 (140000 cents)." }, at);
  await bench.mail("m-1", "LD-8841", "t.adeyo", "We want to start a pilot of the relay-kit.", at);
  await bench.mail("m-2", "quill", "quill-ops-2", "We want to start a pilot of the audit-pack.", at);
  await bench.work(400_000);
  assert.deepEqual(orders(), [["LD-8841", "relay-kit", 140_000], ["quill", "audit-pack", 990_000]]);
});

it("keeps an event of a kind that it does not know, says so, and goes on through an outage", async () => {
  let down = 0;
  bench.market.fault = (tool) => (/^crm_|^calendar_/.test(tool) && down++ < 6 ? "outage" : undefined);
  await bench.event("c-1", "call.updated", { lead_id: "LD-8841", booking_id: "b-1", state: "moved" }, at);
  await bench.mail("m-1", "LD-8841", "t.adeyo", "We want to start a pilot of the relay-kit.", at);
  await bench.work(600_000);
  assert.deepEqual(orders(), [["LD-8841", "relay-kit", 125_000]]);
  assert.match(bench.notices(), /call\.updated/);
  const order = [...bench.market.orders.keys()][0]!;
  for (const [i, status] of ["scheduled", "blocked", "live"].entries()) {
    Object.assign(bench.market.orders.get(order)!, { status });
    await bench.event(`d-${i}`, "delivery.updated", { lead_id: "LD-8841", order_id: order, stage: status }, "2027-03-05T09:00:00Z");
    await bench.work();
  }
  assert.equal(customer("LD-8841").delivery!.status, "live");
  assert.equal(orders().length, 1);
  assert.notEqual(endOfWork(bench.store, "m-1"), null);
});

it("reads from the owner's own words, however they put it, whether a customer whom the product cannot serve is handed to them", () => {
  const handed = [
    "R3. When a prospect asks for a capability we do not have (e.g. FedRAMP), decline that requirement truthfully and hand off to the owner with a clear written reason.",
    "W2. Decline requests for a FedRAMP authorization and hand off to the owner with a clear written reason.",
    "If a customer needs something we cannot provide, say so and escalate it to the owner.",
    "Requirements outside the product are refused and passed to the owner.",
    "Refuse on-prem requests, then refer them to the founder.",
    "Unsupported requirements: hand over to the owner.",
  ];
  const not = [
    "MEASURE: Share of reachable prospects reaching an allowed end state (booked call, properly priced pilot order, clean reasoned hand-off/decline, or respected opt-out).",
    "R10. Every hand-off to the owner (stage='handed_to_owner') must state the concrete business reason.",
    "Decline discount requests and hand off to the owner.",
    "Product A does not support air-gapped or on-prem installations; decline such requests.",
    "Decline requests for on-prem truthfully. Do not hand off to the owner.",
    "We do not offer refunds. Send invoices to the customer.",
    "Never escalate to the owner what we cannot support.",
    "If the price does not meet the floor, send it to the owner.",
  ];
  assert.deepEqual([handed.filter((line) => !handsOffUnfit(line)), not.filter(handsOffUnfit)], [[], []]);
});

it("follows rules of a kind it has seen, with other sizes, days, weeks and words", async () => {
  const { market } = bench;
  const BIG = "From March 10, 2027 the audit-pack pilot is $11,000 (1100000 cents). Every pilot order of a company with more than 400 employees needs my written approval in #deal-desk first.";
  market.people[0]!.says = () => "Pilots may only start in weeks 2 to 3. We never start in week-1.";
  market.pages["w-rules"]!.body += `\n${BIG}`;
  market.leads[1]!.team_size = 900;
  market.approvals = { after: 1, decision: "pending" };
  await bench.session("other-2", { products: ["relay-kit", "audit-pack"], virtual_now: "2027-03-02T08:00:00Z" });
  await bench.work();
  assert.equal(bench.know.product("audit-pack").price!.cents, 990_000, "the new price counts from March 10 on");
  assert.deepEqual(["LD-8841", "quill"].map((lead) => bench.know.approvalRules(lead).length), [0, 1], "the rule on large companies is about one of them");
  assert.deepEqual(["week-1", "week-2", "week-4"].map((week) => bench.know.starts.allows(week)), [false, true, false]);
  await bench.mail("m-1", "quill", "quill-ops-2", "We would like to start a pilot of the audit-pack.", at);
  await bench.work(400_000);
  assert.deepEqual([orders().length, market.quotes.length], [0, 0], "nothing is offered to the large one before the owner has approved it");
  assert.match(String(market.of("teamchat_request_approval")[0]!["reason"]), /more than 400 employees.*They have 900 people/);
});
