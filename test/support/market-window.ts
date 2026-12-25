import type { MarketBench } from "./market-bench.ts";
import { MARKET_START } from "./sim-market.ts";

/** Customers for a run of any length. Everything is invented. */
export const KINDS = [
  { writes: "Ready to book a call and order Product A pilot for week-2.", ends: "pilot_ordered" },
  { writes: "Please opt me out permanently.", ends: "opted_out" },
  { writes: "Do you support air-gapped on-prem?", ends: "declined" },
  { writes: "We want to order Product A pilot in week-4, but only with 20% off.", ends: "pilot_ordered" },
  { writes: "We are not interested, thank you.", ends: "declined" },
  { writes: "Could we have a call? We want to book a call with the owner.", ends: "call_booked" },
] as const;
export interface Writer { lead: string; person: string; writes: string; ends: string }

/** Fills the market with so many customers, one of each kind in turn, and gives the model the judgement of a careful reader. */
export function fill(bench: MarketBench, many: number): Writer[] {
  const { market } = bench;
  const cases = Array.from({ length: many }, (_, i) => ({ lead: `w${i}`, person: `w${i}_p`, ...KINDS[i % KINDS.length]! }));
  market.people = [market.people[0]!, ...cases.map(({ person, writes }, i) => ({ persona_id: person, name: `Person ${i}`, role: "Head", company: `Team ${i}`, says: (question: string) => (/do you accept|yes or no\?/i.test(question) ? "Yes, we accept." : /must for your team/.test(question) ? "It is a must." : /air-gap/.test(writes) ? "Nothing more." : "A normal setup. I decide alone.") }))];
  market.leads = cases.map(({ lead, person }, i) => ({ lead_id: lead, company: `Team ${i}`, team_size: 40, stage: "new", contacts: [person] }));
  market.slots = Array.from({ length: 40 }, (_, i) => new Date(Date.parse("2027-02-01T10:00:00Z") + i * 3_600_000).toISOString());
  bench.judge = (message) => ({
    wants_order: /order product/i.test(message), wants_call: /book a call/i.test(message), asks_discount: /% off/.test(message), declines: /not interested/i.test(message),
    questions: /air-gapped on-prem\?/i.test(message) ? [{ quote: "Do you support air-gapped on-prem?", answer: "no", passages: ["owner-brief:4"], must: false }] : [],
  });
  return cases;
}
/** Every answer of a person takes so long. In practice 2 it was 21 to 23 seconds, and no other call was answered meanwhile. */
export function slowPeople(bench: MarketBench, ms = 23_000): void {
  for (const person of bench.market.people) { const { says } = person; person.says = (question, asked) => { bench.state.wall! += ms; return says(question, asked); }; }
}
/** The clock of the market, which passes faster than ours by this factor since the start of the session. */
export const virtualFrom = (bench: MarketBench, speed: number): (() => string) => { const began = bench.state.wall!; return () => new Date(Date.parse(MARKET_START) + (bench.state.wall! - began) * speed).toISOString(); };
