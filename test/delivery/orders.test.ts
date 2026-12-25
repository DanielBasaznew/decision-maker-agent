import assert from "node:assert/strict";
import type { Act } from "../../src/policy/conditions.ts";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AUDIT, DeliveryBench, DOCUMENT, HARNESS } from "../support/delivery-bench.ts";
import { call } from "../support/agent-bench.ts";
import { reply } from "../support/sales-bench.ts";

const TEAM = "alder-works";
const OTHER = "birch-hut";
let bench: DeliveryBench;
beforeEach(async () => { bench = await new DeliveryBench().open(); });
afterEach(() => bench.shut());

const desk = () => bench.operator().desk;
const states = () => bench.orders().map(({ state }) => state);

describe("an accepted offer for the first product", () => {
  it("is ordered from the harness once the owner approves exactly that order, and is followed until it is delivered", async () => {
    const event = bench.accepts(TEAM);
    await bench.work();
    const [request, ...more] = desk().requests();
    assert.deepEqual([more, bench.harness.submissions, states()], [[], 0, []]);
    assert.deepEqual([request!.proposal.kind, request!.proposal.service, request!.their_message], ["pilot_order", "factory-contract-v1", "We accept the offer as stated. The pilot should cover our refund tool."]);
    const order = request!.proposal.payload as { customer: string; work: string; price: object; requirements: object[] };
    assert.deepEqual([order.customer, order.work, order.price, order.requirements.length > 5], [TEAM, "our refund tool", { currency: "USD", amount: 1_500 }, true]);
    await bench.approve();
    const [row] = bench.orders();
    assert.deepEqual([row!.state, row!.external_id, row!.business_key], ["succeeded", row!.action_id, `submit_pilot_order ${event.source}/${event.eventId} ${HARNESS}`]);
    const built = bench.harness.orders.get(row!.action_id)!;
    assert.match(built.request_text, /in their own words:\nour refund tool\n/);
    assert.equal(bench.state(row!.action_id), "accepted");
    assert.doesNotMatch(JSON.stringify([bench.store.db.all("SELECT * FROM action_ledger"), bench.store.db.all("SELECT * FROM deliveries")]), /invented-(?:factory|app)-token/, "the access to the world stays out of our records");

    bench.harness.move(row!.action_id, "building");
    await bench.later(7);
    assert.equal(bench.state(row!.action_id), "in_progress");
    bench.harness.move(row!.action_id, "live");
    await bench.later(24 * 4);
    await bench.approve();
    assert.deepEqual(bench.store.deliveries.history(row!.action_id).map(({ state, stage }) => [state, stage]), [["accepted", null], ["accepted", "queued"], ["in_progress", "building"], ["delivered", "live"]]);
    assert.deepEqual(bench.sent(TEAM).map(({ text }) => text), ["Your pilot order has been confirmed. We will notify you when delivery is complete or if there is a problem.", "Your order is delivered. Please tell us whether it is what you expected."]);
    const asked = bench.harness.statusCalls;
    await bench.later(24 * 30);
    assert.deepEqual([bench.harness.statusCalls, bench.harness.submissions, bench.sent(TEAM).length], [asked, 1, 2], "what is over is left alone");
  });

  it("that the owner rejects is not placed, and is not proposed again", async () => {
    bench.accepts(TEAM);
    await bench.work();
    bench.owner.reject(desk(), desk().requests()[0]!, "Not this customer.");
    await bench.work();
    await bench.later(48);
    assert.deepEqual([bench.harness.submissions, bench.orders(), desk().requests()], [0, [], []]);
    assert.match(bench.answers.join(), /the owner has rejected exactly this proposal/);
  });

  it("waits while the only place is taken, whatever the owner has approved, and goes on when it is free", async () => {
    bench.accepts(TEAM);
    await bench.work();
    await bench.approve();
    bench.accepts(OTHER);
    await bench.work();
    assert.deepEqual(desk().requests().filter(({ proposal }) => proposal.kind === "pilot_order"), [], "the owner is not asked for something that cannot happen");
    assert.equal(desk().status().waiting_for[`capacity:${HARNESS}`], 1);
    assert.equal(desk().notices().length > 0, true);
    bench.owner.send(desk(), "close_pilot", { action: bench.orders()[0]!.action_id, reason: "finished" });
    await bench.work();
    await bench.approve();
    assert.deepEqual([states(), bench.harness.orders.size], [["succeeded", "succeeded"], 2]);
  });

  it("that changes after the approval is not sent: the owner is asked about the new content", async () => {
    const event = bench.accepts(TEAM);
    await bench.work();
    const old = desk().requests()[0]!;
    const spec = bench.scenario.memory.agreement(TEAM, HARNESS)!.specification;
    bench.owner.approve(desk(), old);
    bench.scenario.memory.write({ kind: "pilot_specification", key: spec.key, value: { ...spec.value, scope: "something else" }, source: { event }, confidence: "confirmed", replaces: spec.id }, { by: "conversation", prospect: TEAM });
    bench.willOrder();
    await bench.work();
    assert.equal(bench.harness.submissions, 0);
    const now = desk().requests();
    assert.deepEqual(now.map(({ proposal }) => (proposal.payload as { work: string }).work), ["something else"]);
    assert.notEqual(now[0]!.proposal_sha256, old.proposal_sha256);
    assert.equal(bench.owner.approve(desk(), old).result, "refused", "an old answer is no answer to the new question");
    await bench.approve();
    assert.deepEqual([bench.harness.submissions, bench.orders().length], [1, 1]);
  });

  it("that the customer puts in doubt is not sent, although the owner has approved it, until they accept again", async () => {
    bench.accepts(TEAM);
    await bench.work();
    const [request] = desk().requests();
    bench.scenario.reply("Please wait, we have second thoughts.", "ada", TEAM);
    assert.deepEqual(desk().requests()[0]!.later_messages, ["Please wait, we have second thoughts."]);
    bench.owner.approve(desk(), request!);
    await bench.work();
    assert.deepEqual([bench.harness.submissions, bench.orders().filter(({ state }) => state === "succeeded").length], [0, 0]);
    assert.match(desk().deliveries().cannot_be_ordered_now[0]!.why, /puts it in doubt \("please wait"\)/);
    bench.scenario.reply("All good. We accept the offer as stated.", "ada", TEAM);
    bench.willOrder();
    await bench.work();
    await bench.approve();
    assert.deepEqual([bench.harness.submissions, bench.orders().length], [1, 1]);
  });

  it("is not started while the harness is not connected or something is missing, and the owner sees why", async () => {
    bench.access = () => null;
    bench.accepts(TEAM);
    await bench.work();
    assert.deepEqual([bench.store.db.all("SELECT 1 FROM agent_runs WHERE agent_id = 'pilot'"), desk().requests()], [[], []]);
    assert.match(desk().deliveries().cannot_be_ordered_now[0]!.why, /not connected: .*only Sim Hours issues/);
    bench.access = () => ({ ...bench.harness.access, world: { ...bench.harness.access.world, expires_at: "2020-01-01T00:00:00Z" } });
    assert.match(desk().deliveries().cannot_be_ordered_now[0]!.why, /expired/);
    bench.access = () => ({ ...bench.harness.access, url: "https://harness.example.com" });
    assert.match(desk().deliveries().cannot_be_ordered_now[0]!.why, /only be reached on this machine/);
    bench.access = () => bench.harness.access;
    await bench.work();
    assert.equal(desk().requests().length, 1);
  });
});

describe("no order is placed twice", () => {
  const placed = async () => { bench.accepts(TEAM); await bench.work(); bench.owner.approve(desk(), desk().requests()[0]!); };
  const once = () => { assert.deepEqual([bench.harness.orders.size, bench.harness.retired, states()], [1, [], ["succeeded"]]); };

  it("when the answer of the harness is lost: it is asked, and nothing is sent again", async () => {
    await placed();
    bench.harness.troubles = ["after"];
    await bench.work();
    await bench.wait(1);
    once();
    assert.equal(bench.harness.submissions, 1);
  });

  for (const trouble of ["hang", "error"] as const) it(`when the harness ${trouble === "hang" ? "has the order and never answers" : "answers with an error"}`, async () => {
    await placed();
    bench.harness.troubles = [trouble];
    await bench.work();
    await bench.wait(1);
    if (trouble === "error") {
      for (let i = 0; i < 3; i++) await bench.wait(7);
      assert.deepEqual([bench.harness.submissions, states()], [0, ["needs_owner"]]);
      bench.owner.send(desk(), "settle", { action: bench.orders()[0]!.action_id, result: "did_not_happen" });
      await bench.work();
    }
    once();
    assert.equal(bench.harness.submissions, 1);
  });

  it("when the owner has looked at the harness and says how it is", async () => {
    await placed();
    bench.harness.troubles = ["after"];
    bench.harness.onOrder = () => { void bench.harness.stop(); };
    await bench.work();
    const order = bench.orders()[0]!.action_id;
    assert.equal(bench.owner.send(desk(), "settle", { action: order, result: "happened", external_id: order }).result, "done");
    bench.harness.onOrder = () => {};
    await bench.harness.start();
    await bench.wait(5);
    once();
    assert.deepEqual([bench.harness.submissions, bench.state(order)], [1, "accepted"]);
  });

  for (const arrives of [false, true]) it(`when the request ${arrives ? "comes late, after everybody thought it was lost" : "was lost"}: the owner decides whether it is sent again, and it stays one order`, async () => {
    await placed();
    bench.harness.troubles = ["late"];
    await bench.work();
    await bench.wait(1);
    assert.deepEqual([bench.harness.submissions, states()], [0, ["uncertain"]]);
    for (let i = 0; i < 6; i++) await bench.wait(11);
    assert.deepEqual([bench.harness.submissions, states()], [0, ["needs_owner"]], "unknown to the harness is no proof, so nothing is sent again");
    const [unclear] = desk().status().unclear;
    assert.match(unclear!.why!, /does not prove that it never arrives/);
    assert.equal(bench.owner.send(desk(), "settle", { action: unclear!.action, result: "did_not_happen" }).result, "done");
    if (arrives) bench.harness.arrive();
    await bench.work();
    once();
    assert.equal(bench.harness.submissions, arrives ? 2 : 1);
    bench.harness.arrive();
    once();
  });

  it("when the harness is away for hours: the run fails, the order is looked up later, and it exists once", async () => {
    await placed();
    bench.harness.troubles = ["after"];
    bench.harness.onOrder = () => { void bench.harness.stop(); };
    await bench.work();
    for (let i = 0; i < 6; i++) await bench.wait(5);
    assert.deepEqual([states(), desk().pipeline().plan.owner_has_to_look.some(({ why }) => /nobody knows yet whether order/.test(why))], [["uncertain"], true]);
    bench.harness.onOrder = () => {};
    await bench.harness.start();
    await bench.wait(11);
    once();
    assert.equal(bench.harness.submissions, 1);
    assert.equal(bench.state(bench.orders()[0]!.action_id), "accepted");
  });

  it("when the harness was never reached: the owner lets the run go on, and one order arrives", async () => {
    await placed();
    await bench.harness.stop();
    await bench.work();
    for (let i = 0; i < 6; i++) await bench.wait(5);
    assert.deepEqual(states(), ["pending"], "certainly not placed");
    const [failed] = desk().status().failed;
    await bench.harness.start();
    assert.equal(bench.owner.send(desk(), "continue_run", { run: failed!.run, reason: "the harness is back" }).result, "done");
    await bench.work();
    once();
  });

  it("when the approval is replayed, the program restarts, or the agent asks again", async () => {
    bench.accepts(TEAM);
    await bench.work();
    const request = desk().requests()[0]!;
    const yes = bench.owner.command("approve", { approval: request.approval, proposal: request.proposal_sha256, reason: "ok" });
    assert.deepEqual([desk().receive(yes).result, desk().receive(yes).result], ["done", "repeated"]);
    await bench.work();
    assert.equal(desk().receive(yes).result, "repeated");
    bench.scenario.reopen();
    bench.willOrder();
    bench.assign("pilot", { prospect: TEAM });
    await bench.work();
    once();
    assert.equal(bench.harness.submissions, 1);
  });

  it("when the customer accepts again: the answer does not say that nothing is ordered yet", async () => {
    await placed();
    await bench.work();
    const before = bench.sent(TEAM).length;
    bench.will("conversation", [reply("{{SAY-accepted}}")], [reply("{{SAY-thanks}}")]);
    await bench.writes(TEAM, "We accept the offer as stated.");
    await bench.approve();
    assert.match(bench.answers.join(), /their order is placed already; answer what they wrote without it/);
    assert.deepEqual([bench.sent(TEAM).slice(before).filter(({ text }) => /Nothing is ordered yet/.test(text)), bench.harness.submissions], [[], 1]);
  });

  it("when the customer accepts again: a second agreement is refused while the first pilot is open", async () => {
    await placed();
    await bench.work();
    // As if something had recorded the second yes as a new agreement after all.
    const old = bench.scenario.memory.agreement(TEAM, HARNESS)!.specification;
    const { source } = bench.scenario.reply("We accept the offer as stated.", "ada", TEAM);
    bench.scenario.memory.write({ kind: "pilot_specification", key: old.key, value: old.value, source, confidence: "confirmed", replaces: old.id }, { by: "conversation", prospect: TEAM });
    bench.change((data) => { data.products.find(({ id }) => id === HARNESS)!.capacity.concurrent_pilots = 5; });
    bench.willOrder();
    await bench.work();
    assert.match(bench.answers.join(), /has an open pilot of delivery-harness already/);
    assert.deepEqual([desk().requests().filter(({ proposal }) => proposal.kind === "pilot_order"), bench.harness.submissions], [[], 1]);
  });
});

describe("an order that the owner completes", () => {
  const ordered = async () => { bench.accepts(TEAM, AUDIT, "We accept the offer as stated. The audit should cover our refund tool."); await bench.work(); await bench.approve(); return bench.orders()[0]!.action_id; };
  const send = (name: Parameters<typeof bench.command>[0], args: object) => bench.owner.send(desk(), name, args as never);
  const review = () => desk().deliveries().reviews[0]!;

  it("uses the same agent and gate, asks the customer for the document, and is delivered only with the report that the owner has read", async () => {
    bench.will("pilot", [call("read_pilot_spec"), call("submit_pilot_order", { product: AUDIT })]);
    const order = await ordered();
    assert.deepEqual([bench.state(order), bench.orders()[0]!.service, bench.harness.submissions], ["needs_documents", "manual-owner-review", 0]);
    await bench.approve();
    assert.match(bench.sent(TEAM).at(-1)!.text, /^Your audit is ordered\. Please send us the OpenAPI description/);

    assert.equal(send("add_document", { order, name: "tickets.json", document: DOCUMENT }).result, "done");
    const first = review().report_sha256!;
    assert.match(review().report!, /\*\*Recommendation: not ready\.\*\*[^]*OA-07[^]*## Proposed: our advice[^]*OA-02[^]*What this report does not say/);
    await bench.work();
    assert.equal(bench.state(order), "owner_review");
    assert.ok(desk().pipeline().plan.owner_has_to_look.some(({ why }) => /report for order .* waits for the owner/.test(why)));
    // A better document replaces the report, so a release of the old one is refused.
    assert.equal(send("add_document", { order, name: "tickets.json", document: { ...DOCUMENT, paths: {} } }).result, "done");
    assert.match(send("release_report", { order, report: first, reason: "fine" }).note, /not the report that is waiting now/);
    assert.equal(send("release_report", { order, report: review().report_sha256, reason: "fine" }).result, "done");
    bench.scenario.reply("Here it is.", "ada", TEAM);
    await bench.later(1);
    await bench.approve();
    const row = bench.store.deliveries.get(order)!;
    assert.deepEqual([row.state, row.release], ["delivered", review().report_sha256]);
    assert.equal(bench.sent(TEAM).at(-1)!.text, "Your order is delivered. Please tell us whether it is what you expected.");
    assert.match(send("release_report", { order, report: row.release, reason: "again" }).note, /delivered already/);
    assert.match(send("add_document", { order, name: "late.json", document: DOCUMENT }).note, /delivered already/);
  });

  it("refuses what is no OpenAPI description and an unknown order, takes several documents, and can be declined", async () => {
    const order = await ordered();
    assert.match(send("add_document", { order, name: "x", document: { hello: 1 } }).note, /not an OpenAPI 3\.x document/);
    assert.match(send("release_report", { order, report: "0".repeat(64), reason: "x" }).note, /not the report/);
    for (const name of ["a", "b", "a"]) assert.equal(send("add_document", { order, name, document: DOCUMENT }).result, "done");
    assert.deepEqual(review().documents.map(({ name }) => name), ["b", "a"]);
    assert.ok(review().report!.includes(bench.scenario.registry.product(AUDIT).pricing.pilot.includes), "the owner sees how much is included");
    assert.match(send("decline_order", { order: "other", reason: "x" }).note, /there is no order other/);
    assert.equal(send("decline_order", { order, reason: "They cannot share it." }).result, "done");
    await bench.work();
    assert.equal(bench.state(order), "failed");
    assert.ok(desk().pipeline().plan.owner_has_to_look.some(({ why }) => /delivery of order .* failed/.test(why)));
  });

  it("takes no document with a credential, and no more documents than the price covers", async () => {
    const order = await ordered();
    const secret = `ghp_${"a1B2".repeat(9)}`;
    const refused = send("add_document", { order, name: "leaky.json", document: { ...DOCUMENT, "x-token": secret } });
    assert.match(refused.note, /leaky\.json seems to hold a credential at #\/x-token\. It was not stored/);
    assert.ok(!JSON.stringify([refused, review(), bench.store.db.all("SELECT * FROM owner_commands")]).includes(secret), "it is written down nowhere");
    for (const name of ["a", "b", "c", "a"]) assert.equal(send("add_document", { order, name, document: DOCUMENT }).result, "done");
    assert.match(send("add_document", { order, name: "d", document: DOCUMENT }).note, /covers 3 document\(s\), and this would be number 4/);
    assert.equal(review().documents.length, 3);
  });

  it("is forgotten with the customer: neither the document nor the report nor the order stays in the queue", async () => {
    const order = await ordered();
    send("add_document", { order, name: "a", document: DOCUMENT });
    bench.scenario.memory.forget({ prospect: TEAM }, "owner", "event test/forget");
    const row = bench.store.reviews.get(order)!;
    assert.deepEqual([row.order_json, row.documents_json, row.report], [null, null, null]);
    assert.match(send("add_document", { order, name: "b", document: DOCUMENT }).note, /asked us to forget/);
  });
});

describe("following an order", () => {
  it("goes on after questions without an answer, and stops while the kill switch is on", async () => {
    bench.accepts(TEAM);
    await bench.work();
    await bench.approve();
    const order = bench.orders()[0]!.action_id;
    await bench.harness.stop();
    await bench.later(7);
    assert.match(bench.store.deliveries.get(order)!.problem!, /cannot be reached|no answer from the harness/);
    assert.equal(bench.state(order), "accepted");
    await bench.harness.start();
    bench.harness.move(order, "building");
    bench.owner.send(desk(), "stop", { reason: "test" });
    const asked = bench.harness.statusCalls;
    await bench.later(24);
    assert.equal(bench.harness.statusCalls, asked);
    bench.owner.send(desk(), "resume", { stop: bench.store.killSwitch.ownerStop()!.id, reason: "test" });
    await bench.work();
    assert.deepEqual([bench.state(order), bench.store.deliveries.get(order)!.problem], ["in_progress", null]);
  });
});

describe("what a customer hears about their order", () => {
  const news = () => bench.sent(TEAM).filter(({ tool }) => tool === "send_status_update").map(({ text }) => text);
  const ordered = async () => { bench.accepts(TEAM); await bench.work(); await bench.approve(); await bench.approve(); return bench.orders()[0]!.action_id; };

  it("is its confirmation and its delivery, each once and at once, although we have just written to them", async () => {
    const order = await ordered();
    assert.deepEqual(news(), ["Your pilot order has been confirmed. We will notify you when delivery is complete or if there is a problem."]);
    bench.scenario.send("Thank you, noted.", "ada", TEAM);
    for (const state of ["building", "testing", "live"] as const) { bench.harness.move(order, state); await bench.later(7); }
    await bench.later(24);
    bench.scenario.reopen();
    await bench.later(24);
    assert.deepEqual(news().slice(1), ["Your order is delivered. Please tell us whether it is what you expected."]);
  });

  it("names a problem only after the owner was told about it", async () => {
    const order = await ordered();
    bench.harness.move(order, "failed");
    await bench.later(7);
    assert.match(news().at(-1)!, /^There is a problem with your order, and I have reported it to the owner\./);
    assert.deepEqual(desk().reported().map(({ kind, prospect }) => [kind, prospect]), [["delivery_failed", TEAM]]);
    // The same words without our report to the owner.
    bench.store.db.run("DELETE FROM owner_notices");
    const row = bench.store.db.get<{ run_id: string; payload_json: string; basis_json: string; action_id: string }>("SELECT * FROM action_ledger WHERE basis_json LIKE '%:failed%'")!;
    const { outcome, findings } = bench.judge({ id: row.action_id, kind: "message", runId: row.run_id, scope: TEAM, service: "delivery", payload: JSON.parse(row.payload_json), basis: JSON.parse(row.basis_json) });
    assert.deepEqual([outcome, findings[0]!.explanation], ["deny", "SAY-order-problem says that the owner has our report, and there is none"]);
  });

  it("is nothing after an opt-out, and nothing that an agent makes up", async () => {
    const order = await ordered();
    bench.scenario.memory.optOut(TEAM, null, "mail/stop", "conversation");
    bench.harness.move(order, "live");
    await bench.later(7);
    assert.deepEqual([bench.state(order), news().length, bench.count("agent_runs", "run_id IN (SELECT run_id FROM runs JOIN inbound_events e ON e.id = event WHERE event_id LIKE 'order_status:%:delivered')")], ["delivered", 1, 0]);
    bench.will("pilot", [call("send_status_update")]);
    bench.assign("pilot", { prospect: TEAM });
    await bench.work();
    assert.match(bench.answers.join(), /not about the state of an order/);
  });

  it("does not open the contact limit for anything else: other words, another order, a repeat, or a reminder", async () => {
    const order = await ordered();
    bench.harness.move(order, "live");
    await bench.later(7);
    const row = bench.store.db.get<{ run_id: string; payload_json: string; basis_json: string; action_id: string }>("SELECT * FROM action_ledger WHERE basis_json LIKE '%:delivered%'")!;
    const [payload, basis] = [JSON.parse(row.payload_json) as { person: string; text: string }, JSON.parse(row.basis_json) as Act["basis"]];
    const act = (change: Partial<Act>): Act => ({ id: row.action_id, kind: "message", runId: row.run_id, scope: TEAM, service: "delivery", payload, basis, ...change });
    const limited = (judged: Act) => bench.judge(judged).findings.some(({ rule }) => rule === "RULE-07" || rule === "runtime");
    bench.scenario.send("An answer", "ada", TEAM);
    assert.equal(limited(act({})), false);
    assert.equal(limited(act({ payload: { ...payload, text: `${payload.text} Our audit is also worth a look.` } })), true, "a promotion beside it");
    assert.equal(limited(act({ basis: { ...basis, occasion: { source: "runtime", eventId: "order_status:none:delivered" } } })), true, "no such order");
    assert.equal(limited(bench.message("Is there more that you need?", { prospect: TEAM })), true, "a message that nobody asked for");
    bench.store.db.run("UPDATE action_ledger SET state = 'failed' WHERE action_id = ?", order);
    assert.equal(limited(act({})), true, "the order was never placed");
  });
});
