/** Trying again cannot help: the input or the decision has to change first. The worker fails the run at once and keeps it. */
export class PermanentError extends Error {}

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
