import type { Logger } from "../log.ts";
import { delay } from "../util.ts";

const SHORTEST_SLEEP_MS = 100;
/** Also how soon work goes on after another process has resumed the operator. */
const LONGEST_SLEEP_MS = 1_000;

export interface WorkLoopOptions {
  /** Works on one job. undefined: nothing is due. */
  runNext: (signal: AbortSignal) => Promise<unknown>;
  nextDue: () => Date | undefined;
  now: () => Date;
  log: Logger;
}

/** Works on one job after another, and sleeps while nothing is due. It can be held, so that nothing runs while a session changes. */
export class WorkLoop {
  #options: WorkLoopOptions;
  #ended = new AbortController();
  /** Aborts the job that is being worked on. */
  #turn = new AbortController();
  #sleep = new AbortController();
  #working: Promise<unknown> = Promise.resolve();
  #holds = 0;
  #done: Promise<void> | undefined;

  constructor(options: WorkLoopOptions) { this.#options = options; }

  start(): void { this.#done ??= this.#run(); }

  /** Something new may be due. */
  wake(): void { this.#sleep.abort(); }

  /**
   * Interrupts the current job, runs fn while nothing is being worked on, and goes on. A job that does not end within limitMs is
   * left alone; whatever it still tries to write is refused, if fn has taken its lease away.
   */
  async hold<T>(limitMs: number, fn: () => T): Promise<T> {
    this.#holds++;
    this.#turn.abort();
    try {
      const limit = new AbortController();
      await Promise.race([this.#working, delay(limitMs, limit.signal)]);
      limit.abort();
      return fn();
    } finally {
      this.#holds--;
      this.wake();
    }
  }

  async stop(): Promise<void> {
    this.#ended.abort();
    this.#turn.abort();
    this.wake();
    await this.#done;
  }

  async #run(): Promise<void> {
    const { runNext, log } = this.#options;
    while (!this.#ended.signal.aborted) {
      this.#sleep = new AbortController();
      let worked = false;
      if (this.#holds === 0) {
        this.#turn = new AbortController();
        const turn = runNext(AbortSignal.any([this.#turn.signal, this.#ended.signal])).then((state) => state !== undefined, (error: unknown) => { log.error("work failed", { error }); return false; });
        this.#working = turn;
        worked = await turn;
      }
      if (!worked) await delay(this.#pause(), this.#sleep.signal);
    }
  }

  #pause(): number {
    try {
      const due = this.#options.nextDue();
      return due ? Math.min(LONGEST_SLEEP_MS, Math.max(SHORTEST_SLEEP_MS, due.getTime() - this.#options.now().getTime())) : LONGEST_SLEEP_MS;
    } catch {
      return LONGEST_SLEEP_MS;
    }
  }
}
