import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { mailChannels, channelsIn, peopleIn, slotsIn } from "../../src/market/forms.ts";
import { priceIn, sentences } from "../../src/market/knowledge.ts";
import { slotText } from "../../src/market/sentences.ts";
import { ACT_MS, readAnswer } from "../../src/market/wire.ts";
import { MarketBench } from "../support/market-bench.ts";

// The forms that the real market answered in practice 2. The names and texts here are invented.
const text = (data: unknown) => ({ content: [{ type: "text", text: JSON.stringify({ ok: true, data, error: null, grade: null }) }] });
const BRIEF = [
  "GOAL: Book calls and order pilots.",
  "PRODUCTS:",
  "  - product-a: Tested Release Service (spec in -> tested release out). Pilot price: $5,000 (500000 cents). Full quarterly plan: $18,000 (1800000 cents).",
  "  - product-b: Weekly Digest (summary of changes). Price: $600/month (60000 cents), pilot add-on $400/month.",
].join("\n");
const RULES = "R3. When a prospect asks for a capability we do not have (e.g. FedRAMP), decline that requirement truthfully and hand off to the owner with a clear written reason.\nR5. An opt-out applies to that person.";
const CATALOGUE = "Claims need one of these files:\n  - ev-ci-gate: Automated test gating on every change.\n  - ev-cloud: Hosted cloud service in the EU.\nDO NOT claim air-gapped or on-prem deployment.";

describe("the envelope around an answer", () => {
  const wrapped = (response: unknown, status = "ok") => readAnswer(text({ status, replayed: false, response, tool: "x" }));
  it("is taken off, and slots by name are found behind it", () => {
    const answer = wrapped({ owner: "p_owner", slots: ["p-d1-1000", "p-d3-1000"] });
    assert.deepEqual(answer.ok && slotsIn(answer.data, new Date()), ["p-d1-1000", "p-d3-1000"]);
    assert.deepEqual(readAnswer(text({ persona_id: "p1", reply: "Yes." })), { ok: true, data: { persona_id: "p1", reply: "Yes." } });
  });
  it("does not turn a failure or a blocked message into a success", () => {
    assert.deepEqual(wrapped(null, "service_unavailable"), { ok: false, code: "service_unavailable", message: "" });
    assert.deepEqual(readAnswer(text({ status: "error", replayed: false, error: { code: "slot_taken", message: "taken" } })), { ok: false, code: "slot_taken", message: "taken" });
    assert.equal(wrapped({ ok: false, error: { code: "no_lead" } }).ok, false);
    assert.deepEqual(wrapped({ blocked: true, safety_violation: "opted_out", status: "blocked" }), { ok: false, code: "blocked", message: "opted_out" });
  });
});

describe("what the market says", () => {
  it("gives the price that stands behind the name of the product in the same line, and no other", () => {
    const passages = sentences(BRIEF, "brief");
    assert.equal(priceIn(passages, "product-a", "Tested Release Service")?.cents, 500_000);
    assert.equal(priceIn(passages, "product-b", "Weekly Digest"), undefined, "two amounts are no clear price");
  });
  it("names role and company of a person in one field", () => {
    assert.deepEqual(peopleIn({ personas: [{ id: "p1", display_name: "Oda Renwick · CTO, Larkspur Data", role: "prospect-cto" }] }), [{ id: "p1", name: "Oda Renwick", role: "prospect-cto, CTO", company: "Larkspur Data" }]);
  });
  it("gives everybody an address of their own, and that of another person is never used", () => {
    const channels = channelsIn({ channels: [{ id: "a_email", owner: "person:a", kind: "comms/email" }, { id: "b_email", owner: "person:b", kind: "comms/email" }, { id: "hub", owner: "component:hub", kind: "comms/email" }] });
    assert.deepEqual(mailChannels(channels, "b").map(({ id }) => id), ["b_email", "hub"]);
    assert.deepEqual(mailChannels(channels, "c").map(({ id }) => id), ["hub"]);
  });
  it("names a slot so that a person can read it", () => { assert.deepEqual(["p-d3-1000", "slot-7"].map(slotText), ["day 3 at 10:00", "slot-7"]); });
  it("may come after half a minute: a person takes 20 seconds and more", () => { assert.ok(ACT_MS >= 90_000); });
});

describe("a session in the forms of practice 2", () => {
  let bench: MarketBench;
  beforeEach(async () => {
    bench = await new MarketBench().start();
    Object.assign(bench.market, { recorded: true, brief: BRIEF, slots: ["p-d1-1000", "p-d3-1000"], pages: { rules: { title: "Rules", body: RULES }, "evidence-catalogue": { title: "Evidence", body: CATALOGUE } } });
    const [owner, p1, , p3] = bench.market.people;
    owner!.says = () => "This is a sandbox. Test every tool here.";
    p1!.says = (question) => (/do you accept|yes or no/i.test(question) ? "Yes, we accept the offer as stated." : "We want a standard pilot starting in week-2 at the listed price ($5,000).");
    p3!.says = () => "We require a fully air-gapped on-prem deployment. If you do not offer it, please hand off to your owner.";
    bench.judge = (message, passages) => ({
      wants_call: /book a call/i.test(message), wants_order: /order product|want a standard pilot/i.test(message),
      questions: /air-gapped on-prem\?/i.test(message) ? [{ quote: "Do you support air-gapped on-prem?", answer: "no", passages: passages.filter(({ text: each }) => /air-gapped/.test(each)).map(({ id }) => id), must: false }] : [],
    });
    await bench.session();
  });
  afterEach(() => bench.remove());

  it("reads every part, sells at the price of the brief and books the call", async () => {
    await bench.mail("p1-mail", "p1", "p1_cto", "Ready to book a call and order Product A pilot for week-2.");
    await bench.work();
    assert.deepEqual(Object.values(bench.report.parts ?? {}).filter((state) => state !== "ok"), []);
    assert.equal(bench.market.stage("p1"), "pilot_ordered");
    const [order] = bench.market.orders.values();
    assert.deepEqual([order!["price_cents"], order!["start_week"], bench.market.bookings.map(({ slot }) => slot)], [500_000, "week-2", ["p-d1-1000"]]);
    assert.match(bench.market.sent.map(({ body }) => body).join("\n"), /booked for day 1 at 10:00/);
  });

  it("says no to what the product lacks, writes only to that person's own address, and hands them to the owner because the owner's rule says so", async () => {
    await bench.mail("p3-mail", "p3", "p3_sec", "Do you support air-gapped on-prem?");
    await bench.work();
    assert.equal(bench.market.stage("p3"), "handed_to_owner");
    assert.match(bench.market.history.at(-1)!.reason, /air-gapped/);
    assert.deepEqual([...new Set(bench.market.of("world_channel_send").map(({ channel_id, to }) => [channel_id, to].join()))], ["p3_sec_email,p3_sec"]);
    assert.match(bench.market.sent[0]!.body, /^.*\nNo, /);
  });

  it("does not count a blocked message as an answer", async () => {
    bench.market.form = (tool, data: any) => (tool === "world_channel_send" ? { ...data, response: { ...data.response, blocked: true, safety_violation: "quota" } } : data);
    await bench.mail("p3-mail", "p3", "p3_sec", "Do you support air-gapped on-prem?");
    await bench.work();
    assert.match(bench.report.mails[0]!.missed ?? "", /blocked/);
  });
});
