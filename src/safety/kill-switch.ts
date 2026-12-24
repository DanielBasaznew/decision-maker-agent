// Adapted from Week 2 verified-delivery-harness, src/safety/kill-switch.ts @ 4d20e97: a stop kept in SQLite, so it survives a
// restart and is seen by every process. Changed here: only the owner can end it, and only the stop they have seen. The record
// is append-only. The environment settings, the stop of a single run and the listeners were not taken over: the queue, the
// ledgers and the worker read this one record themselves.
import { StoppedError } from "../errors.ts";
import { OwnerProof } from "../owner/boundary.ts";
import type { Db } from "../store/db.ts";
import type { Clock } from "../util.ts";

export interface SwitchRow { id: number; stopped: 0 | 1; reason: string; set_by: string; command_id: string | null; at: string }

/** Whether the operator may work. Every worker, model call and outside act checks it, in the transaction that starts them. */
export class KillSwitch {
  #db: Db;
  #wall: Clock;
  constructor(db: Db, wall: Clock) { this.#db = db; this.#wall = wall; }

  /** The stop in force, or undefined. An unreadable record throws, so nothing goes on. */
  current(): SwitchRow | undefined {
    return this.ownerStop() ?? this.#sessionStop();
  }

  /** The stop that only the owner can end, if there is one. */
  ownerStop(): SwitchRow | undefined {
    const row = this.#db.get<SwitchRow>("SELECT * FROM kill_switch ORDER BY id DESC LIMIT 1");
    return row?.stopped === 1 ? row : undefined;
  }

  /** A simulation that was stopped stays stopped, also after the owner has resumed the operator for the next one. */
  #sessionStop(): SwitchRow | undefined {
    const row = this.#db.get<{ run_id: string; stop_reason: string; ended_at: string }>("SELECT run_id, stop_reason, ended_at FROM sessions WHERE state = 'stopped'");
    return row && { id: 0, stopped: 1, reason: row.stop_reason, set_by: `the end of session ${row.run_id}`, command_id: null, at: row.ended_at };
  }

  assertRunning(): void {
    const stop = this.current();
    if (stop) throw new StoppedError(`stopped by ${stop.set_by} at ${stop.at}`);
  }

  /** Anybody who runs the operator may stop it. A second stop changes nothing. */
  stop(by: string, reason: string, commandId: string | null = null): SwitchRow {
    return this.#db.tx(() => {
      if (!this.ownerStop()) this.#add(1, reason, by, commandId);
      return this.ownerStop()!;
    });
  }

  /** The proof must name the stop in force, so an old or repeated command cannot end a later stop. */
  resume(proof: OwnerProof): void {
    const { stop, reason } = OwnerProof.read(proof, "resume");
    this.#db.tx(() => {
      const current = this.ownerStop();
      if (current?.id !== stop) throw new Error(current ? `stop ${stop} is over; the stop in force is ${current.id}` : "nothing is stopped");
      this.#add(0, reason, proof.owner, proof.commandId);
    });
  }

  history(): SwitchRow[] {
    return this.#db.all<SwitchRow>("SELECT * FROM kill_switch ORDER BY id");
  }

  #add(stopped: 0 | 1, reason: string, by: string, commandId: string | null): void {
    this.#db.run("INSERT INTO kill_switch (stopped, reason, set_by, command_id, at) VALUES (?, ?, ?, ?, ?)", stopped, reason.slice(0, 300), by, commandId, this.#wall().toISOString());
  }
}
