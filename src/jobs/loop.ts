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
  /** Jobs at the same time, so that one that waits for a slow answer does not hold up the others. */
  atOnce?: number;
}

/** Works on one job after another, or on a few at a time, and sleeps while nothing is due. It can be held, so that nothing runs while a session changes. */
export class WorkLoop {
  #options: WorkLoopOptions;
  #ended = new AbortController();
  /** The jobs that are being worked on, each with the way to abort it. */
  readonly #working = new Map<AbortController, Promise<unknown>>();
  #sleep = new AbortController();
  #holds = 0;
  #done: Promise<unknown> | undefined;

  constructor(options: WorkLoopOptions) { this.#options = options; }

  start(): void { this.#done ??= Promise.all(Array.from({ length: this.#options.atOnce ?? 1 }, () => this.#run())); }

  /** Something new may be due. */
  wake(): void {
    const sleeping = this.#sleep;
    this.#sleep = new AbortController();
    sleeping.abort();
  }

  /**
   * Interrupts the current jobs, runs fn while nothing is being worked on, and goes on. A job that does not end within limitMs is
   * left alone; whatever it still tries to write is refused, if fn has taken its lease away.
   */
  async hold<T>(limitMs: number, fn: () => T): Promise<T> {
    this.#holds++;
    this.#abortAll();
    try {
      const limit = new AbortController();
      await Promise.race([Promise.all(this.#working.values()), delay(limitMs, limit.signal)]);
      limit.abort();
      return fn();
    } finally {
      this.#holds--;
      this.wake();
    }
  }

  async stop(): Promise<void> {
    this.#ended.abort();
    this.#abortAll();
    this.wake();
    await this.#done;
  }

  #abortAll(): void { for (const turn of this.#working.keys()) turn.abort(); }

  async #run(): Promise<void> {
    const { runNext, log } = this.#options;
    while (!this.#ended.signal.aborted) {
      // Taken before the work, so that a wake-up during it is not missed.
      const sleep = this.#sleep.signal;
      let worked = false;
      if (this.#holds === 0) {
        const turn = new AbortController();
        const work = runNext(AbortSignal.any([turn.signal, this.#ended.signal])).then((state) => state !== undefined, (error: unknown) => { log.error("work failed", { error }); return false; });
        this.#working.set(turn, work);
        worked = await work;
        this.#working.delete(turn);
      }
      if (!worked) await delay(this.#pause(), sleep);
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
