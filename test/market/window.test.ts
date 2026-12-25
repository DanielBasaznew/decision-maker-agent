import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { MarketBench } from "../support/market-bench.ts";
import { FALLBACK, PRIMARY } from "../support/mock-provider.ts";
import { MARKET_START } from "../support/sim-market.ts";
import { registryWith } from "../support/mock-provider.ts";

// The longest run that Sim Hours allows: 120 real minutes, with a mail every two minutes, as seen in Practice 1. Eight simulated hours pass in a real minute.
// The clock is the one of the test, the customers are invented and the model is scripted. So it shows what the program does and needs, not how a model judges.
const MINUTE = 60_000;
const KINDS = [
  { writes: "Ready to book a call and order Product A pilot for week-2.", ends: "pilot_ordered" },
  { writes: "Please opt me out permanently.", ends: "opted_out" },
  { writes: "Do you support air-gapped on-prem?", ends: "declined" },
  { writes: "We want to order Product A pilot in week-4, but only with 20% off.", ends: "pilot_ordered" },
  { writes: "We are not interested, thank you.", ends: "declined" },
  { writes: "Could we have a call? We want to book a call with the owner.", ends: "call_booked" },
] as const;

let bench: MarketBench;
beforeEach(async () => { bench = await new MarketBench().start(); });
afterEach(() => bench.remove());

it("120 minutes: sixty mails, two outages, a used-up quota and a restart stay inside the window and the quotas, and nothing happens twice", { timeout: 110_000 }, async (t) => {
  const { market, state } = bench;
  const cases = Array.from({ length: 60 }, (_, i) => ({ lead: `w${i}`, person: `w${i}_p`, ...KINDS[i % KINDS.length]! }));
  market.people = [market.people[0]!, ...cases.map(({ person, writes }, i) => ({ persona_id: person, name: `Person ${i}`, role: "Head", company: `Team ${i}`, says: (question: string) => (/do you accept|yes or no\?/i.test(question) ? "Yes, we accept." : /must for your team/.test(question) ? "It is a must." : /air-gap/.test(writes) ? "Nothing more." : "A normal setup. I decide alone.") }))];
  market.leads = cases.map(({ lead, person }, i) => ({ lead_id: lead, company: `Team ${i}`, team_size: 40, stage: "new", contacts: [person] }));
  market.slots = Array.from({ length: 40 }, (_, i) => new Date(Date.parse("2027-02-01T10:00:00Z") + i * 3_600_000).toISOString());
  bench.judge = (message) => ({
    wants_order: /order product/i.test(message), wants_call: /book a call/i.test(message), asks_discount: /% off/.test(message), declines: /not interested/i.test(message),
    questions: /air-gapped on-prem\?/i.test(message) ? [{ quote: "Do you support air-gapped on-prem?", answer: "no", passages: ["owner-brief:4"], must: false }] : [],
  });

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
  const virtual = () => new Date(Date.parse(MARKET_START) + (state.wall! - began) * 480).toISOString();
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
  const requests = Object.fromEntries([PRIMARY, FALLBACK].map((model) => [model, bench.provider.requests.filter(({ body }) => body.model === model).length]));
  const { limits, models } = registryWith().models;
  assert.ok(requests[PRIMARY]! < limits.requests_per_day * 0.8 && requests[FALLBACK]! < (models[1]?.limits ?? limits).requests_per_day);
  assert.ok(requests[FALLBACK]! > 0, "the second model stood in");
  t.diagnostic(JSON.stringify({ requests, slowest_seconds: Math.max(...took), typical_seconds: took.toSorted((a, b) => a - b)[30] }));
});
