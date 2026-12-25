import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { canonicalJson, fingerprint, type Clock } from "../util.ts";
import type { Db } from "./db.ts";

export interface SessionRow {
  seq: number;
  run_id: string;
  /** What start_session said, without the token. */
  request_json: string;
  world_url: string;
  /** Sealed. null once the session is over, or when none came. */
  world_token: string | null;
  /** Why the address or the token of the world cannot be used. */
  world_problem: string | null;
  virtual_now: string | null;
  /** stopped: by the simulation or the owner. ended: a newer session has replaced it. */
  state: "open" | "stopped" | "ended";
  stop_reason: string | null;
  started_at: string;
  ended_at: string | null;
  archive: string | null;
}

export interface NewSession { runId: string; request: unknown; worldUrl: string; worldToken: string | null; worldProblem: string | null; virtualNow: Date | null }
export type AnsweredTool = "start_session" | "deliver" | "stop";

/** What belongs to one simulation, in an order in which it can be deleted. A new session starts without it. */
export const SESSION_TABLES = [
  "pipeline_history", "sightings", "pipeline",
  "offers", "reviews", "delivery_history", "deliveries", "closed_pilots", "action_history", "approvals", "action_ledger", "graph_writes", "graph_checkpoints", "agent_runs", "trace_steps", "retired_stage_checkpoints",
  "memory_tombstones", "memory_entries", "prospect_controls", "owner_notices", "schedule_state", "heartbeats", "forecasts", "owner_reports", "market_facts", "jobs", "runs", "inbound_events",
] as const;
/** What outlives a simulation. */
export const KEPT_TABLES = ["schema_migrations", "sessions", "contract_answers", "endpoint_messages", "kill_switch", "owner_commands", "model_calls", "model_blocks", "model_breakers"] as const;

/** The simulations this operator has worked for, and the first answer to every call that must not act twice. */
export class Sessions {
  #db: Db;
  #wall: Clock;
  constructor(db: Db, wall: Clock) { this.#db = db; this.#wall = wall; }

  /** The newest session, also when it is stopped. */
  current(): SessionRow | undefined {
    return this.#db.get<SessionRow>("SELECT * FROM sessions ORDER BY seq DESC LIMIT 1");
  }

  byRun(runId: string): SessionRow | undefined {
    return this.#db.get<SessionRow>("SELECT * FROM sessions WHERE run_id = ?", runId);
  }

  all(): SessionRow[] {
    return this.#db.all<SessionRow>("SELECT * FROM sessions ORDER BY seq");
  }

  /** The first answer to this call. same: false when the repeat says something else than the first call did. */
  answered(session: string, tool: AnsweredTool, key: string, request: unknown): { answer: Record<string, unknown>; same: boolean } | undefined {
    const row = this.#db.get<{ sha256: string; answer_json: string }>("SELECT sha256, answer_json FROM contract_answers WHERE session = ? AND tool = ? AND key = ?", session, tool, key);
    if (!row) return undefined;
    this.#db.run("UPDATE contract_answers SET repeats = repeats + 1 WHERE session = ? AND tool = ? AND key = ?", session, tool, key);
    return { answer: JSON.parse(row.answer_json) as Record<string, unknown>, same: row.sha256 === fingerprint(request) };
  }

  /** Belongs in the transaction with what the call did, so there is never one without the other. */
  remember(session: string, tool: AnsweredTool, key: string, request: unknown, answer: Record<string, unknown>): void {
    this.#db.run("INSERT INTO contract_answers (session, tool, key, sha256, answer_json, at) VALUES (?, ?, ?, ?, ?, ?)", session, tool, key, fingerprint(request), canonicalJson(answer), this.#now());
  }

  /** Another first answer, because the work was done before it went out. false: a repeat has had the earlier one already, and that one stays. */
  settle(session: string, tool: AnsweredTool, key: string, answer: Record<string, unknown>): boolean {
    return this.#db.run("UPDATE contract_answers SET answer_json = ? WHERE session = ? AND tool = ? AND key = ? AND repeats = 0", canonicalJson(answer), session, tool, key).changes === 1;
  }

  /**
   * Opens a session with an empty business: no event, memory, act or approval of an earlier one is left. What was there is first
   * copied to a file of its own. The kill switch, the owner's commands and the requests already sent to a model provider stay.
   * No work may be running. A worker that still is cannot write any more, because its lease is gone.
   */
  open(next: NewSession, commit: () => void): SessionRow {
    this.#db.run("UPDATE sessions SET world_token = NULL WHERE state <> 'ended'");
    const archive = this.#db.get("SELECT 1 FROM inbound_events LIMIT 1") ? this.#copy() : null;
    return this.#db.tx(() => {
      const now = this.#now();
      this.#db.run("UPDATE sessions SET state = 'ended', world_token = NULL, ended_at = COALESCE(ended_at, ?), archive = ? WHERE state <> 'ended'", now, archive);
      this.#db.run("UPDATE model_calls SET archived = 1, run_id = NULL WHERE archived = 0");
      for (const table of SESSION_TABLES) this.#db.run(`DELETE FROM ${table}`);
      this.#db.run("INSERT INTO sessions (run_id, request_json, world_url, world_token, world_problem, virtual_now, state, started_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)",
        next.runId, canonicalJson(next.request), next.worldUrl, next.worldToken, next.worldProblem, next.virtualNow?.toISOString() ?? null, now);
      commit();
      return this.current()!;
    });
  }

  /** Moves business time forward. It never goes back: an event that was overtaken does not make later ones unhappen. */
  advance(to: Date | null): void {
    if (to) this.#db.run("UPDATE sessions SET virtual_now = MAX(COALESCE(virtual_now, ''), ?) WHERE state <> 'ended'", to.toISOString());
  }

  /** Nothing is written to the world of this session any more. Only a new session starts work again. */
  stop(reason: string): void {
    this.#db.run("UPDATE sessions SET state = 'stopped', stop_reason = ?, ended_at = ? WHERE state = 'open'", reason.slice(0, 300), this.#now());
  }

  /** A complete copy of the database next to it, for this user only. */
  #copy(): string {
    const dir = join(dirname(this.#db.path), "sessions");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const session = this.current();
    const name = `${this.#now().replaceAll(/[:.]/g, "-")}-${session ? fingerprint(session.run_id).slice(0, 12) : "before-any"}`;
    let path = join(dir, `${name}.db`);
    for (let n = 2; existsSync(path); n++) path = join(dir, `${name}-${n}.db`);
    this.#db.run("VACUUM INTO ?", path);
    chmodSync(path, 0o600);
    // The copy holds no token, not even a sealed one. The call that opens the next session is still unanswered here.
    const copy = new DatabaseSync(path);
    copy.exec("PRAGMA secure_delete = ON; DELETE FROM endpoint_messages WHERE sealed_item IS NOT NULL");
    copy.close();
    return path;
  }

  #now(): string {
    return this.#wall().toISOString();
  }
}

/** The time of the current simulation. undefined: there is none, or it sent no time that can be read. */
export function marketTime(db: Db): Date | undefined {
  const row = db.get<{ virtual_now: string | null }>("SELECT virtual_now FROM sessions ORDER BY seq DESC LIMIT 1");
  return row?.virtual_now ? new Date(row.virtual_now) : undefined;
}

/** When the current session began, in real time. It stands in for a business time that nobody has told us. */
export function frozenTime(db: Db): Date | undefined {
  const row = db.get<{ started_at: string }>("SELECT started_at FROM sessions ORDER BY seq DESC LIMIT 1");
  return row && new Date(row.started_at);
}
