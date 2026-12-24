// The simulated market has no chance in it, so running it twice shows nothing new. Each further trial therefore moves what nobody controls:
// when teams arrive, how fast people answer and decide, when failures come and how fast the harness builds. What people know, want and say
// stays the same. The same seed always gives the same market. Seed 0 is the market as it is written.
import type { loadMarket } from "../market/schema.ts";

type Market = ReturnType<typeof loadMarket>;

/** mulberry32: small, and the same on every machine. */
export function dice(seed: number): (from: number, to: number) => number {
  let state = (seed * 0x9e3779b1) >>> 0;
  return (from, to) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return from + (((mixed ^ (mixed >>> 14)) >>> 0) % (to - from + 1));
  };
}

export function vary(market: Market, seed: number): Market {
  const copy = structuredClone(market);
  if (seed === 0) return copy;
  const roll = dice(seed);
  const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
  for (const team of copy.prospects) {
    const { behaviour } = team;
    team.arrives = within(team.arrives + roll(-1, 2), 1, 28);
    behaviour.after_hours = within(Math.round((behaviour.after_hours * roll(5, 20)) / 10), 1, 200);
    behaviour.decision.after_days = within(behaviour.decision.after_days + roll(0, 1), 0, 14);
    for (const letter of behaviour.writes) letter.day = within(letter.day + roll(0, 2), 1, 28);
  }
  for (const failure of copy.cycle.failures) {
    failure.day = within(failure.day + roll(-1, 1), 2, 27);
    failure.hour = within(failure.hour + roll(-1, 3), 0, 14);
  }
  copy.cycle.harness_days = { building: roll(1, 2), testing: roll(2, 3), live: roll(3, 5) };
  return copy;
}
