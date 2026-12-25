// Adapted from Week 2 verified-delivery-harness, src/model/errors.ts @ 4d20e97.
// Changed here: errors are split by whether trying later can help, which is what the worker needs to know, and a provider's
// own words are kept out of messages, because they can repeat what a prospect wrote.
import { PermanentError, TimedWaitError } from "../errors.ts";

/** Trying again later can help. The worker's normal retry applies. Messages never hold a key, a prompt or an answer. */
export class ModelRetryableError extends Error {}

/** Trying again cannot help until the request, a limit or the configuration changes. The worker fails the run at once. */
export class ModelFinalError extends PermanentError {}

/** The provider did not answer usefully within the allowed attempts. Earlier attempts may have used tokens. */
export class ModelUnavailableError extends ModelRetryableError {
  readonly attempts: number;
  readonly status: number | null;
  /** The provider was not reached at all, so another model of the same provider would not be either. */
  readonly unreachable: boolean;
  constructor(model: string, attempts: number, why: string, status: number | null, unreachable = false) {
    super(`${model} was unavailable after ${attempts} attempt(s): ${why}`);
    this.attempts = attempts;
    this.status = status;
    this.unreachable = unreachable;
  }
}

/** A provider limit is reached. Nothing was sent, or the provider refused without working on it. The run waits until then. */
export class ModelRateLimitError extends TimedWaitError {
  readonly model: string;
  /** daily: the model is unusable until the provider's next day, so another model may be tried. */
  readonly scope: "minute" | "day";
  constructor(model: string, scope: "minute" | "day", why: string, until: Date) {
    super(`model:${model}`, `${model}: ${why}; free again at ${until.toISOString()}`, until);
    this.model = model;
    this.scope = scope;
  }
}

/** The model has failed several times in a row for all agents, so nothing is sent to it until then (breaker.ts). The run waits. */
export class ModelPausedError extends TimedWaitError {
  readonly model: string;
  constructor(model: string, until: Date) {
    super(pausedModel(model), `${model} did not answer several times in a row; the next try is at ${until.toISOString()}`, until);
    this.model = model;
  }
}
/** What a run waits for while a model is paused. The first answer of the model releases it. */
export const pausedModel = (model: string): string => `model:${model}:paused`;

/** The caller stopped the call. A request already sent may have used tokens; it is recorded with unknown usage. */
export class ModelCancelledError extends ModelRetryableError {}

/** The answer did not have the required form, also after the allowed corrections. */
export class ModelOutputError extends ModelRetryableError {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`the model's answer did not have the required form: ${issues.slice(0, 5).join("; ")}`);
    this.issues = issues;
  }
}

/** No model may be used for this request: not chosen, not approved, or the agent is paused. Nothing was sent. */
export class ModelNotConfiguredError extends ModelFinalError {}

/** The request itself is wrong, for example it is too large or a tool has an unusable schema. Nothing was sent. */
export class ModelInvalidRequestError extends ModelFinalError {}

/** An owner limit on tokens, money or requests does not allow this call. Nothing was sent. */
export class ModelBudgetError extends ModelFinalError {
  readonly limit: string;
  /** The simulated day whose limit it is, when the same call can fit on the next one. */
  readonly day: string | null;
  constructor(limit: string, detail: string, day: string | null = null) {
    super(`model budget reached (${limit}): ${detail}`);
    this.limit = limit;
    this.day = day;
  }
}

/** The provider refused the request (HTTP 4xx other than 429). */
export class ModelRefusedError extends ModelFinalError {
  readonly status: number;
  /** The start of the provider's explanation. For debugging only: it can repeat parts of the prompt, so do not store or log it. */
  readonly detail: string;
  constructor(model: string, status: number, why: string, detail: string) {
    super(`${model} refused the request: ${why}`);
    this.status = status;
    this.detail = detail;
  }
}

/** What a transport throws when one attempt fails. The gateway decides what happens next; callers never see it. */
export class AttemptFailure extends Error {
  /** no: the provider certainly did no work. maybe: it may have used tokens. */
  readonly processed: "no" | "maybe";
  readonly retryable: boolean;
  readonly status: number | null;
  readonly retryAfterMs: number | undefined;
  /** The provider says its daily quota is used up. */
  readonly dailyQuota: boolean;
  /** No connection to the provider. */
  readonly unreachable: boolean;
  /** The provider does not accept our key, for any model. */
  readonly keyRefused: boolean;
  readonly detail: string;
  constructor(why: string, options: { processed: "no" | "maybe"; retryable: boolean; status?: number | null; retryAfterMs?: number | undefined; dailyQuota?: boolean; unreachable?: boolean; keyRefused?: boolean; detail?: string }) {
    super(why);
    this.processed = options.processed;
    this.retryable = options.retryable;
    this.status = options.status ?? null;
    this.retryAfterMs = options.retryAfterMs;
    this.dailyQuota = options.dailyQuota ?? false;
    this.unreachable = options.unreachable ?? false;
    this.keyRefused = options.keyRefused ?? false;
    this.detail = options.detail ?? "";
  }
}
