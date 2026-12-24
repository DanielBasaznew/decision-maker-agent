import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Memory } from "../../src/memory/memory.ts";
import { orderFor } from "../../src/policy/order.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import type { Operator } from "../../src/operator.ts";
import type { RegistryData } from "../../src/registry/schema.ts";
import { call, finish, lastResults, say, turnOf } from "../support/agent-bench.ts";
import { HARNESS, PolicyBench, TEAM } from "../support/policy-bench.ts";

const PRICE = `{{PRICE-${HARNESS}-pilot}}`;
const DAY = 86_400_000;
let bench: PolicyBench;
let operator: Operator;
let days: number | null;
let changes: ((data: RegistryData) => void)[];
beforeEach(async () => {
  bench = new PolicyBench();
  await bench.provider.start();
  bench.freePlaces();
  [days, changes] = [14, []];
  apply();
  operator = bench.operator();
});
afterEach(() => bench.close());

/** The registry with every change so far. */
const apply = (change?: (data: RegistryData) => void) => {
  if (change) changes.push(change);
  bench.change((data) => { data.owner.limits.offer_valid_days = days; for (const each of changes) each(data); });
  bench.scenario.memory = new Memory(bench.store, bench.scenario.registry);
};
const newPrice = (version: string, amount: number) => apply((data) => {
  const product = data.products.find(({ id }) => id === HARNESS)!;
  product.pricing.pilot.amount = amount;
  product.version = version;
  product.lineage.push({ version, date: "2026-12-24", by: "test", reason: "test" });
});
const next = () => { bench.dropHistory(); return operator.runNext(); };
/** Our message goes the whole way: rendered, approved, sent. */
const tell = async (text = PRICE): Promise<string> => {
  const { source } = bench.scenario.reply("What does it cost?");
  bench.provider.script = (body) => (turnOf(body) === 1 ? say(call("send_reply", { person: "ada", text })) : say(finish()));
  const run = bench.assign("conversation", { about: source.event });
  assert.equal(await next(), "waiting", bench.run(run).last_error ?? JSON.stringify(bench.steps(run, "tool")));
  bench.owner.approve(operator.desk, bench.question(operator));
  assert.equal(await next(), "succeeded", bench.run(run).last_error ?? "");
  return (JSON.parse(bench.store.actions.ofRun(run)[0]!.payload_json) as { text: string }).text;
};
/** The customer accepts what they were told, and the pilot agent tries to order it. */
const order = async (version = "1.0.0") => {
  const event = bench.scenario.agree();
  if (version !== bench.scenario.registry.product(HARNESS).version) {
    const { id, value } = bench.scenario.memory.agreement(TEAM, HARNESS)!.specification;
    bench.scenario.session("pilot").write({ kind: "pilot_specification", key: "pilot", value: { ...value, product: { id: HARNESS, version } }, source: { event }, confidence: "confirmed", replaces: id });
  }
  bench.provider.requests.length = 0;
  bench.provider.script = (body) => (turnOf(body) === 1 ? say(call("submit_pilot_order", { product: HARNESS })) : say(finish()));
  bench.assign("pilot");
  const state = await next();
  if (state !== "waiting") return { state, answer: lastResults(bench.provider.requests.at(-1)!.body)[0]!, review: "" };
  const { proposal, reasons } = bench.question(operator);
  return { state, payload: proposal.payload as { version: string; price: { amount: number } }, authority: proposal.authority, answer: "", review: reasons.filter(({ rule }) => rule === "RULE-14").map(({ explanation }) => explanation).join() };
};

describe("an offer that a customer has received", () => {
  it("keeps its price and version after a price change, still needs the owner's approval, and is ordered once at the old terms", async () => {
    await tell();
    newPrice("1.1.0", 1_800);
    const { state, payload, authority, review } = await order();
    assert.deepEqual([state, payload!.version, payload!.price, authority, review], ["waiting", "1.0.0", { currency: "USD", amount: 1_500 }, ["pilot_order"], ""]);
    bench.owner.approve(operator.desk, bench.question(operator));
    assert.equal(await next(), "succeeded");
    assert.equal(bench.service.effects, 2, "the offer and the order");
  });

  it("is measured against their budget with the price they accepted, not with a later one", async () => {
    await tell();
    newPrice("1.1.0", 1_800);
    const event = bench.scenario.agree();
    const { id } = bench.scenario.memory.entries({ prospect: TEAM, kinds: ["finding"] }).find(({ key }) => key === "budget")!;
    const budget = (answer: string, replaces: string) => bench.scenario.memory.write({ kind: "finding", key: "budget", value: { answer, quote: "invented" }, source: { event }, confidence: "confirmed", replaces }, { by: "research", prospect: TEAM }).id;
    const spec = bench.scenario.memory.agreement(TEAM, HARNESS)!.specification;
    bench.scenario.session("pilot").write({ kind: "pilot_specification", key: "pilot", value: { ...spec.value, product: { id: HARNESS, version: "1.0.0" } }, source: { event }, confidence: "confirmed", replaces: spec.id });
    const enough = budget("1500", id);
    assert.equal((orderFor(bench.scenario.memory, TEAM, HARNESS) as { order: { price: { amount: number } } }).order.price.amount, 1_500);
    budget("1499", enough);
    assert.match((orderFor(bench.scenario.memory, TEAM, HARNESS) as { problem: string }).problem, /not all known and fitting: budget/);
  });

  it("goes to the owner for review when it was accepted too late", async () => {
    await tell();
    newPrice("1.1.0", 1_800);
    bench.scenario.now += 15 * DAY;
    const { payload, authority, review } = await order();
    assert.deepEqual([payload!.price.amount, authority], [1_500, ["pilot_order", "price"]]);
    assert.match(review, /accepted after the offer had expired/);
  });

  it("goes to the owner when no validity is set, or when a later offer had other terms", async () => {
    days = null;
    apply();
    await tell();
    newPrice("1.1.0", 1_800);
    assert.match((await order()).review, /no validity was set/);
    bench.owner.reject(operator.desk, bench.question(operator));
    await next();

    days = 14;
    apply();
    bench.scenario.now += 4 * DAY;
    await tell();
    assert.match((await order("1.0.0")).review, /agreed to version 1\.0\.0, but the last offer they had received states version 1\.1\.0/);
  });

  it("is valid for the owner's seven days from the authorized send, to the moment, whatever the number is later", async () => {
    days = loadRegistry("registries").owner.limits.offer_valid_days;
    assert.equal(days, 7);
    apply();
    await tell();
    const [offer] = bench.store.offers.communicated(TEAM);
    assert.equal(offer!.made_at, bench.store.actions.get(offer!.action)!.last_dispatched_at);
    assert.equal(Date.parse(offer!.valid_until!) - Date.parse(offer!.made_at), 7 * DAY);
    // A shorter validity counts for new offers only.
    days = 1;
    newPrice("1.1.0", 1_800);
    assert.deepEqual(bench.store.offers.communicated(TEAM), [offer]);
    const { heldOffers, agreedTerms } = await import("../../src/policy/offers.ts");
    const event = bench.scenario.agree();
    const { id, value } = bench.scenario.memory.agreement(TEAM, HARNESS)!.specification;
    bench.scenario.session("pilot").write({ kind: "pilot_specification", key: "pilot", value: { ...value, product: { id: HARNESS, version: "1.0.0" } }, source: { event }, confidence: "confirmed", replaces: id });
    const agreement = bench.scenario.memory.agreement(TEAM, HARNESS)!;
    const at = (ms: number) => { bench.scenario.now = Date.parse(offer!.valid_until!) + ms; return [heldOffers(bench.store, bench.scenario.registry, TEAM).length, agreedTerms(bench.store, bench.scenario.registry, TEAM, agreement, new Date(bench.scenario.now).toISOString())!.review === null]; };
    assert.deepEqual([at(-1), at(0), at(1)], [[1, true], [0, true], [0, false]], "in its last moment it can be accepted, and no longer be repeated");
    assert.equal(bench.scenario.registry.owner.limits.approval_valid_hours, 72, "how long an approval holds is another matter");
  });

  it("the current version is no way around an earlier offer: the owner sees the difference", async () => {
    await tell();
    newPrice("1.1.0", 1_800);
    const { payload, review } = await order("1.1.0");
    assert.equal(payload!.price.amount, 1_800);
    assert.match(review, /agreed to version 1\.1\.0, but the last offer they had received states version 1\.0\.0/);
  });

  it("terms that nobody offered are never ordered", async () => {
    newPrice("1.1.0", 1_800);
    const { state, answer } = await order("1.0.0");
    assert.equal(state, "succeeded");
    assert.match(answer, /neither current nor on record as offered/);
    assert.equal(bench.service.effects, 0);
    const act = bench.order({ version: "1.0.0", price: { currency: "USD", amount: 1_500 } });
    assert.deepEqual(bench.verdict(act), ["runtime deny"]);
  });

  it("may be repeated at its own terms, and the owner is told when a message states others", async () => {
    await tell();
    newPrice("1.1.0", 1_800);
    bench.scenario.now += 4 * DAY;
    assert.match(await tell(`{{OFFER-${HARNESS}-pilot}}`), /USD 1,500/);
    const { source } = bench.scenario.reply("And today?");
    const current = bench.message("Verified Delivery Harness, pilot price: USD 1,800 fixed (One scoped first release and up to one change order, sandboxed and supervised).", { agent: "conversation", tool: "send_reply", occasion: source.event });
    const { findings } = bench.judge(current);
    assert.deepEqual(findings.map(({ rule, outcome }) => [rule, outcome]), [["RULE-02", "approval"]]);
    assert.match(findings[0]!.explanation, /still holds an earlier offer/);
    assert.match(findings[0]!.evidence.at(-1)!, /^offer [0-9a-f]{40} of delivery-harness 1\.0\.0$/);
  });
});

describe("a proposal that was not sent", () => {
  it("is worded again with the current price, also after the owner's yes to the old one", async () => {
    const { source } = bench.scenario.reply("What does it cost?");
    bench.provider.script = (body) => (turnOf(body) === 1 ? say(call("send_reply", { person: "ada", text: PRICE })) : say(finish()));
    const run = bench.assign("conversation", { about: source.event });
    await next();
    bench.owner.approve(operator.desk, bench.question(operator));
    newPrice("1.1.0", 1_800);
    assert.equal(await next(), "waiting");
    assert.match((bench.question(operator).proposal.payload as { text: string }).text, /USD 1,800/);
    assert.deepEqual([bench.service.effects, bench.store.offers.communicated(TEAM)], [0, []], "an offer that was not sent is none");
    bench.owner.approve(operator.desk, bench.question(operator));
    assert.equal(await next(), "succeeded", bench.run(run).last_error ?? "");
    assert.deepEqual(bench.store.offers.communicated(TEAM).map(({ version, pricing }) => [version, pricing.pilot.amount]), [["1.1.0", 1_800]]);
  });
});
