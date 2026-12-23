// Adapted from CheckpointRepo in Week 2 verified-delivery-harness, src/store/jobs.ts @ 4d20e97.
// Changed here: rows are ordered and hashed, and a damaged checkpoint is repeated instead of trusted.
import { canonicalJson, sha256Hex, type Clock } from "../util.ts";
import type { Db } from "./db.ts";

export interface Checkpoint {
  seq: number;
  stage: string;
  output: unknown;
}

export class CheckpointStore {
  #db: Db;
  #clock: Clock;
  constructor(db: Db, clock: Clock) { this.#db = db; this.#clock = clock; }

  /** Call inside RunQueue.fenced(), together with any local change that belongs to the stage. */
  save(runId: string, stage: string, output: unknown): void {
    const json = canonicalJson(output);
    this.#db.run(
      `INSERT INTO checkpoints (run_id, seq, stage, output_json, sha256, created_at)
       VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM checkpoints WHERE run_id = ?), ?, ?, ?, ?)`,
      runId, runId, stage, json, hash(runId, stage, json), this.#clock().toISOString());
  }

  /**
   * The finished stages to skip, in order. It stops at the first stage whose newest checkpoint is missing, damaged or
   * older than that of the stage before it, because every later stage was built on what is now being repeated.
   */
  completed(runId: string, stages: readonly string[]): Checkpoint[] {
    const rows = this.#db.all<{ seq: number; stage: string; output_json: string; sha256: string }>("SELECT * FROM checkpoints WHERE run_id = ? ORDER BY seq", runId);
    const done: Checkpoint[] = [];
    for (const stage of stages) {
      const row = rows.findLast((candidate) => candidate.stage === stage);
      if (!row || row.seq <= (done.at(-1)?.seq ?? 0) || row.sha256 !== hash(runId, stage, row.output_json)) break;
      done.push({ seq: row.seq, stage, output: JSON.parse(row.output_json) });
    }
    return done;
  }
}

function hash(runId: string, stage: string, json: string): string {
  return sha256Hex([runId, stage, json].join("\n"));
}
