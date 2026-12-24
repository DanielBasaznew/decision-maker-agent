import { canonicalJson, type Clock } from "../util.ts";
import type { Db } from "./db.ts";

/**
 * new                 found, and nobody has read its listing yet
 * qualified           what has to be known before the first message is known, and fits at least one product
 * insufficient        no product fits yet, and at least one may still fit
 * rejected            a known fact rules out every product
 * possible_duplicate  looks like a team we know. The owner says whether it is; until then nothing is done with it.
 * closed              opted out, forgotten on request, or confirmed as a duplicate
 */
export const STAGES = ["new", "qualified", "insufficient", "rejected", "possible_duplicate", "closed"] as const;
export type Stage = (typeof STAGES)[number];

export interface TeamRow {
  prospect_id: string;
  /** Hashes, so a team that was forgotten can still be recognised without keeping its name. */
  name_key: string;
  domain_key: string | null;
  /** The team it may be a second record of. */
  same_as: string | null;
  confirmed_same: 0 | 1;
  found_at: string;
}

export interface StageRow { stage: Stage; product: string | null; detail_json: string | null; run_id: string | null; at: string }

/** Which teams we have found, under which records, and every change of their stage. Callers provide the transaction. Times are business time. */
export class Pipeline {
  #db: Db;
  #clock: Clock;
  constructor(db: Db, clock: Clock) { this.#db = db; this.#clock = clock; }

  get(prospect: string): TeamRow | undefined {
    return this.#db.get<TeamRow>("SELECT * FROM pipeline WHERE prospect_id = ?", prospect);
  }

  /** In the order they were found. */
  all(): TeamRow[] {
    return this.#db.all<TeamRow>("SELECT * FROM pipeline ORDER BY found_at, prospect_id");
  }

  add(team: Omit<TeamRow, "confirmed_same" | "found_at">): void {
    this.#db.run("INSERT INTO pipeline (prospect_id, name_key, domain_key, same_as, found_at) VALUES (?, ?, ?, ?, ?)", team.prospect_id, team.name_key, team.domain_key, team.same_as, this.#now());
  }

  /** The owner's answer about a possible duplicate. False when there was no such question. */
  decide(prospect: string, same: boolean): boolean {
    return this.#db.run(`UPDATE pipeline SET ${same ? "confirmed_same = 1" : "same_as = NULL"} WHERE prospect_id = ? AND same_as IS NOT NULL AND confirmed_same = 0`, prospect).changes === 1;
  }

  /** Which team a directory's record is about, if it was seen before. */
  seen(directory: string, record: string): string | undefined {
    return this.#db.get<{ prospect_id: string }>("SELECT prospect_id FROM sightings WHERE directory = ? AND record = ?", directory, record)?.prospect_id;
  }

  see(directory: string, record: string, prospect: string): void {
    this.#db.run("INSERT INTO sightings (directory, record, prospect_id, first_seen_at) VALUES (?, ?, ?, ?)", directory, record, prospect, this.#now());
  }

  /** Oldest first. */
  history(prospect: string): StageRow[] {
    return this.#db.all<StageRow>("SELECT stage, product, detail_json, run_id, at FROM pipeline_history WHERE prospect_id = ? ORDER BY id", prospect);
  }

  /** Adds a line only when something is different from the last one. detail names facts, products and entries, never what somebody wrote. */
  record(prospect: string, now: { stage: Stage; product: string | null; detail: unknown }, runId: string | null): void {
    const detail = canonicalJson(now.detail);
    const last = this.history(prospect).at(-1);
    if (last?.stage === now.stage && last.product === now.product && last.detail_json === detail) return;
    this.#db.run("INSERT INTO pipeline_history (prospect_id, stage, product, detail_json, run_id, at) VALUES (?, ?, ?, ?, ?, ?)", prospect, now.stage, now.product, detail, runId, this.#now());
  }

  /** What we concluded about a team goes when something about it is forgotten. That it was found stays. */
  forget(prospect: string): void {
    this.#db.run("UPDATE pipeline_history SET detail_json = NULL, product = NULL WHERE prospect_id = ?", prospect);
  }

  #now(): string {
    return this.#clock().toISOString();
  }
}
