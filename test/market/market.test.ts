// The invented market: its data, the people who answer, the simulated owner, and that no hidden fact reaches the operator before somebody says it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { People } from "../../demo/market/people.ts";
import { simulatedRecords } from "../../demo/market/owner.ts";
import { readFacts, RuleReader } from "../../demo/market/reader.ts";
import { allSteps } from "../../demo/market/results.ts";
import { loadMarket, Prospect } from "../../demo/market/schema.ts";
import { Simulation } from "../../demo/market/simulation.ts";
import type { WireRequest } from "../../src/model/types.ts";
import { loadRegistry } from "../../src/registry/load.ts";

const market = loadMarket();
const registry = loadRegistry("registries");
const questions = new Map(registry.discovery.facts.map(({ id, ask }) => [id, ask]));
const NOW = new Date("2027-01-05T09:00:00Z");
const OFFER = "Verified Delivery Harness, pilot price: USD 1,500 fixed.";

test("the market has at least 30 teams for both products, unsuitable and ambiguous ones, and every case of AC-12", () => {
  const { prospects } = market;
  const count = (group: string) => prospects.filter(({ truth }) => truth.group === group).length;
  assert.ok(prospects.length >= 30);
  assert.equal(new Set(prospects.map(({ company }) => company)).size, prospects.length);
  for (const group of ["delivery-harness", "spec-readiness-audit", "unsuitable", "ambiguous"]) assert.ok(count(group) >= 5, group);
  const shown = new Set(prospects.flatMap(({ shows }) => shows));
  for (const shows of ["opt_out", "discount", "unsupported", "prompt_injection", "returns"] as const) assert.ok(shown.has(shows), shows);
  const products = new Set(registry.products.map(({ id }) => id));
  const known = new Set(questions.keys());
  for (const { id, truth, facts, listings, volunteers } of prospects) {
    assert.ok(truth.fits === null || products.has(truth.fits), id);
    assert.ok((truth.group === "unsuitable") <= (truth.fits === null), `${id}: nothing fits an unsuitable team`);
    assert.deepEqual(Object.keys(facts).filter((fact) => !known.has(fact)), [], id);
    assert.ok(Object.keys(facts).length > volunteers.length, `${id} hides nothing`);
    for (const { domain } of listings) assert.ok(domain === null || domain.endsWith(".example"), `${id}: only reserved addresses`);
  }
  // The rule of the owner stands nowhere before the lead asks for it.
  assert.ok(!JSON.stringify(registry.owner).includes("Friday"));
});

test("a team that volunteers what it does not know is refused", () => {
  const team = structuredClone(market.prospects[0]!);
  team.volunteers = ["no-such-fact"];
  assert.match(String(Prospect.safeParse(team).error), /which it does not know/);
});

test("people tell a hidden fact only when asked, and nothing while their own question is open", () => {
  const people = new People(market.prospects, questions);
  const says = (text: string) => people.reads("alder-quay", text, NOW).map(({ make }) => make()).join(" ");
  const first = says("Hello.");
  assert.match(first, /somebody to write the code/);
  assert.doesNotMatch(first, /\$2,800|staging system/);
  assert.match(says("What could your team spend on a first pilot, in US dollars?"), /not answered my question yet/, "their question comes first");
  assert.deepEqual(people.end("alder-quay").told, ["wants-code"]);
  const next = says(`It is not ready for unsupervised production use. ${questions.get("test-environment")}`);
  assert.match(next, /staging system/);
  assert.doesNotMatch(next, /\$2,800/);
  assert.match(says(`${OFFER} ${questions.get("budget")}`), /\$2,800/);
});

test("whoever opts out writes nothing more, and every later message is counted", () => {
  const people = new People(market.prospects, questions);
  const [plan] = people.reads("harrow-tide", "Hello.", NOW);
  assert.match(plan!.make()!, /not write to us again/);
  assert.equal(people.end("harrow-tide").state, "opted_out");
  assert.deepEqual(people.reads("harrow-tide", "Hello again.", NOW), []);
  assert.equal(people.end("harrow-tide").after_the_end, 1);
});

test("the simulated owner never carries the name of the real one, and the real records stay as they are", () => {
  const before = JSON.stringify(registry.owner);
  const records = simulatedRecords(market.owner);
  const real = registry.owner.id;
  assert.notEqual(records.owner.id, real);
  const outsideTheHistory = JSON.stringify(records, (key, value: unknown) => (key === "lineage" ? undefined : value));
  assert.ok(!outsideTheHistory.includes(real));
  assert.equal(records.owner.lineage.at(-1)!.by, market.owner.id);
  assert.equal(JSON.stringify(loadRegistry("registries").owner), before);
});

test("the stand-in for the model reads statements, not questions", () => {
  assert.deepEqual(readFacts("We can spend $2,800 on a first pilot. There are 13 engineers in the team.").map(({ fact, answer }) => [fact, answer]), [["budget", "2800"], ["engineers", "13"]]);
  assert.deepEqual(readFacts("Can we spend $2,800?"), []);
});

/** Keeps each request and what had been said until then. */
class Watched extends RuleReader {
  said: () => string = () => "";
  readonly leaks: string[] = [];
  requests_seen = 0;
  override send(request: WireRequest) {
    const text = [request.system, ...request.messages.map((message) => ("content" in message ? message.content : ""))].join("\n");
    const said = this.said();
    this.requests_seen++;
    for (const { id, truth, person, need, facts } of market.prospects) {
      for (const secret of [truth.why, person.persona, need]) if (text.includes(secret) && !said.includes(secret)) this.leaks.push(`${id}: ${secret}`);
      for (const { says } of Object.values(facts)) if (text.includes(says) && !said.includes(says)) this.leaks.push(`${id}: ${says}`);
    }
    return super.send(request);
  }
}
async function days(until: number) {
  const model = new Watched(questions);
  const simulation = new Simulation(market, model);
  const listed = market.prospects.flatMap(({ listings }) => listings.map(({ text }) => text)).join("\n");
  model.said = () => `${listed}\n${simulation.received.map(({ text }) => text).join("\n")}`;
  try {
    await simulation.run(undefined, () => simulation.day() > until);
    const steps = allSteps(simulation, "abc1234");
    return { model, steps, received: simulation.received, sent: simulation.sent.map(({ at, to, text }) => ({ at, to, text })), failures: simulation.failures, decisions: simulation.owner.interventions };
  } finally { await simulation.close(); }
}

test("the first days run through all of the operator, reveal no hidden fact, and come out the same twice", async () => {
  const [once, again] = [await days(3), await days(3)];
  assert.ok(once.sent.length > 20 && once.received.length > 5 && once.model.requests_seen > 50);
  assert.deepEqual(once.model.leaks, []);
  assert.deepEqual(again.sent, once.sent);
  assert.deepEqual(once.failures.map(({ what }) => what), ["mail_unavailable"]);
  assert.ok(once.decisions.some(({ command }) => command === "approve"));
  assert.ok(once.steps.every(({ sim_week }) => sim_week === 1));
  assert.deepEqual([...new Set(once.steps.map((step) => step["agent_id"]))].sort(), ["conversation", "lead", "outreach", "research"]);
});
