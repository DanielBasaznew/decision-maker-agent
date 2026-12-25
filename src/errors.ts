/** Trying again cannot help: the input or the decision has to change first. The worker fails the run at once and keeps it. */
export class PermanentError extends Error {}

/** The kill switch is on. The work is given back unfinished and goes on after the owner has resumed. */
export class StoppedError extends Error {}

/** Thrown by ActionRunner's authorize when a rule forbids the act. Nothing was sent, and the agent is told why. */
export class NotAuthorizedError extends Error {}

/** A tool did nothing, and the reason helps the agent to do something else. */
export class ToolRefusal extends Error {}

/**
 * The run can go on by itself at a known moment of real time, for example when a provider's quota opens again. The worker
 * parks it until then without using up an attempt.
 */
export class TimedWaitError extends Error {
  /** Shown as what the run waits for, for example "model:<name>". RunQueue.resume() with it ends the wait early. */
  readonly waitingFor: string;
  readonly until: Date;
  constructor(waitingFor: string, message: string, until: Date) {
    super(message);
    this.waitingFor = waitingFor;
    this.until = until;
  }
}

/** The run cannot go on until something outside it happens. The worker parks it without using up an attempt. */
export class WaitError extends Error {
  /** What releases it, for example "action:<id>". Passed to RunQueue.resume(). */
  readonly waitingFor: string;
  /** Asked again while the run is parked, in the same transaction, so a release that came just before is not missed. */
  readonly stillWaiting: () => boolean;
  constructor(waitingFor: string, message: string, stillWaiting: () => boolean) {
    super(message);
    this.waitingFor = waitingFor;
    this.stillWaiting = stillWaiting;
  }
}
