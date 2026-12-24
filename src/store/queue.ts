// Adapted from Week 2 verified-delivery-harness, src/store/jobs.ts and src/store/messages.ts @ 4d20e97: leases, a fresh token
// for each claim, refunded attempts, duplicate counting. Changed here: work is keyed by run instead of order, the run and its
// job change state in one transaction, a repeated event with other content is refused, a job whose worker keeps dying is
// stopped, and every write by a worker that lost its lease throws instead of returning false.
import { randomUUID } from "node:crypto";
import { canonicalJson, fingerprint, type Clock } from "../util.ts";
import type { KillSwitch } from "../safety/kill-switch.ts";
import type { Db } from "./db.ts";

export type RunState = "queued" | "running" | "waiting" | "succeeded" | "failed";

export interface RunRow {
  run_id: string;
  event: number;
  /** Whom the event is about, if it names one. */
  prospect_id: string | null;
  workflow: string;
  state: RunState;
  waiting_for: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface JobRow {
  id: number;
  run_id: string;
  state: "pending" | "running" | "done" | "failed";
  attempts: number;
  max_attempts: number;
  /** Claims that ended because the worker stopped. They do not use up an attempt, but they are limited too. */
  interruptions: number;
  /** Pauses until a known time, for example for a model's quota. They do not use up an attempt, but they are limited too. */
  waits: number;
  /** Real time. */
  run_after: string;
  /** Business time, for work that is planned for later. */
  due_at: string | null;
  /** 1: it failed because its attempts were used up, so trying later can help. */
  exhausted: 0 | 1;
  lease_owner: string | null;
  lease_token: string | null;
  lease_expires_at: string | null;
  last_error: string | null;
}

export interface InboundEvent {
  /** Who sent it. Event IDs are unique only within one source. */
  source: string;
  eventId: string;
  kind: string;
  payload: unknown;
}

/** One claim of one job. The token proves the claim; a later claim of the same job has another one. */
export interface Lease {
  jobId: number;
  token: string;
}

export interface Claim {
  lease: Lease;
  job: JobRow;
  run: RunRow;
  event: InboundEvent;
}

export class EventConflictError extends Error {}
export class LeaseLostError extends Error {}

const MAX_INTERRUPTIONS = 10;
const MAX_WAITS = 30;

export class RunQueue {
  #db: Db;
  #clock: Clock;
  #wall: Clock;
  #switch: KillSwitch;
  /** Events and runs carry business time, jobs and leases real time. */
  constructor(db: Db, clock: Clock, wall: Clock, killSwitch: KillSwitch) { this.#db = db; this.#clock = clock; this.#wall = wall; this.#switch = killSwitch; }

  /**
   * Stores an event together with the run and the job it starts, so an accepted event cannot lose its work.
   * A repeat returns the first run. The same ID with other content is refused: one of the two would be lost silently.
   * dueAt: business time before which the work does not start.
   */
  accept(event: InboundEvent, work: { workflow: string; maxAttempts: number; dueAt?: Date }): { runId: string; duplicate: boolean } {
    const hash = fingerprint([event.kind, event.payload]);
    return this.#db.tx(() => {
      const known = this.#db.get<{ id: number; payload_sha256: string; run_id: string }>(
        "SELECT e.id, e.payload_sha256, r.run_id FROM inbound_events e JOIN runs r ON r.event = e.id WHERE e.source = ? AND e.event_id = ?", event.source, event.eventId);
      if (known) {
        if (known.payload_sha256 !== hash) throw new EventConflictError(`event ${event.eventId} from ${event.source} was already received with different content`);
        this.#db.run("UPDATE inbound_events SET duplicate_count = duplicate_count + 1 WHERE id = ?", known.id);
        return { runId: known.run_id, duplicate: true };
      }
      const now = this.#businessNow();
      const id = this.#db.run("INSERT INTO inbound_events (source, event_id, kind, payload_json, payload_sha256, received_at) VALUES (?, ?, ?, ?, ?, ?)",
        event.source, event.eventId, event.kind, canonicalJson(event.payload), hash, now).lastInsertRowid;
      const runId = `run_${fingerprint([event.source, event.eventId]).slice(0, 24)}`;
      this.#db.run("INSERT INTO runs (run_id, event, workflow, prospect_id, state, created_at, updated_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)", runId, id, work.workflow, prospectOf(event.payload), now, now);
      this.#enqueue(runId, work.maxAttempts, work.dueAt);
      return { runId, duplicate: false };
    });
  }

  run(runId: string): RunRow | undefined {
    return this.#db.get<RunRow>("SELECT * FROM runs WHERE run_id = ?", runId);
  }

  /** Failed and waiting runs need somebody's attention, so they can be listed. They are never deleted. */
  runsIn(state: RunState): RunRow[] {
    return this.#db.all<RunRow>("SELECT * FROM runs WHERE state = ? ORDER BY created_at, run_id", state);
  }

  /** All jobs a run has had, oldest first. */
  jobs(runId: string): JobRow[] {
    return this.#db.all<JobRow>("SELECT * FROM jobs WHERE run_id = ? ORDER BY id", runId);
  }

  /**
   * Takes the next job that is due, after returning jobs of stopped workers to the queue. At most one caller gets each job.
   * Nobody gets one while the kill switch is on; the jobs stay as they are. A job waits while another run about the same prospect
   * is being worked on, so two agents never act on the same conversation at once. Other prospects go on meanwhile. The same holds
   * for agents that work on the business as a whole: two of them would plan the same work.
   */
  claim(owner: string, leaseMs: number): Claim | undefined {
    return this.#db.tx(() => {
      if (this.#switch.current()) return undefined;
      this.#reclaimExpired();
      const now = this.#now();
      const job = this.#db.get<JobRow>(
        `UPDATE jobs SET state = 'running', attempts = attempts + 1, lease_owner = ?, lease_token = ?, lease_expires_at = ?, updated_at = ?
         WHERE id = (
           SELECT j.id FROM jobs j JOIN runs r USING (run_id) WHERE j.state = 'pending' AND j.run_after <= ? AND (j.due_at IS NULL OR j.due_at <= ?)
             AND (r.prospect_id IS NULL OR NOT EXISTS (SELECT 1 FROM runs other WHERE other.prospect_id = r.prospect_id AND other.state = 'running'))
             AND (r.prospect_id IS NOT NULL OR r.workflow <> 'agent' OR NOT EXISTS (SELECT 1 FROM runs other WHERE other.prospect_id IS NULL AND other.workflow = 'agent' AND other.state = 'running'))
           ORDER BY j.run_after, j.id LIMIT 1) RETURNING *`,
        owner, randomUUID(), this.#now(leaseMs), now, now, this.#businessNow());
      if (!job) return undefined;
      this.#setRun(job.run_id, "running");
      const run = this.run(job.run_id)!;
      const event = this.#db.get<{ source: string; event_id: string; kind: string; payload_json: string }>("SELECT * FROM inbound_events WHERE id = ?", run.event)!;
      return {
        lease: { jobId: job.id, token: job.lease_token! }, job, run,
        event: { source: event.source, eventId: event.event_id, kind: event.kind, payload: JSON.parse(event.payload_json) },
      };
    });
  }

  /** Runs a write only while this claim is current and unexpired and the kill switch is off, in one transaction with that check. */
  fenced<T>(lease: Lease, write: () => T): T {
    return this.#held(lease, () => { this.#switch.assertRunning(); return write(); });
  }

  #held<T>(lease: Lease, write: () => T): T {
    return this.#db.tx(() => {
      if (!this.isLive(lease.token)) throw new LeaseLostError(`job ${lease.jobId} is no longer held by this worker`);
      return write();
    });
  }

  isLive(token: string): boolean {
    return this.#db.get("SELECT 1 FROM jobs WHERE state = 'running' AND lease_token = ? AND lease_expires_at > ?", token, this.#now()) !== undefined;
  }

  renew(lease: Lease, leaseMs: number): void {
    this.#held(lease, () => this.#db.run("UPDATE jobs SET lease_expires_at = ? WHERE id = ?", this.#now(leaseMs), lease.jobId));
  }

  succeed(lease: Lease): void {
    this.#finish(lease, "done", "succeeded");
  }

  /** Ends the run as failed. Its event, graph state and actions stay, and redrive() can continue it. */
  fail(lease: Lease, error: string, exhausted = false): void {
    this.#finish(lease, "failed", "failed", { error, exhausted });
  }

  /** Ends this job; resume() starts a new one when what the run waits for has happened. */
  wait(lease: Lease, waitingFor: string, reason: string): void {
    this.#finish(lease, "done", "waiting", { error: reason, waitingFor });
  }

  /**
   * Parks the run until a moment of real time. It stays in the state "waiting" with its job, so nothing is lost by a restart,
   * and claim() takes it when the time has come. It uses no attempt. A run that keeps being parked is failed in the end.
   */
  waitUntil(lease: Lease, waitingFor: string, reason: string, until: Date): "waiting" | "failed" {
    return this.fenced(lease, () => {
      const job = this.#db.get<JobRow>("SELECT * FROM jobs WHERE id = ?", lease.jobId)!;
      if (job.waits >= MAX_WAITS) {
        this.fail(lease, `stopped after waiting ${job.waits} times: ${reason}`, true);
        return "failed";
      }
      this.#requeue(job, { error: reason, attempts: job.attempts - 1, interruptions: job.interruptions, runAfter: until.toISOString() });
      this.#db.run("UPDATE jobs SET waits = waits + 1 WHERE id = ?", job.id);
      this.#setRun(job.run_id, "waiting", { error: reason, waitingFor });
      return "waiting";
    });
  }

  /** When the next job is due, in real time. A caller sleeps until then instead of asking again and again. Jobs planned for a later business time are left out. */
  nextDue(): Date | undefined {
    const row = this.#db.get<{ at: string | null }>("SELECT MIN(CASE state WHEN 'pending' THEN run_after ELSE lease_expires_at END) AS at FROM jobs WHERE state IN ('pending', 'running') AND (due_at IS NULL OR due_at <= ?)", this.#businessNow());
    return row?.at ? new Date(row.at) : undefined;
  }

  /** Queues the job again after a pause, or fails the run when its attempts are used up. */
  retry(lease: Lease, error: string, pauseMs: number): "queued" | "failed" {
    return this.fenced(lease, () => {
      const job = this.#db.get<JobRow>("SELECT * FROM jobs WHERE id = ?", lease.jobId)!;
      if (job.attempts >= job.max_attempts) {
        this.fail(lease, `stopped after ${job.attempts} attempts: ${error}`, true);
        return "failed";
      }
      this.#requeue(job, { error, attempts: job.attempts, interruptions: job.interruptions, runAfter: this.#now(pauseMs) });
      return "queued";
    });
  }

  /** Gives the job back unfinished, for an orderly shutdown. The only change a worker may make while the kill switch is on. */
  release(lease: Lease): void {
    this.#held(lease, () => {
      const job = this.#db.get<JobRow>("SELECT * FROM jobs WHERE id = ?", lease.jobId)!;
      this.#requeue(job, { error: job.last_error, attempts: job.attempts - 1, interruptions: job.interruptions, runAfter: this.#now() });
    });
  }

  /** Queues every run that waits for this. Returns how many. */
  resume(waitingFor: string): number {
    return this.#db.tx(() => {
      const runs = this.#db.all<RunRow>("SELECT * FROM runs WHERE state = 'waiting' AND waiting_for = ?", waitingFor);
      for (const run of runs) {
        // A run that waits for a known time still has its job.
        const parked = this.#db.run("UPDATE jobs SET run_after = ?, updated_at = ? WHERE run_id = ? AND state = 'pending'", this.#now(), this.#now(), run.run_id);
        if (parked.changes === 1) this.#setRun(run.run_id, "queued", { error: run.last_error });
        else this.#restart(run);
      }
      return runs.length;
    });
  }

  /** Ends a run that another one makes unnecessary. False when a worker has it, or when it has ended. Callers know that it has done nothing yet. */
  cover(runId: string, by: string): boolean {
    return this.#db.tx(() => {
      const run = this.run(runId);
      if (run?.state !== "queued" && run?.state !== "waiting") return false;
      this.#db.run("UPDATE jobs SET state = 'done', last_error = ?, updated_at = ? WHERE run_id = ? AND state = 'pending'", `covered by ${by}`, this.#now(), runId);
      this.#setRun(runId, "succeeded");
      return true;
    });
  }

  /** Gives a failed run a new set of attempts, once the cause is repaired. It continues from its saved state. */
  redrive(runId: string): void {
    this.#db.tx(() => {
      const run = this.run(runId);
      if (run?.state !== "failed") throw new Error(`only a failed run can be redriven; ${runId} is ${run?.state ?? "unknown"}`);
      this.#restart(run);
    });
  }

  #restart(run: RunRow): void {
    const last = this.jobs(run.run_id).at(-1)!;
    this.#setRun(run.run_id, "queued", { error: run.last_error });
    this.#enqueue(run.run_id, last.max_attempts);
  }

  #enqueue(runId: string, maxAttempts: number, dueAt?: Date): void {
    const now = this.#now();
    this.#db.run("INSERT INTO jobs (run_id, state, max_attempts, run_after, due_at, created_at, updated_at) VALUES (?, 'pending', ?, ?, ?, ?, ?)", runId, maxAttempts, now, dueAt?.toISOString() ?? null, now, now);
  }

  /** A job that stops its worker every time would otherwise be claimed for ever. */
  #reclaimExpired(): void {
    for (const job of this.#db.all<JobRow>("SELECT * FROM jobs WHERE state = 'running' AND lease_expires_at <= ?", this.#now())) {
      const interruptions = job.interruptions + 1;
      if (interruptions > MAX_INTERRUPTIONS) this.#end(job.id, job.run_id, "failed", "failed", { error: `its worker stopped ${interruptions} times` });
      else this.#requeue(job, { error: "the worker stopped before finishing", attempts: job.attempts - 1, interruptions, runAfter: this.#now() });
    }
  }

  #requeue(job: JobRow, next: { error: string | null; attempts: number; interruptions: number; runAfter: string }): void {
    this.#db.run(
      `UPDATE jobs SET state = 'pending', attempts = ?, interruptions = ?, last_error = ?, run_after = ?, lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL, updated_at = ?
       WHERE id = ?`, next.attempts, next.interruptions, next.error, next.runAfter, this.#now(), job.id);
    this.#setRun(job.run_id, "queued", { error: next.error });
  }

  #finish(lease: Lease, jobState: "done" | "failed", runState: RunState, details: { error?: string; waitingFor?: string; exhausted?: boolean } = {}): void {
    this.fenced(lease, () => {
      const { run_id } = this.#db.get<{ run_id: string }>("SELECT run_id FROM jobs WHERE id = ?", lease.jobId)!;
      this.#end(lease.jobId, run_id, jobState, runState, details);
    });
  }

  #end(jobId: number, runId: string, jobState: "done" | "failed", runState: RunState, details: { error?: string; waitingFor?: string; exhausted?: boolean }): void {
    this.#db.run("UPDATE jobs SET state = ?, last_error = ?, exhausted = ?, lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?",
      jobState, details.error ?? null, details.exhausted ? 1 : 0, this.#now(), jobId);
    this.#setRun(runId, runState, details);
  }

  #setRun(runId: string, state: RunState, details: { error?: string | null; waitingFor?: string } = {}): void {
    this.#db.run("UPDATE runs SET state = ?, last_error = ?, waiting_for = ?, updated_at = ? WHERE run_id = ?",
      state, details.error ?? null, details.waitingFor ?? null, this.#businessNow(), runId);
  }

  #now(offsetMs = 0): string {
    return new Date(this.#wall().getTime() + offsetMs).toISOString();
  }

  #businessNow(): string {
    return this.#clock().toISOString();
  }
}

/** Our own events about a prospect name it like this. */
function prospectOf(payload: unknown): string | null {
  const prospect = typeof payload === "object" && payload !== null ? (payload as { prospect?: unknown }).prospect : undefined;
  return typeof prospect === "string" ? prospect : null;
}
