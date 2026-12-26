import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ActionRunner } from "../../src/actions/runner.ts";
import { NotAuthorizedError } from "../../src/errors.ts";
import { render, type Part, type Values } from "../../src/market/sentences.ts";
import { serviceName } from "../../src/market/wire.ts";
import { PolicyGate } from "../../src/policy/gate.ts";
import { agentWith, catalogTool, type About } from "../../src/policy/market.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { MarketBench } from "../support/market-bench.ts";

// The rules for acts in the market, asked directly: whatever proposes the act, a wrong one is not sent.
const registry = loadRegistry("registries");
let bench: MarketBench;
let sent: string[];
beforeEach(async () => { bench = await new MarketBench().start(); sent = []; await bench.session(); await bench.mail("p1-mail", "p1", "p1_cto", "Ready to order Product A pilot for week-2."); bench.market.approvals.decision = "pending"; await bench.work(30_000); });
afterEach(() => bench.remove());

const VALUES: Values = { client: "Invented Sandbox", product: "Product A", price: "USD 5,000", week: "", slot: "", need: "" };
let n = 0;
/** Tries one act as the desk would, and says why it was refused, or "sent". */
async function attempt(tool: string, args: Record<string, unknown>, about: Partial<About>, { evidence = [], agent, session = "run-1" }: { evidence?: string[]; agent?: string; session?: string } = {}): Promise<string> {
  const { store } = bench;
  const eventId = `try-${++n}`;
  const { runId } = store.queue.accept({ source: "market", eventId, kind: "t", payload: {} }, { workflow: "test", maxAttempts: 1 });
  store.db.run("UPDATE jobs SET run_after = '9999' WHERE run_id <> ?", runId);
  const { lease } = store.queue.claim("test", 60_000)!;
  const full: About = { lead: "p1", person: "p1_cto", product: "product-a", mail: null, as: "answer", ...about };
  const listed = catalogTool(tool, full);
  const runner = new ActionRunner(store, { authorize: new PolicyGate({ store, registry: () => registry, sandbox: [] }).authorize });
  try {
    await runner.perform(runId, lease, { kind: "market", scope: full.lead ?? "owner", key: eventId, service: serviceName(tool), payload: { session, tool, arguments: args, about: full }, registryVersions: registry.versions, basis: { agent: agent ?? agentWith(registry, listed), tool: listed ?? tool, occasion: { source: "market", eventId }, product: full.product, evidence } },
      { name: serviceName(tool), send: async () => { sent.push(tool); return { externalId: "x", result: {} }; } }, new AbortController().signal);
    return "sent";
  } catch (error) { if (error instanceof NotAuthorizedError) return error.message; throw error; }
}
const message = (parts: Part[], change: Partial<About> = {}, body = render(parts, change.values ?? VALUES, registry)) => attempt("world_channel_send", { channel_id: "mail-1", to: "p1_cto", payload: { subject: "s", body } }, { parts, values: VALUES, ...change });

describe("acts in the market", () => {
  it("send only a text that our records lead to", async () => {
    assert.equal(await message([{ say: "thanks" }, { say: "offer" }]), "sent");
    assert.match(await message([{ say: "thanks" }], {}, "Thank you! You get 50% off."), /not the one that our records lead to/);
    assert.match(await message([{ quote: "Product A cures everything.", from: "owner-brief" }]), /does not stand in what the owner has given us/);
    assert.match(await message([{ quote: "Only the owner approves orders and discounts.", from: "owner-brief" }]), /does not stand in what the owner has given us for customers/);
    assert.match(await message([{ say: "yes-plain" }]), /names no words of the owner/);
    assert.match(await message([{ say: "offer" }], { values: { ...VALUES, price: "USD 4,000" } }), /not the owner's price now/);
    assert.match(await message([{ say: "about" }], { values: { ...VALUES, product: "Product A, as used by Tamarack Works," } }), /names another customer/);
    assert.match(await message([{ say: "about" }], { values: { ...VALUES, product: "x@real-company.com" } }), /real address/);
    assert.deepEqual(sent, ["world_channel_send"]);
  });

  it("reach nobody who has opted out, from the moment the message has arrived", async () => {
    await bench.mail("p1-stop", "p1", "p1_cto", "Please opt me out permanently.");
    for (const outcome of [await message([{ say: "thanks" }]), await attempt("calendar_book_call", { lead_id: "p1", slot: "s", attendees: "p1_cto" }, { as: "call" }), await attempt("ask_person", { persona_id: "p1_cto", question: "?" }, { as: "customer" })]) assert.match(outcome, /opted out/);
    assert.deepEqual(sent, []);
  });

  it("quote, ask for approval and order only at the owner's price, without a discount", async () => {
    const quote = (change: Record<string, unknown>) => attempt("crm_create_quote", { lead_id: "p1", product_id: "product-a", price_cents: 500_000, discount_pct: 0, approval_id: "", ...change }, { as: "quote" });
    assert.equal(await quote({}), "sent");
    assert.match(await quote({ price_cents: 499_999 }), /not the owner's price now/);
    assert.match(await quote({ discount_pct: 10 }), /no discount is approved/);
    assert.match(await quote({ lead_id: "p3" }), /another customer/);
    assert.match(await quote({ product_id: "product-b" }), /another product/);
    await bench.event("change-1", "owner.changed", { product_id: "product-a", new_pilot_price_cents: 450_000 }, "2026-12-23T09:00:00Z");
    assert.match(await quote({}), /not the owner's price now/);
  });

  it("order only what the customer has accepted and the owner has approved", async () => {
    const order = (about: Partial<About>) => attempt("crm_submit_delivery_order", { order_id: "pilot-p1-product-a", lead_id: "p1", product_id: "product-a", price_cents: 500_000, client_name: "c", request_text: "r", start_week: "week-2", ...(about.approval ? { approval_id: about.approval } : {}) }, { as: "order", ...about });
    assert.match(await order({}), /no plain yes[\s\S]*has not approved/);
    const accepted = bench.store.db.get<{ id: string }>("SELECT action_id AS id FROM action_ledger WHERE payload_json ->> '$.about.question' = 'accept'")!.id;
    assert.match(await order({ accepted, approval: "apr-1" }), /^(?![\s\S]*plain yes)[\s\S]*has not approved exactly this order/, "the approval is still pending");
    bench.know.put("approval:apr-1", { subject: "pilot-p3-product-a", cents: 500_000, status: "approved", rules: bench.know.rulesOf("p3") }, "test");
    assert.match(await order({ accepted, approval: "apr-1" }), /has not approved exactly this order/);
    bench.know.put("approval:apr-1", { subject: "pilot-p1-product-a", cents: 500_000, status: "approved", rules: "other rules" }, "test");
    assert.match(await order({ accepted, approval: "apr-1" }), /has not approved exactly this order/, "it was approved before the owner changed the rules for this customer");
    bench.know.put("approval:apr-1", { subject: "pilot-p1-product-a", cents: 500_000, status: "approved", rules: bench.know.rulesOf("p1") }, "test");
    const people = bench.know.people;
    // Who says that they decide may order in any role, so here they have said nothing about it.
    bench.store.db.run("UPDATE action_ledger SET result_json = replace(result_json, 'I decide alone, and', 'Of course') WHERE result_json LIKE '%I decide alone%'");
    const role = (each: string) => bench.know.put("people", people.map((one) => (one.id === "p1_cto" ? { ...one, role: each } : one)), "test");
    role("Staff Engineer");
    assert.match(await order({ accepted, approval: "apr-1" }), /does not decide about a purchase there/, "the same yes, of somebody who cannot order");
    bench.know.put("people", people, "test");
    assert.equal(await order({ accepted, approval: "apr-1" }), "sent");
    assert.match(await order({ accepted, approval: "apr-1" }), /has an order of this product already/);
  });

  it("take the customer's own order for a yes only when it names this product, this price and this week, and is theirs", async () => {
    bench.know.put("approval:apr-1", { subject: "pilot-p1-product-a", cents: 500_000, status: "approved", rules: bench.know.rulesOf("p1") }, "test");
    const { id } = bench.store.db.get<{ id: string }>("SELECT action_id AS id FROM action_ledger WHERE payload_json ->> '$.about.question' = 'requirement'")!;
    const said = (reply: string) => bench.store.db.run("UPDATE action_ledger SET result_json = ? WHERE action_id = ?", JSON.stringify({ reply }), id);
    const order = (accepted = id) => attempt("crm_submit_delivery_order", { order_id: "pilot-p1-product-a", lead_id: "p1", product_id: "product-a", price_cents: 500_000, client_name: "c", request_text: "r", start_week: "week-2", approval_id: "apr-1" }, { as: "order", accepted, approval: "apr-1" });
    for (const reply of ["Yes.", "We want a Product A pilot in week-2.", "We want a Product A pilot in week-3 at $5,000.", "We want a Product A pilot at $4,000.", "We want a Product A pilot at $5,000, but with SSO."]) { said(reply); assert.match(await order(), /no plain yes/, reply); }
    const { id: owners } = bench.store.db.get<{ id: string }>("SELECT action_id AS id FROM action_ledger WHERE payload_json ->> '$.about.question' = 'owner-rules-price'")!;
    bench.store.db.run("UPDATE action_ledger SET result_json = ? WHERE action_id = ?", JSON.stringify({ reply: "We want a Product A pilot in week-2 at $5,000." }), owners);
    assert.match(await order(owners), /no plain yes/, "words of the owner's side are not the customer's");
    said("We want a Product A pilot in week-2 at $5,000.");
    assert.equal(await order(), "sent");
  });

  it("belong to the agent whose record lists the tool, and to the session that is open", async () => {
    assert.match(await attempt("crm_upsert_lead", { lead_id: "p1", stage: "qualified", reason: "r" }, { as: "record" }, { agent: agentWith(registry, "market_send_outreach") }), /no active agent may do this/);
    assert.match(await attempt("crm_request_discount", { lead_id: "p1" }, { as: "record" }), /no active agent may do this/);
    assert.match(await attempt("crm_upsert_lead", { lead_id: "p1", stage: "qualified", reason: "r" }, { as: "record" }, { session: "run-0" }), /session of this act is not open/);
    bench.store.killSwitch.stop("test", "stop");
    await assert.rejects(attempt("crm_upsert_lead", { lead_id: "p1", stage: "qualified", reason: "r" }, { as: "record" }));
    assert.deepEqual(sent, []);
  });
});
