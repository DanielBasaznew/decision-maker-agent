// Pattern from Week 2 verified-delivery-harness, src/jobs/worker.ts @ 4d20e97: lease renewal, fenced writes, skipping finished
// work. Changed here: a workflow keeps its own progress (agents: LangGraph), a run can wait, and polling is left to the scheduler
// (Step 16).
import { randomUUID } from "node:crypto";
import { PermanentError, StoppedError, TimedWaitError, WaitError } from "../errors.ts";
import type { Logger } from "../log.ts";
import { LeaseLostError, type Claim, type InboundEvent, type Lease, type RunState } from "../store/queue.ts";
import type { Store } from "../store/store.ts";
import { errorMessage } from "../util.ts";

export interface RunContext {
  runId: string;
  event: InboundEvent;
  lease: Lease;
  /** Aborted when the claim is lost, the kill switch is set or the worker shuts down. */
  signal: AbortSignal;
  /** An error that is not a pause ends the run now: its attempts are used up. */
  lastAttempt: boolean;
}

/** The workflow in which an agent works on one task (src/executor/). */
export const AGENT_WORKFLOW = "agent";
/** The trigger of the agent that answers prospects. Which agent that is stands in the registry. */
export const REPLY = "inbound_reply";
/** The name of the task to answer one message of a prospect. */
export const replyTask = ({ source, eventId }: { source: string; eventId: string }): string => `${REPLY}:${source}/${eventId}`;

/**
 * Works on one run and keeps its own progress. It may be started again for the same run at any time. What it returns is
 * committed together with the end of the run, or not at all.
 */
export type Workflow = (context: RunContext) => Promise<(() => void) | void>;

export interface WorkerOptions {
  store: Store;
  workflows: Readonly<Record<string, Workflow>>;
  log: Logger;
  leaseMs?: number;
  retryBaseMs?: number;
  /** How often running work looks at the kill switch. Another process may have set it. */
  stopCheckMs?: number;
}

const MAX_PAUSE_MS = 300_000;

export class Worker {
  readonly id = `worker-${randomUUID()}`;
  #store: Store;
  #workflows: WorkerOptions["workflows"];
  #log: Logger;
  #leaseMs: number;
  #retryBaseMs: number;
  #stopCheckMs: number;

  constructor(options: WorkerOptions) {
    this.#store = options.store;
    this.#workflows = options.workflows;
    this.#log = options.log;
    this.#leaseMs = options.leaseMs ?? 60_000;
    this.#retryBaseMs = options.retryBaseMs ?? 2_000;
    this.#stopCheckMs = options.stopCheckMs ?? 200;
  }

  /** Takes one job that is due and works on it. Returns the state its run ended in, "lost" if another worker took it over, or undefined when nothing was due. */
  async runNext(shutdown?: AbortSignal): Promise<RunState | "lost" | undefined> {
    const claim = this.#store.queue.claim(this.id, this.#leaseMs);
    if (!claim) return undefined;
    const { queue } = this.#store;
    const { lease, run, job } = claim;
    const log = this.#log.child({ run_id: run.run_id, job_id: job.id, attempt: job.attempts });
    const lost = new AbortController();
    const signal = shutdown ? AbortSignal.any([lost.signal, shutdown]) : lost.signal;
    const renewal = setInterval(() => {
      try {
        queue.renew(lease, this.#leaseMs);
      } catch (error) {
        if (error instanceof LeaseLostError) lost.abort(error);
        else log.warn("lease renewal failed", { error });
      }
    }, Math.max(20, Math.floor(this.#leaseMs / 3)));
    // An unreadable switch counts as a stop.
    const watch = setInterval(() => {
      try {
        this.#store.killSwitch.assertRunning();
      } catch (error) {
        clearInterval(watch);
        lost.abort(error instanceof StoppedError ? error : new StoppedError("the kill switch cannot be read"));
      }
    }, this.#stopCheckMs);
    try {
      await this.#work(claim, signal);
    } catch (error) {
      try {
        if (this.#store.killSwitch.current()) queue.release(lease);
        else queue.fenced(lease, () => this.#stopped(claim, error, shutdown?.aborted ?? false));
        log.warn("run stopped before the end", { state: queue.run(run.run_id)!.state, error });
      } catch (writeError) {
        if (!(writeError instanceof LeaseLostError)) throw writeError;
        // Another worker has the run, or will take it. Its state is no longer ours to write.
        log.warn("lease lost; nothing written");
        return "lost";
      }
    } finally {
      clearInterval(renewal);
      clearInterval(watch);
    }
    return queue.run(run.run_id)!.state;
  }

  async #work({ lease, run, job, event }: Claim, signal: AbortSignal): Promise<void> {
    const { queue } = this.#store;
    if (!Object.hasOwn(this.#workflows, run.workflow)) throw new PermanentError(`no workflow is called ${run.workflow}`);
    const commit = await this.#workflows[run.workflow]!({ runId: run.run_id, event, lease, signal, lastAttempt: job.attempts >= job.max_attempts });
    queue.fenced(lease, () => { commit?.(); queue.succeed(lease); });
  }

  #stopped({ lease, job }: Claim, error: unknown, shuttingDown: boolean): void {
    const { queue } = this.#store;
    const message = this.#log.scrub(errorMessage(error));
    if (error instanceof WaitError) {
      if (error.stillWaiting()) queue.wait(lease, error.waitingFor, message);
      else queue.release(lease);
    } else if (error instanceof TimedWaitError) queue.waitUntil(lease, error.waitingFor, message, error.until);
    else if (error instanceof PermanentError) queue.fail(lease, message);
    // Stopped and resumed again before we got here.
    else if (shuttingDown || error instanceof StoppedError) queue.release(lease);
    else queue.retry(lease, message, Math.min(MAX_PAUSE_MS, this.#retryBaseMs * 2 ** (job.attempts - 1)));
  }
}
