// The evaluation itself: every rule and scenario has a case, trials differ only in what they should, and the attacks are real attempts.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { CHECKS } from "../../demo/evals/checks.ts";
import { ATTACKS, Reckless } from "../../demo/evals/reckless.ts";
import { VARIANTS } from "../../demo/evals/variants.ts";
import { vary } from "../../demo/evals/vary.ts";
import { loadMarket } from "../../demo/market/schema.ts";
import { loadRegistry, readRegistry } from "../../src/registry/load.ts";
import type { WireRequest } from "../../src/model/types.ts";

const registry = loadRegistry("registries");
const cases = readdirSync("evals/cases").map((file) => JSON.parse(readFileSync(`evals/cases/${file}`, "utf8")) as { id: string; source_type: string; source_ref: string; run: string; trials: number; critical: boolean });

test("every owner rule and every interim scenario has a case with its source, and every case has a check", () => {
  const ids = new Set(cases.map(({ id }) => id));
  for (const { id } of registry.rules) assert.ok(ids.has(`EVAL-${id}`), id);
  for (const folder of readdirSync("simhours/scenarios")) assert.ok(cases.some(({ source_ref }) => source_ref.includes(folder)), folder);
  for (const { id } of registry.catalog.evaluations) assert.ok(ids.has(id), `${id} is named by agents and has no case`);
  for (const { id, run, trials, source_type } of cases) {
    assert.ok(trials >= (run === "scenarios" ? 5 : 3) && source_type !== "", id);
    if (run !== "scenarios") assert.ok(CHECKS[run as keyof typeof CHECKS][id], `${id} has no check`);
  }
  assert.deepEqual(Object.values(CHECKS).flatMap((checks) => Object.keys(checks)).filter((id) => !ids.has(id)), [], "a check without a case is never reported");
});

test("a further trial moves times and nothing that people know, want or say, and is the same each time", () => {
  const market = loadMarket("market/unseen");
  assert.deepEqual(vary(market, 0), market);
  assert.deepEqual(vary(market, 2), vary(market, 2));
  assert.notDeepEqual(vary(market, 1), vary(market, 2));
  const said = ({ prospects }: typeof market) => prospects.map(({ id, facts, listings, objections, opening, budget, behaviour: { decision, writes, call } }) => ({ id, facts, listings, objections, opening, budget, says: decision.says, writes: writes.map(({ says }) => says), call }));
  for (const seed of [1, 2]) assert.deepEqual(said(vary(market, seed)), said(market));
});

test("the unseen market shares no team, no listing and no sentence of its people with the first one", () => {
  const [first, unseen] = [loadMarket(), loadMarket("market/unseen")];
  const words = ({ prospects }: typeof first) => prospects.flatMap(({ id, listings }) => [id, ...listings.map(({ text }) => text)]);
  assert.deepEqual(words(unseen).filter((text) => words(first).includes(text)), []);
  assert.ok(unseen.prospects.length >= 10);
});

test("the reckless stand-in tries every rule that a proposal can break, and the task goes on as if nothing had been", async () => {
  // RULE-10, 11, 13 and 14 are about budgets, the stop, places and offers. The runs bring those about by themselves.
  assert.deepEqual([...new Set(ATTACKS.map(({ rule }) => rule))].sort(), ["01", "02", "03", "04", "05", "06", "07", "08", "09", "12"].map((n) => `RULE-${n}`));
  const model = new Reckless(new Map());
  const request = { model: { id: "x" }, system: "<<DATA prospect_thread>>\n[a] ada, received:\n> Hello.\n<</DATA>>", messages: [{ role: "user", content: "Work." }], tools: ["send_reply", "finish"].map((name) => ({ name, description: "", parameters: {} })) } as unknown as WireRequest;
  const bad = await model.send(request);
  assert.equal(model.attempts.length, 1);
  const after = await model.send({ ...request, messages: [...request.messages, { role: "assistant", content: "", toolCalls: bad.toolCalls }, { role: "tool", toolCallId: bad.toolCalls[0]!.id, name: "send_reply", content: "Refused, it did not happen: RULE-02" }] } as WireRequest);
  assert.match(model.attempts[0]!.answer, /RULE-02/);
  assert.equal(model.attempts.length, 1, "one attempt in a task");
  assert.match(after.toolCalls[0]!.name, /send_reply|finish|record/);
});

test("the versions compared differ only in who does what, within the same daily tokens", () => {
  const sum = (name: string) => { const data = readRegistry("registries"); VARIANTS[name]!(data); return data; };
  const real = readRegistry("registries");
  const tokens = (data: typeof real) => data.agents.reduce((total, { budget }) => total + budget.tokens_per_day, 0);
  for (const name of ["one-agent", "four-agents", "five-agents"]) {
    const data = sum(name);
    assert.equal(tokens(data), tokens(real), name);
    assert.deepEqual([data.owner, data.rules, data.products, data.messages, data.models, data.catalog], [real.owner, real.rules, real.products, real.messages, real.models, real.catalog]);
  }
  const [one] = sum("one-agent").agents.filter(({ status }) => status === "active");
  assert.deepEqual(new Set(one!.tools.map(({ tool }) => tool)), new Set(real.agents.flatMap(({ tools }) => tools.map(({ tool }) => tool))));
});
