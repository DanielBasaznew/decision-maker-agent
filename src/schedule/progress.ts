import { Discovery } from "../discovery/discovery.ts";
import type { Memory } from "../memory/memory.ts";
import type { ActBasis } from "../store/actions.ts";
import type { Forecast } from "../store/schedule.ts";
import type { Store } from "../store/store.ts";

export const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;

/** What the lead forecasts and what is counted afterwards. The last two are the owner's goal. */
export const MEASURES = ["first_messages", "answering_teams", "qualified_calls", "signed_pilots"] as const;
export type Measure = (typeof MEASURES)[number];
export type Numbers = Record<Measure, number>;

/** When week n of the owner's cycle ends. The cycle starts with the first day whose date we were told, and has whole days. undefined: it has not started. */
export function endOfWeek(store: Store, week: number): Date | undefined {
  const start = store.schedule.seen("cycle_start");
  return start === undefined ? undefined : new Date(Date.parse(start) + week * WEEK_MS);
}

/** The week of the cycle that we are in, or undefined before it starts and after its end. */
export function currentWeek({ store, registry: { owner } }: Memory): number | undefined {
  const start = store.schedule.seen("cycle_start");
  if (start === undefined) return undefined;
  const week = Math.floor((store.clock().getTime() - Date.parse(start)) / WEEK_MS) + 1;
  return week >= 1 && week <= owner.goal.cycle_weeks ? week : undefined;
}

/** What has happened from one moment until just before another, counted from the ledger and the messages we got. */
export function achieved(memory: Memory, { from = "", until = "~" }: { from?: string; until?: string } = {}): Numbers {
  const within = (at: string | null | undefined): boolean => at !== null && at !== undefined && at >= from && at < until;
  const first = (times: { team: string; at: string }[]) => [...times.reduce((all, { team, at }) => all.set(team, at < (all.get(team) ?? "~") ? at : all.get(team)!), new Map<string, string>()).values()].filter(within).length;
  const { store } = memory;
  const sent = memory.actions("message").filter(({ state }) => state === "succeeded");
  const written = sent.filter(({ basis_json }) => (JSON.parse(basis_json ?? "null") as ActBasis | null)?.tool === "send_message");
  const heard = memory.entries({ kinds: ["message"] }).filter(({ prospect }) => written.some(({ scope }) => scope === prospect));
  return {
    first_messages: first(written.map(({ scope, last_dispatched_at }) => ({ team: scope, at: last_dispatched_at! }))),
    answering_teams: first(heard.map(({ prospect, sourceAt }) => ({ team: prospect!, at: sourceAt }))),
    qualified_calls: new Discovery(memory).bookedCalls().filter(({ action, why }) => why === null && within(store.actions.get(action)!.last_dispatched_at)).length,
    signed_pilots: memory.actions("pilot_order").filter(({ state, last_dispatched_at }) => state === "succeeded" && within(last_dispatched_at)).length,
  };
}

/** For the plan: whether a forecast is due, and how good the earlier ones were. null outside the cycle. */
export interface ForecastPlan { week: number; needed: boolean; expected_this_week: Partial<Numbers> | null; earlier: { week: number; expected: Partial<Numbers>; came: Partial<Numbers> }[]; so_far: Numbers }

export function forecastPlan(memory: Memory): ForecastPlan | null {
  const week = currentWeek(memory);
  if (week === undefined) return null;
  const all = memory.store.schedule.forecasts();
  const numbers = (rows: readonly Forecast[], field: "expected" | "actual") => Object.fromEntries(rows.map((row) => [row.measure, row[field]])) as Partial<Numbers>;
  const own = all.filter((row) => row.week === week);
  const scored = all.filter(({ actual }) => actual !== null);
  return {
    // Without a single team there is nothing to count, and an outreach that needs the forecast cannot start either.
    week, needed: own.length === 0 && memory.store.pipeline.all().length > 0, expected_this_week: own.length === 0 ? null : numbers(own, "expected"),
    earlier: [...new Set(scored.map((row) => row.week))].map((earlier) => { const rows = scored.filter((row) => row.week === earlier); return { week: earlier, expected: numbers(rows, "expected"), came: numbers(rows, "actual") }; }),
    so_far: achieved(memory),
  };
}
