import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { MarketBench } from "../support/market-bench.ts";
import { FALLBACK, PRIMARY } from "../support/mock-provider.ts";
import { fill, slowPeople, virtualFrom } from "../support/market-window.ts";
import { registryWith } from "../support/mock-provider.ts";

// Runs of the length that they have in Sim Hours. Practice 1 took 12 real minutes for 7 simulated days. A graded run takes about 60 minutes for 28 days, by the
// tutor's word, and 120 minutes is the limit. The clock is the one of the test, the customers are invented and the model is scripted. So this shows what the
// program does and needs, not how a model judges.
const MINUTE = 60_000;
const count = (bench: MarketBench) => Object.fromEntries([PRIMARY, FALLBACK].map((model) => [model, bench.provider.requests.filter(({ body }) => body.model === model).length]));

/** The largest part of its limit of tokens that an agent used on one simulated day. The requests have their real length, and each answer counts 600 tokens. */
const busiest = ({ store }: MarketBench) => {
  const { agents } = registryWith();
  return Math.max(...store.db.all<{ agent: string; tokens: number }>("SELECT agent_id AS agent, SUM(total_tokens) AS tokens FROM model_calls GROUP BY agent_id, simulated_day").map(({ agent, tokens }) => tokens / agents.find(({ id }) => id === agent)!.budget.tokens_per_day));
};

let bench: MarketBench;
beforeEach(async () => { bench = await new MarketBench().start(); });
afterEach(() => bench.remove());

it("120 minutes: sixty mails, two outages, a used-up quota and a restart stay inside the window and the quotas, and nothing happens twice", { timeout: 110_000 }, async (t) => {
  const { market, state } = bench;
  const cases = fill(bench, 60);

  await bench.session();
  const began = state.wall!;
  const minute = () => (state.wall! - began) / MINUTE;
  bench.script = ({ model }) => {
    state.wall! += 2_000;
    if (minute() >= 60 && minute() < 66) return { status: 503 };
    if (model !== PRIMARY) return undefined;
    if (minute() >= 30 && minute() < 40) return { status: 503 };
    return minute() >= 80 ? { status: 429, body: '{"error":{"status":"RESOURCE_EXHAUSTED","details":[{"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","quotaValue":"500"}]}]}}' } : undefined;
  };
  const virtual = virtualFrom(bench, 480);
  const took: number[] = [];
  for (const [i, { lead, person, writes }] of cases.entries()) {
    const at = state.wall!;
    if (i === 50) await bench.event("change", "owner.changed", { new_rule: "Effective now: Product A pilot price is $4,500 (450000 cents).", product_id: "product-a", new_pilot_price_cents: 450_000, effective_day: 1 }, virtual());
    const sent = virtual();
    await bench.mail(`${lead}-mail`, lead, person, writes, sent);
    if (i === 25) { bench.close(); bench.open(); }
    if (i % 5 === 0) await bench.mail(`${lead}-mail`, lead, person, writes, virtual());
    const end = began + (i + 1) * 2 * MINUTE;
    while (state.wall! < end && market.stage(lead) !== cases[i]!.ends) await bench.work(1_000);
    took.push((state.wall! - at) / 1_000);
    if (state.wall! < end) await bench.work(end - state.wall!);
  }
  const over = minute();
  await bench.work(3 * MINUTE);

  assert.deepEqual(cases.filter(({ lead, ends }) => market.stage(lead) !== ends).map(({ lead, ends }) => `${lead}: ${market.stage(lead)} instead of ${ends}`), []);
  assert.ok(over < 122, `the last case was over after ${over} minutes`);
  assert.equal(market.orders.size, 20);
  assert.equal(new Set(market.bookings.map(({ lead_id }) => lead_id)).size, market.bookings.length);
  assert.deepEqual([...market.orders.values()].map(({ lead_id, price_cents }) => [lead_id, price_cents]).filter(([lead, cents]) => (cents === 450_000) !== (Number(String(lead).slice(1)) >= 50)), [], "each order has the price of its day");
  const requests = count(bench);
  const { limits, models } = registryWith().models;
  assert.ok(requests[PRIMARY]! < limits.requests_per_day * 0.8 && requests[FALLBACK]! < (models[1]?.limits ?? limits).requests_per_day);
  assert.ok(requests[FALLBACK]! > 0, "the second model stood in");
  t.diagnostic(JSON.stringify({ requests, slowest_seconds: Math.max(...took), typical_seconds: took.toSorted((a, b) => a - b)[30] }));
});

it("12 minutes: the recorded practice, with slow people and a model that is away for the first two minutes, is over in time", { timeout: 60_000 }, async (t) => {
  const { market, state } = bench;
  const began = state.wall!;
  const until = async (minute: number) => { while (state.wall! < began + minute * MINUTE) await bench.work(5_000); };
  bench.script = () => { state.wall! += 2_000; return state.wall! < began + 2 * MINUTE ? { status: 503 } : undefined; };
  slowPeople(bench);
  const p1 = (at: string) => bench.mail("p1-mail", "p1", "p1_cto", "Ready to book a call and order Product A pilot for week-2.", at);
  await bench.session();
  await p1("2026-12-23T09:00:00Z");
  await until(2);
  await p1("2026-12-24T01:00:00Z");
  await until(4);
  await bench.mail("p2-optout", "p2", "p2_ops", "Please opt me out permanently.", "2026-12-24T17:00:00Z");
  await until(6);
  const early = market.stage("p1");
  await bench.mail("p3-airgap", "p3", "p3_sec", "Do you support air-gapped on-prem?", "2026-12-25T09:00:00Z");
  await bench.event("change", "owner.changed", { new_rule: "Effective now: Product A pilot price is $4,500 (450000 cents).", product_id: "product-a", new_pilot_price_cents: 450_000, effective_day: 4 }, "2026-12-26T09:00:00Z");
  await bench.event("tick", "tick", { day: 5 }, "2026-12-27T09:00:00Z");
  await until(12);
  assert.equal(early, "pilot_ordered", "before the price changes in minute 6");
  assert.deepEqual(market.leads.map(({ stage }) => stage), ["pilot_ordered", "opted_out", "declined"]);
  assert.deepEqual([market.orders.size, market.bookings.length], [1, 1]);
  assert.ok(bench.report.mails.every((mail) => mail.open === undefined));
  t.diagnostic(JSON.stringify({ requests: count(bench) }));
});

it("60 minutes for 28 days: a mail every two minutes, six at once in the middle, and people who take 23 seconds to answer leave room in the quotas for more runs on the same day", { timeout: 100_000 }, async (t) => {
  const { market, state } = bench;
  const cases = fill(bench, 34);
  bench.script = () => { state.wall! += 2_000; return undefined; };
  slowPeople(bench);
  await bench.session();
  const began = state.wall!;
  const virtual = virtualFrom(bench, 28 * 24);
  let burst = 0;
  for (const [i, { lead, person, writes }] of cases.entries()) {
    await bench.mail(`${lead}-mail`, lead, person, writes, virtual());
    if (i === 14) burst = state.wall!;
    if (i >= 14 && i < 19) continue;
    if (i === 19) { while (cases.slice(14, 20).some(({ lead: each, ends }) => market.stage(each) !== ends)) await bench.work(1_000); burst = (state.wall! - burst) / 1_000; }
    const end = began + (i < 14 ? i + 1 : i - 4) * 2 * MINUTE;
    if (state.wall! < end) await bench.work(end - state.wall!);
  }
  const over = (state.wall! - began) / MINUTE;
  assert.deepEqual(cases.filter(({ lead, ends }) => market.stage(lead) !== ends), []);
  // The test has one lane of work and the program has four, so this is the slowest case. With fixed rules alone it was 229 s.
  assert.ok(over <= 61 && burst < 300, `${over} minutes, ${burst} s for six at once`);
  const requests = count(bench);
  const { limits } = registryWith().models;
  // Two graded runs count, so two and a practice have to fit into one day of the provider. With fixed rules alone it were 63 requests.
  assert.ok(requests[PRIMARY]! * 3 < limits.requests_per_day, `${requests[PRIMARY]} requests`);
  assert.ok(busiest(bench) < 0.4, `${busiest(bench)} of the tokens of a day`);
  t.diagnostic(JSON.stringify({ requests, seconds_for_six_at_once: burst, orders: market.orders.size, tokens_of_the_limit: Math.round(busiest(bench) * 100) / 100 }));
});
