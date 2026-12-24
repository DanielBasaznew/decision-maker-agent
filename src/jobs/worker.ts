// Pattern from Week 2 verified-delivery-harness, src/jobs/worker.ts @ 4d20e97: lease renewal, fenced writes, skipping finished
// stages. Changed here: no dependency on orders or pipelines, a run can wait, and polling is left to the scheduler (Step 16).
import { randomUUID } from "node:crypto";
import type { ActionOutcome, ActionRunner } from "../actions/runner.ts";
import type { ExternalService } from "../actions/service.ts";
import { PermanentError, TimedWaitError, WaitError } from "../errors.ts";
import type { Logger } from "../log.ts";
import type { ActionSpec } from "../store/actions.ts";
import { LeaseLostError, type Claim, type InboundEvent, type Lease, type RunState } from "../store/queue.ts";
import type { Store } from "../store/store.ts";
import { errorMessage } from "../util.ts";

export interface StageContext {
  runId: string;
  event: InboundEvent;
  /** Aborted when the claim is lost or the worker shuts down. */
  signal: AbortSignal;
  /** What an earlier stage returned. */
  output(stage: string): unknown;
  perform(spec: ActionSpec, service: ExternalService): Promise<ActionOutcome>;
}

export interface StageResult {
  output?: unknown;
  /** Local changes that belong to this stage. They are committed together with its checkpoint, or not at all. */
  commit?: () => void;
}

/**
 * A stage is repeated from its start when it is interrupted, so it must be safe to repeat. Decide what to send in one stage
 * and send it in the next: the text is then fixed by a checkpoint, and a repeat performs the same action.
 */
export interface Stage {
  name: string;
  run(context: StageContext): Promise<StageResult | void>;
}

export interface RunContext {
  runId: string;
  event: InboundEvent;
  lease: Lease;
  /** Aborted when the claim is lost or the worker shuts down. */
  signal: AbortSignal;
}

/**
 * Works on one run and keeps its own progress. It may be started again for the same run at any time. What it returns is
 * committed together with the end of the run, or not at all.
 */
export type Workflow = (context: RunContext) => Promise<(() => void) | void>;

export interface WorkerOptions {
  store: Store;
  actions: ActionRunner;
  workflows: Readonly<Record<string, readonly Stage[] | Workflow>>;
  log: Logger;
  leaseMs?: number;
  retryBaseMs?: number;
}

const MAX_PAUSE_MS = 300_000;

export class Worker {
  readonly id = `worker-${randomUUID()}`;
  #store: Store;
  #actions: ActionRunner;
  #workflows: WorkerOptions["workflows"];
  #log: Logger;
  #leaseMs: number;
  #retryBaseMs: number;

  constructor(options: WorkerOptions) {
    for (const [name, stages] of Object.entries(options.workflows)) {
      if (typeof stages !== "function" && new Set(stages.map((stage) => stage.name)).size !== stages.length) throw new Error(`workflow ${name} has two stages with the same name`);
    }
    this.#store = options.store;
    this.#actions = options.actions;
    this.#workflows = options.workflows;
    this.#log = options.log;
    this.#leaseMs = options.leaseMs ?? 60_000;
    this.#retryBaseMs = options.retryBaseMs ?? 2_000;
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
    try {
      await this.#runStages(claim, signal);
    } catch (error) {
      try {
        this.#store.queue.fenced(lease, () => this.#stopped(claim, error, shutdown?.aborted ?? false));
        log.warn("run stopped before the end", { state: queue.run(run.run_id)!.state, error });
      } catch (writeError) {
        if (!(writeError instanceof LeaseLostError)) throw writeError;
        // Another worker has the run, or will take it. Its state is no longer ours to write.
        log.warn("lease lost; nothing written");
        return "lost";
      }
    } finally {
      clearInterval(renewal);
    }
    return queue.run(run.run_id)!.state;
  }

  async #runStages({ lease, run, event }: Claim, signal: AbortSignal): Promise<void> {
    const { queue, checkpoints } = this.#store;
    const stages = this.#workflows[run.workflow];
    if (!stages) throw new PermanentError(`no workflow is called ${run.workflow}`);
    if (typeof stages === "function") {
      const commit = await stages({ runId: run.run_id, event, lease, signal });
      return queue.fenced(lease, () => { commit?.(); queue.succeed(lease); });
    }
    const outputs = new Map(checkpoints.completed(run.run_id, stages.map((stage) => stage.name)).map(({ stage, output }) => [stage, output]));
    const context: StageContext = {
      runId: run.run_id, event, signal,
      output: (stage) => {
        if (!outputs.has(stage)) throw new PermanentError(`stage ${stage} has not finished`);
        return outputs.get(stage);
      },
      perform: (spec, service) => this.#actions.perform(run.run_id, lease, spec, service, signal),
    };
    for (const stage of stages.slice(outputs.size)) {
      signal.throwIfAborted();
      const result = await stage.run(context);
      const output = result?.output ?? null;
      queue.fenced(lease, () => {
        result?.commit?.();
        checkpoints.save(run.run_id, stage.name, output);
      });
      outputs.set(stage.name, output);
    }
    queue.succeed(lease);
  }

  #stopped({ lease, job }: Claim, error: unknown, shuttingDown: boolean): void {
    const { queue } = this.#store;
    const message = this.#log.scrub(errorMessage(error));
    if (error instanceof WaitError) {
      if (error.stillWaiting()) queue.wait(lease, error.waitingFor, message);
      else queue.release(lease);
    } else if (error instanceof TimedWaitError) queue.waitUntil(lease, error.waitingFor, message, error.until);
    else if (error instanceof PermanentError) queue.fail(lease, message);
    else if (shuttingDown) queue.release(lease);
    else queue.retry(lease, message, Math.min(MAX_PAUSE_MS, this.#retryBaseMs * 2 ** (job.attempts - 1)));
  }
}
