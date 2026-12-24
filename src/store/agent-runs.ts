import { canonicalJson, sha256Hex, type Clock } from "../util.ts";
import type { Db } from "./db.ts";

export interface AgentRunRow {
  run_id: string;
  agent_id: string;
  prospect_id: string | null;
  generation: number;
  /** null while the run is unfinished, and after a request to forget. */
  result_json: string | null;
  started_at: string;
  finished_at: string | null;
}

export type TraceKind = "started" | "resumed" | "state_discarded" | "context" | "model" | "tool" | "waiting" | "authorized" | "review" | "finished";
export interface TraceStep { kind: TraceKind; detail: Record<string, unknown>; business_at: string; at: string }

/** The graph state was discarded while a worker still used it. The run starts again from its event. */
export class StateDiscardedError extends Error {}

/** What an agent's run leaves behind: its result and trace, and until it succeeds the graph state. Callers provide the lease. */
export class AgentRuns {
  #db: Db;
  #clock: Clock;
  #wall: Clock;
  constructor(db: Db, clock: Clock, wall: Clock) { this.#db = db; this.#clock = clock; this.#wall = wall; }

  get(runId: string): AgentRunRow | undefined {
    return this.#db.get<AgentRunRow>("SELECT * FROM agent_runs WHERE run_id = ?", runId);
  }

  /** Records which agent works on the run, or returns what was recorded when it started. */
  start(runId: string, agentId: string, prospect: string | null): { row: AgentRunRow; first: boolean } {
    const { changes } = this.#db.run("INSERT OR IGNORE INTO agent_runs (run_id, agent_id, prospect_id, started_at) VALUES (?, ?, ?, ?)", runId, agentId, prospect, this.#clock().toISOString());
    return { row: this.get(runId)!, first: changes === 1 };
  }

  /** Call together with RunQueue.succeed(): a run that succeeded has a result and no graph state. */
  finish(runId: string, result: unknown): void {
    this.#deleteGraph(runId);
    this.#db.run("UPDATE agent_runs SET result_json = ?, finished_at = ? WHERE run_id = ?", canonicalJson(result), this.#clock().toISOString(), runId);
  }

  /** Throws when the state a worker holds is no longer the one to save. */
  check(runId: string, generation: number): void {
    if (this.get(runId)?.generation !== generation) throw new StateDiscardedError(`the state of ${runId} was discarded; the run starts again from its event`);
  }

  /** The run starts again from its event. The action ledger still knows what was sent. */
  discardGraph(runId: string): void {
    this.#deleteGraph(runId);
    this.#db.run("UPDATE agent_runs SET generation = generation + 1 WHERE run_id = ?", runId);
  }

  /** False when anything in the saved graph state is not what was written. */
  isIntact(runId: string): boolean {
    const checkpoints = this.#db.all<CheckpointRow>("SELECT * FROM graph_checkpoints WHERE run_id = ?", runId);
    const writes = this.#db.all<WriteRow>("SELECT * FROM graph_writes WHERE run_id = ?", runId);
    return checkpoints.every((row) => row.sha256 === checkpointHash(row)) && writes.every((row) => row.sha256 === writeHash(row));
  }

  /**
   * Acts that this run has sent, or may have sent, although its graph state is gone. Starting again could repeat them under
   * another name, which the ledger cannot recognise.
   */
  actsWithoutState(runId: string): number {
    if (this.#db.get("SELECT 1 FROM graph_checkpoints WHERE run_id = ?", runId)) return 0;
    return this.#db.get<{ n: number }>("SELECT COUNT(*) AS n FROM action_ledger WHERE run_id = ? AND state NOT IN ('pending', 'failed')", runId)!.n;
  }

  /**
   * Discards what runs about this prospect have read and concluded. Runs without a prospect are included, because the lead
   * sees work about all of them. A trace names entries only, so it stays.
   */
  forget(prospect: string): void {
    for (const { run_id } of this.#db.all<{ run_id: string }>("SELECT run_id FROM agent_runs WHERE prospect_id IS NULL OR prospect_id = ?", prospect)) {
      this.discardGraph(run_id);
      this.#db.run("UPDATE agent_runs SET result_json = NULL WHERE run_id = ?", run_id);
    }
  }

  /** detail must hold references, names, counts and reasons of ours. Never what a prospect or a model wrote. */
  addStep(runId: string, kind: TraceKind, detail: Record<string, unknown>): void {
    this.#db.run("INSERT INTO trace_steps (run_id, kind, detail_json, business_at, at) VALUES (?, ?, ?, ?, ?)", runId, kind, canonicalJson(detail), this.#clock().toISOString(), this.#wall().toISOString());
  }

  steps(runId: string): TraceStep[] {
    return this.#db.all<Omit<TraceStep, "detail"> & { detail_json: string }>("SELECT kind, detail_json, business_at, at FROM trace_steps WHERE run_id = ? ORDER BY id", runId)
      .map(({ kind, detail_json, business_at, at }) => ({ kind, detail: JSON.parse(detail_json) as Record<string, unknown>, business_at, at }));
  }

  #deleteGraph(runId: string): void {
    this.#db.run("DELETE FROM graph_checkpoints WHERE run_id = ?", runId);
    this.#db.run("DELETE FROM graph_writes WHERE run_id = ?", runId);
  }
}

export interface CheckpointRow { run_id: string; ns: string; checkpoint_id: string; parent_id: string | null; type: string; checkpoint: Uint8Array; metadata: Uint8Array; sha256: string }
export interface WriteRow { run_id: string; ns: string; checkpoint_id: string; task_id: string; idx: number; task_path: string; channel: string; type: string; value: Uint8Array; sha256: string }

export function checkpointHash({ run_id, ns, checkpoint_id, parent_id, type, checkpoint, metadata }: Omit<CheckpointRow, "sha256">): string {
  return sha256Hex([run_id, ns, checkpoint_id, parent_id ?? "", type, sha256Hex(checkpoint), sha256Hex(metadata)].join("\n"));
}

export function writeHash({ run_id, ns, checkpoint_id, task_id, idx, task_path, channel, type, value }: Omit<WriteRow, "sha256">): string {
  return sha256Hex([run_id, ns, checkpoint_id, task_id, idx, task_path, channel, type, sha256Hex(value)].join("\n"));
}
