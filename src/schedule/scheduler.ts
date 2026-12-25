import { Discovery } from "../discovery/discovery.ts";
import { ordersToLookAt } from "../delivery/attention.ts";
import type { Workflow } from "../jobs/worker.ts";
import { Memory } from "../memory/memory.ts";
import type { Entry } from "../memory/schema.ts";
import type { Registry } from "../registry/load.ts";
import { Sales } from "../sales/sales.ts";
import type { Store } from "../store/store.ts";
import { fingerprint } from "../util.ts";
import { isPlanning, wakeLead } from "./lead.ts";
import { achieved, endOfWeek, type Numbers } from "./progress.ts";
import { aboutOf, atRisk, buildReport, expiredOffers } from "./report.ts";

export const WEEK_WORKFLOW = "week_over";
/** The most planning runs in one simulated day (DEC-19). It is a ceiling, not a target. */
const HEARTBEATS_A_DAY = 12;
/** How long before a request expires the owner is reminded, in business time. */
const REMIND_HOURS = 24;
/** The pauses, in business time, after which a run goes on whose attempts were used up (DEC-19). After the last one it is for the owner. */
const REDRIVE_AFTER_MS = [3_600_000, 6 * 3_600_000];
/** A model limit that opens again sooner is not worth a word. */
const LONG_WAIT_MS = 600_000;
/** The records that change what the lead plans. The others change how somebody works, which every run sees by itself. */
const PLANNED_BY = /^(?:owner|rules|discovery_strategy|product:.*)$/;

interface WeekOver { week: number; from: string; until: string }

const tellUsedUp = ({ notices }: Store, what: string) => notices.tell(what, "budget_used", `Your limit of model tokens for ${what.slice(7)} is reached. The work goes on with the next simulated day.`);
/** Work that the limit of tokens of a simulated day has stopped goes on with the next one. In a market, where nothing else starts by itself, the desk calls it. */
export function resumeNextDay(store: Store): void {
  for (const { waiting_for: what } of store.queue.runsIn("waiting")) {
    if (!what?.startsWith("budget:")) continue;
    tellUsedUp(store, what);
    if (what.slice(7) < store.clock().toISOString().slice(0, 10)) store.queue.resume(what);
  }
}

/**
 * Starts work that no message starts: it follows from the time, from a change of the owner's records, from a failure, or from the
 * goal. Everything is worked out from the records in one transaction and named after its cause, so it does not matter how often
 * or in how many processes this runs. It asks no model and sends nothing. The queue does the work, with its leases and limits.
 */
export class Scheduler {
  readonly #store: Store;
  readonly #registry: () => Registry;
  readonly #onWeekOver: (week: number) => void;

  /** onWeekOver: told once the end of a week is stored. */
  constructor({ store, registry, onWeekOver = () => {} }: { store: Store; registry: () => Registry; onWeekOver?: (week: number) => void }) { this.#store = store; this.#registry = registry; this.#onWeekOver = onWeekOver; }

  get workflows(): Record<string, Workflow> { return { [WEEK_WORKFLOW]: this.#weekOver }; }

  /** Before each turn of the worker. Nothing while the kill switch is on. */
  sync(): void {
    const { db, killSwitch, sessions, notices, timeIsKnown } = this.#store;
    db.tx(() => {
      if (killSwitch.current()) return;
      const registry = this.#registry();
      this.#ownerChange(registry);
      this.#failedRuns();
      this.#longWaits();
      if (!timeIsKnown()) {
        const session = sessions.current();
        if (session) notices.tell(`time:${session.seq}`, "no_time", "The simulation has not said what time it is. Business time stands still, so nothing that depends on it is started: no reminder, report or heartbeat.");
        return;
      }
      this.#startCycle();
      this.#deadlines(registry);
      if (!this.#isBusy()) this.#review(registry);
    });
  }

  // ---- What the owner and the time have changed --------------------------------------------------

  /** The policy gate applies the new records to every act by itself, also to the pending ones. Here the owner and the lead are told. */
  #ownerChange(registry: Registry): void {
    const { schedule, notices, clock } = this.#store;
    const [seen, now] = [schedule.seen("records"), JSON.stringify(registry.versions)];
    if (seen === now) return;
    schedule.see("records", now);
    if (seen === undefined) return;
    const before = JSON.parse(seen) as Record<string, string>;
    const changed = [...new Set([...Object.keys(before), ...Object.keys(registry.versions)])].filter((name) => before[name] !== registry.versions[name]);
    const occasion = `${clock().toISOString()}:${fingerprint(registry.versions).slice(0, 12)}`;
    notices.tell(`owner_change:${occasion}`, "owner_change", `Your new records hold from now on: ${changed.map((name) => `${name} ${before[name] ?? "new"} -> ${registry.versions[name] ?? "gone"}`).join(", ")}. A request to you that rests on an older version is closed, and its agent has to propose again.`);
    if (changed.some((name) => PLANNED_BY.test(name))) wakeLead(this.#store, registry, "owner_change", occasion);
  }

  /** The cycle begins with the first day that we are told. The end of each week is a job of the queue, due in business time. */
  #startCycle(): void {
    const { schedule, clock } = this.#store;
    if (schedule.seen("cycle_start") !== undefined) return;
    schedule.see("cycle_start", `${clock().toISOString().slice(0, 10)}T00:00:00.000Z`);
    this.#endWeek(1);
  }

  #endWeek(week: number): void {
    const until = endOfWeek(this.#store, week)!;
    const payload: WeekOver = { week, from: endOfWeek(this.#store, week - 1)!.toISOString(), until: until.toISOString() };
    this.#store.queue.accept({ source: "runtime", eventId: `week_over:${week}`, kind: "week_over", payload }, { workflow: WEEK_WORKFLOW, maxAttempts: 5, dueAt: until });
  }

  /** Scores the forecasts, writes the owner's report, notes which goals are at risk, and starts the next week. No model takes part. */
  #weekOver: Workflow = async ({ event }) => {
    const { week, from, until } = event.payload as WeekOver;
    return () => {
      const { schedule, notices } = this.#store;
      const registry = this.#registry();
      const memory = new Memory(this.#store, registry);
      const reached = achieved(memory, { until });
      for (const { measure, baseline } of schedule.forecasts().filter((entry) => entry.week === week)) schedule.score(week, measure, Math.max(0, reached[measure as keyof Numbers] - baseline));
      this.#noteRisks(memory, week, reached, event);
      schedule.report(week, buildReport(this.#store, registry, week, new Date(from), new Date(until)));
      notices.tell(`report:${week}`, "report", `The report about week ${week} is ready.`);
      this.#store.db.afterCommit(() => this.#onWeekOver(week));
      if (week >= registry.owner.goal.cycle_weeks) return;
      this.#endWeek(week + 1);
      wakeLead(this.#store, registry, "report_due", `week-${week}`);
    };
  };

  /** The lead reads open risks in its context, and the owner is told at once. A risk ends when the goal is on its way again. */
  #noteRisks(memory: Memory, week: number, reached: Numbers, event: { source: string; eventId: string }): void {
    const missed = atRisk(memory.registry, week, reached);
    for (const { measure, why } of missed) this.#store.notices.tell(`risk:${measure}:${week}`, "goal_at_risk", `${why}.`);
    for (const { id } of memory.registry.owner.goal.measures) {
      const key = `goal-${id}`;
      const why = missed.find(({ measure }) => measure === id)?.why;
      const old = (memory.entries({ kinds: ["risk"] }) as Entry<"risk">[]).find((entry) => entry.key === key);
      if (why === undefined && old?.value.status !== "open") continue;
      const value = why === undefined ? { ...old!.value, status: "closed" } : { text: why, status: "open" };
      memory.write({ kind: "risk", key, value, source: { event: { source: event.source, eventId: event.eventId } }, confidence: "confirmed", ...(old ? { replaces: old.id } : {}) }, { by: "runtime", prospect: null });
    }
  }

  /** Requests and offers whose time ends. The policy gate closes them; nobody is written to because of it. */
  #deadlines(registry: Registry): void {
    const { approvals, notices, clock } = this.#store;
    const soon = new Date(clock().getTime() + REMIND_HOURS * 3_600_000).toISOString();
    for (const row of approvals.inState("pending")) {
      if (row.proposal_json !== null && row.expires_at <= soon && !approvals.isExpired(row)) notices.tell(`expires:${row.approval_id}`, "waits_for_you", `Request ${row.approval_id} (${aboutOf(row)}) waits for your decision until ${row.expires_at}.`, row.prospect_id);
    }
    for (const row of approvals.inState("expired")) {
      if (row.proposal_json !== null) notices.tell(`expired:${row.approval_id}`, "request_expired", `Request ${row.approval_id} (${aboutOf(row)}) ended ${row.decided_at === null ? "without an answer from you" : "before your approval was used"}. It was not carried out.`, row.prospect_id);
    }
    for (const { action, prospect, product, ended } of expiredOffers(new Memory(this.#store, registry))) {
      notices.tell(`offer:${action}:${product}`, "offer_expired", `The offer of ${product} to ${prospect} ended on ${ended.slice(0, 10)} without an acceptance.`, prospect);
    }
    resumeNextDay(this.#store);
  }

  // ---- Failures and limits -----------------------------------------------------------------------

  /**
   * A run whose attempts were used up by an outage goes on later, a few times. Every act in it is judged again. It is safe only while no
   * act of it has an unclear result; otherwise, and when trying cannot help, it is for the owner.
   */
  #failedRuns(): void {
    const { db, queue, notices, clock } = this.#store;
    const failed = db.all<{ run: string; prospect: string | null; failures: number; exhausted: number; unclear: number; at: string }>(
      `SELECT r.run_id AS run, r.prospect_id AS prospect, COUNT(*) AS failures, r.updated_at AS at, (SELECT exhausted FROM jobs WHERE run_id = r.run_id ORDER BY id DESC LIMIT 1) AS exhausted,
         EXISTS (SELECT 1 FROM action_ledger a WHERE a.run_id = r.run_id AND a.state IN ('in_progress', 'uncertain', 'needs_owner')) AS unclear
       FROM runs r JOIN jobs j ON j.run_id = r.run_id AND j.state = 'failed' WHERE r.state = 'failed' GROUP BY r.run_id ORDER BY r.rowid`);
    for (const { run, prospect, failures, exhausted, unclear, at } of failed) {
      const pause = exhausted === 1 && unclear === 0 ? REDRIVE_AFTER_MS[failures - 1] : undefined;
      if (pause === undefined) notices.tell(`failed:${run}:${failures}`, "run_failed", `Run ${run} failed${exhausted === 1 ? ` ${failures} times` : ""}${unclear === 1 ? ", the result of one of its acts is unclear," : ""} and does not go on by itself. "status" says why; "continue" lets it go on once the cause is repaired.`, prospect);
      else if (Date.parse(at) + pause <= clock().getTime()) queue.redrive(run);
    }
  }

  /** The work goes on by itself, but the owner should know why nothing happens. */
  #longWaits(): void {
    const { db, notices, wall, modelCalls } = this.#store;
    for (const { model, opened_at, closed_at } of modelCalls.breaker.all()) {
      if (closed_at !== null) notices.tell(`back:${model}:${closed_at}`, "model_back", `The model ${model} answers again since ${closed_at}, in real time. The work goes on.`);
      if (opened_at !== null) notices.tell(`paused:${model}:${opened_at}`, "model_paused", `The model ${model} does not answer. All agents have paused their requests to it since ${opened_at}, in real time. One request at a time tries whether it works again, and then the work goes on by itself.`);
    }
    for (const { waiting_for: what, run_after } of db.all<{ waiting_for: string; run_after: string | null }>(
      "SELECT waiting_for, MIN(j.run_after) AS run_after FROM runs r LEFT JOIN jobs j ON j.run_id = r.run_id AND j.state = 'pending' WHERE r.state = 'waiting' AND ((waiting_for GLOB 'model:*' AND waiting_for NOT GLOB 'model:*:paused') OR waiting_for GLOB 'budget:*') GROUP BY waiting_for")) {
      if (what.startsWith("budget:")) tellUsedUp(this.#store, what);
      else if (run_after !== null && Date.parse(run_after) > wall().getTime() + LONG_WAIT_MS) notices.tell(`${what}:${run_after}`, "quota_used", `The limit of the model provider is reached. The work goes on by itself at ${run_after}, in real time.`);
    }
  }

  // ---- The goal ----------------------------------------------------------------------------------

  /** Something is worked on, or is due now. The goal is looked at when that is done, so that one look sees all of it. */
  #isBusy(): boolean {
    const { db, clock, wall } = this.#store;
    return db.get("SELECT 1 FROM jobs WHERE state = 'running' OR (state = 'pending' AND run_after <= ? AND (due_at IS NULL OR due_at <= ?)) LIMIT 1", wall().toISOString(), clock().toISOString()) !== undefined;
  }

  /**
   * The heartbeat. Code looks at the plan, and wakes the lead only for something that it can do now: teams to give away or
   * questions to ask. The same state of the plan wakes it once a day, so a lead that does nothing is not asked in a circle.
   */
  #review(registry: Registry): void {
    const { db, schedule, notices, clock } = this.#store;
    const memory = new Memory(this.#store, registry);
    const { shortlist, research, outreach, owner_has_to_look } = new Sales(memory).plan();
    const told = new Map(ordersToLookAt(this.#store).map(({ prospect, why, ref }) => [`${prospect}:${why}`, ref]));
    for (const { prospect, why } of owner_has_to_look) notices.tell(told.get(`${prospect}:${why}`) ?? `look:${prospect}:${fingerprint(why).slice(0, 12)}`, "look_at", `${prospect}: ${why}.`, prospect);

    // New planning would only wait for the same limit, or do the same work twice.
    if (isPlanning(this.#store) || db.get("SELECT 1 FROM runs WHERE state = 'waiting' AND (waiting_for GLOB 'model:*' OR waiting_for GLOB 'budget:*')")) return;
    const questions = new Discovery(memory).ownerQuestions().filter(({ state }) => state === "open").map(({ id }) => id);
    const work = { research: shortlist.slice(0, research.may_be_given_now).map(({ prospect }) => prospect), outreach: outreach.map(({ prospect }) => prospect), questions };
    const day = clock().toISOString().slice(0, 10);
    const today = schedule.heartbeats(day);
    const none = Object.values(work).every((list) => list.length === 0);
    const digest = none ? "nothing" : fingerprint(work).slice(0, 16);
    if (today.some((beat) => beat.digest === digest)) return;
    if (none) return schedule.beat(day, digest, "nothing to give away and nothing to ask", null);
    if (today.filter(({ run_id }) => run_id !== null).length >= HEARTBEATS_A_DAY) {
      if (!today.some((beat) => beat.digest === "limit")) schedule.beat(day, "limit", `${HEARTBEATS_A_DAY} planning runs are the limit for one day`, null);
      return;
    }
    const run = wakeLead(this.#store, registry, "heartbeat", `${day}:${digest}`);
    schedule.beat(day, digest, run === undefined ? "there is work, but no lead is active" : `to research ${work.research.length}, to write to ${work.outreach.length}, to ask the owner ${work.questions.length}`, run ?? null);
  }
}
