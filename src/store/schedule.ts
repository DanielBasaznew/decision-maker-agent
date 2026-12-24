import { canonicalJson, type Clock } from "../util.ts";
import type { Db } from "./db.ts";

export interface Forecast { week: number; measure: string; expected: number; /** How many there were already. */ baseline: number; /** null: its time is not over. */ actual: number | null; reason: string | null; made_at: string; until: string }
export interface Heartbeat { day: string; digest: string; why: string; run_id: string | null; at: string }

/** What the scheduler has seen and written. Everything it decides is worked out from the other records (src/schedule/). Callers provide the transaction. Times are business time. */
export class Schedule {
  #db: Db;
  #clock: Clock;
  constructor(db: Db, clock: Clock) { this.#db = db; this.#clock = clock; }

  seen(name: "records" | "cycle_start"): string | undefined {
    return this.#db.get<{ value: string }>("SELECT value FROM schedule_state WHERE name = ?", name)?.value;
  }
  see(name: "records" | "cycle_start", value: string): void {
    this.#db.run("INSERT INTO schedule_state (name, value, at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value, at = excluded.at", name, value, this.#now());
  }

  /** The heartbeats of one day, or of all. */
  heartbeats(day?: string): Heartbeat[] {
    return this.#db.all<Heartbeat>("SELECT day, digest, why, run_id, at FROM heartbeats WHERE ?1 IS NULL OR day = ?1 ORDER BY id", day ?? null);
  }
  beat(day: string, digest: string, why: string, runId: string | null): void {
    this.#db.run("INSERT INTO heartbeats (day, digest, why, run_id, at) VALUES (?, ?, ?, ?, ?)", day, digest, why, runId, this.#now());
  }

  /** One for each measure and week. It cannot be changed afterwards, or it would be no forecast. */
  forecast(week: number, until: Date, expected: Readonly<Record<string, number>>, baseline: Readonly<Record<string, number>>, reason: string, runId: string): void {
    for (const [measure, number] of Object.entries(expected)) {
      this.#db.run("INSERT INTO forecasts (week, measure, expected, baseline, reason, run_id, made_at, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", week, measure, number, baseline[measure]!, reason, runId, this.#now(), until.toISOString());
    }
  }
  score(week: number, measure: string, actual: number): void {
    this.#db.run("UPDATE forecasts SET actual = ?, scored_at = ? WHERE week = ? AND measure = ? AND actual IS NULL", actual, this.#now(), week, measure);
  }
  forecasts(): Forecast[] {
    return this.#db.all<Forecast>("SELECT week, measure, expected, baseline, actual, reason, made_at, until FROM forecasts ORDER BY week, rowid");
  }
  /** The lead has seen work about every team, so its reasons may repeat something of the one that is forgotten. The numbers name nobody. */
  forget(): void { this.#db.run("UPDATE forecasts SET reason = NULL WHERE reason IS NOT NULL"); }

  report(week: number, report: unknown): void {
    this.#db.run("INSERT INTO owner_reports (week, report_json, at) VALUES (?, ?, ?)", week, canonicalJson(report), this.#now());
  }
  /** The newest report, or the one of a week. */
  lastReport<T>(week?: number): T | undefined {
    const row = this.#db.get<{ report_json: string }>("SELECT report_json FROM owner_reports WHERE ?1 IS NULL OR week = ?1 ORDER BY week DESC LIMIT 1", week ?? null);
    return row && JSON.parse(row.report_json) as T;
  }

  #now(): string { return this.#clock().toISOString(); }
}
