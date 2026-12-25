import type { ActionKind, Receipt } from "../store/actions.ts";

export interface ServiceRequest {
  /** The same for every attempt at one action. */
  idempotencyKey: string;
  kind: ActionKind;
  payload: unknown;
  signal: AbortSignal;
}

export type LookupResult = { status: "found"; receipt: Receipt } | { status: "not_found" };

/**
 * What an adapter for an outside service provides (Steps 12, 15 and 19). An adapter states only what the service really
 * guarantees. Recovery uses these statements, so a wrong one can cause a duplicate.
 */
export interface ExternalService {
  readonly name: string;
  /** Present when the service treats a repeated key as the same request. windowMs: how long it remembers a key; null: for ever. */
  readonly idempotency?: { readonly windowMs: number | null };
  /** Present when the service can be asked what became of a request. */
  readonly lookup?: {
    /** How long after sending "not found" proves that nothing happened. null: it never does. */
    readonly settleMs: number | null;
    /** With settleMs null: how long after sending it is worth asking again before the owner has to decide. */
    readonly askOwnerMs?: number;
    /** Throws when the service cannot answer. */
    find(request: ServiceRequest): Promise<LookupResult>;
  };
  /**
   * Returns when the service has applied the request. Throws NotAppliedError only when it certainly has not.
   * Every other error, a timeout included, means the result is unknown.
   * Error messages are stored in the ledger, so they must not contain credentials.
   */
  send(request: ServiceRequest): Promise<Receipt>;
}

/**
 * The service answered that it did not apply the request. retryable: the same request may work later. retryAfterMs: when the service says how
 * long to wait, as with a limit on requests in a minute. The run then waits that long and uses up no attempt. everyAttempt: the service answers a
 * repeated key with its first result, so this refusal shows that no earlier attempt with the key was applied either.
 */
export class NotAppliedError extends Error {
  readonly retryable: boolean;
  readonly retryAfterMs: number | undefined;
  readonly everyAttempt: boolean;
  constructor(message: string, options: { retryable: boolean; retryAfterMs?: number; everyAttempt?: boolean }) {
    super(message);
    this.retryable = options.retryable;
    this.retryAfterMs = options.retryAfterMs;
    this.everyAttempt = options.everyAttempt === true;
  }
}
