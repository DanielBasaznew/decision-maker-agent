import { PermanentError, WaitError } from "../errors.ts";
import { ActionConflictError, actionId, type ActionRow, type ActionSpec } from "../store/actions.ts";
import type { Lease } from "../store/queue.ts";
import type { Store } from "../store/store.ts";
import { errorMessage } from "../util.ts";
import { NotAppliedError, type ExternalService, type LookupResult, type ServiceRequest } from "./service.ts";

export interface ActionOutcome {
  actionId: string;
  externalId: string | null;
  result: unknown;
  /** True when it had already succeeded, so nothing was sent now. */
  replayed: boolean;
}

/** The action was refused for good. A new decision needs a new action key. */
export class ActionFailedError extends PermanentError {}
/** The result is not known yet. Nothing is sent again until it is reconciled, so a later try is safe. */
export class ActionUncertainError extends Error {}

export interface ActionRunnerOptions {
  /**
   * Called before every send, in the transaction that marks the action as in progress. It throws to stop the action, which
   * then stays pending. There is no default, so nothing can be sent without a decision. The policy gate (Step 11) goes here.
   */
  authorize: (action: ActionRow) => void;
  sendTimeoutMs?: number;
}

/** How the owner settled an action whose result could not be found out. */
export type OwnerDecision =
  | { result: "happened"; externalId?: string }
  | { result: "did_not_happen" }
  | { result: "give_up" };

/**
 * The only way to cause an effect outside this system. The intent is stored before the call, and an unknown result is
 * reconciled before anything is sent again. If the service offers no safe way to do that, the action waits for the owner.
 */
export class ActionRunner {
  #store: Store;
  #authorize: (action: ActionRow) => void;
  #sendTimeoutMs: number;

  constructor(store: Store, options: ActionRunnerOptions) {
    this.#store = store;
    this.#authorize = options.authorize;
    this.#sendTimeoutMs = options.sendTimeoutMs ?? 30_000;
  }

  async perform(runId: string, lease: Lease, spec: ActionSpec, service: ExternalService, signal: AbortSignal): Promise<ActionOutcome> {
    if (service.name !== spec.service) throw new PermanentError(`the action names ${spec.service}, but the adapter is ${service.name}`);
    const { queue, actions } = this.#store;
    // What was sent earlier is cleared up first, also when this proposal has other content. Otherwise it would stay unknown.
    let earlier = actions.get(actionId(spec.kind, spec.scope, spec.key));
    if (earlier?.state === "in_progress" || earlier?.state === "uncertain") earlier = await this.#settled(earlier, lease, service, signal);
    if (earlier?.state === "needs_owner") throw this.#waitForOwner(earlier);
    const row = queue.fenced(lease, () => actions.record(runId, spec));
    if (row.state === "succeeded") return outcome(row, true);
    if (row.state === "failed") throw new ActionFailedError(`${label(row)} failed: ${row.last_error}`);
    if (row.state === "in_progress") throw new ActionUncertainError(`another worker is sending ${label(row)}`);
    if (row.state === "needs_owner") throw this.#waitForOwner(row);
    return this.#send(row, lease, service, signal);
  }

  /** Looks up what became of an interrupted or unclear send. It sends nothing. */
  async #settled(row: ActionRow, lease: Lease, service: ExternalService, signal: AbortSignal): Promise<ActionRow> {
    const { queue, actions } = this.#store;
    const { action_id: id, attempts } = row;
    if (row.state === "in_progress") {
      if (queue.isLive(row.lease_token!)) throw new ActionUncertainError(`another worker is sending ${label(row)}`);
      queue.fenced(lease, () => actions.uncertain(id, attempts, "the worker stopped while sending; the result is unknown"));
      row = actions.get(id)!;
    }
    if (service.name !== row.service) throw new ActionConflictError(`${label(row)} was sent through ${row.service} with an unknown result; ${service.name} cannot settle it`);
    return this.#reconcile(row, lease, service, signal);
  }

  /** Records what the owner found out and lets the waiting run continue. Who may call this is checked in Step 11. */
  resolve(id: string, decision: OwnerDecision, decidedBy: string): void {
    const { db, actions } = this.#store;
    db.tx(() => {
      const row = actions.get(id);
      if (row?.state !== "needs_owner" && row?.state !== "uncertain") throw new Error(`action ${id} is not waiting for a decision; it is ${row?.state ?? "unknown"}`);
      const note = `${decidedBy} decided: ${decision.result.replaceAll("_", " ")}`;
      if (decision.result === "happened") actions.succeeded(id, row.attempts, { externalId: decision.externalId }, note);
      else if (decision.result === "did_not_happen") actions.notApplied(id, row.attempts, note);
      else actions.failed(id, row.attempts, note);
      this.#store.queue.resume(waitKey(id));
    });
  }

  /** row is pending, or uncertain when repeating the key is safe. */
  async #send(row: ActionRow, lease: Lease, service: ExternalService, signal: AbortSignal): Promise<ActionOutcome> {
    const { queue, actions } = this.#store;
    const id = row.action_id;
    const earlierUnknown = row.state === "uncertain";
    signal.throwIfAborted();
    const { attempts } = queue.fenced(lease, () => {
      this.#authorize(actions.get(id)!);
      return actions.begin(id, earlierUnknown ? "uncertain" : "pending", lease.token, row.request_sha256);
    });
    try {
      const receipt = await withDeadline(this.#sendTimeoutMs, signal, (limited) => service.send(request(row, limited)));
      this.#settle(id, () => actions.succeeded(id, attempts, receipt, "confirmed by the service"));
      return outcome(actions.get(id)!, false);
    } catch (error) {
      const reason = errorMessage(error);
      // A refusal speaks for this attempt only. If an earlier one is still unknown, so is the action.
      if (error instanceof NotAppliedError && !earlierUnknown) {
        if (error.retryable) {
          this.#settle(id, () => actions.notApplied(id, attempts, `not applied: ${reason}`));
          throw error;
        }
        this.#settle(id, () => actions.failed(id, attempts, `refused: ${reason}`));
        throw new ActionFailedError(`${label(row)} was refused: ${reason}`);
      }
      this.#store.db.tx(() => {
        actions.uncertain(id, attempts, `no clear answer: ${reason}`);
        if (!service.lookup && !service.idempotency) actions.needsOwner(id, attempts, NO_SAFE_WAY);
      });
      const now = actions.get(id)!;
      if (now.state === "needs_owner") throw this.#waitForOwner(now);
      throw new ActionUncertainError(`${label(row)} has no clear answer: ${reason}`);
    }
  }

  /**
   * Returns the row as succeeded, pending (certainly not applied), needs_owner, or still uncertain when the same key may be
   * sent again at once. Throws when the answer is open and a later try may settle it.
   */
  async #reconcile(row: ActionRow, lease: Lease, service: ExternalService, signal: AbortSignal): Promise<ActionRow> {
    const { queue, actions, clock } = this.#store;
    const { action_id: id, attempts } = row;
    const age = (since: string | null) => clock().getTime() - Date.parse(since!);
    let answer: LookupResult | undefined;
    let problem = "the service does not show it, but it may still arrive";
    if (service.lookup) {
      try {
        answer = await withDeadline(this.#sendTimeoutMs, signal, (limited) => service.lookup!.find(request(row, limited)));
      } catch (error) {
        problem = errorMessage(error);
      }
    }
    if (answer?.status === "found") {
      const { receipt } = answer;
      this.#settle(id, () => actions.succeeded(id, attempts, receipt, "found at the service by lookup"));
      return actions.get(id)!;
    }
    const settleMs = service.lookup?.settleMs ?? null;
    if (answer && settleMs !== null && age(row.last_dispatched_at) >= settleMs) {
      queue.fenced(lease, () => actions.notApplied(id, attempts, "the service confirms that it was not applied"));
      return actions.get(id)!;
    }
    const windowMs = service.idempotency?.windowMs;
    // The key must still be remembered when a slow request arrives, so the send time counts as well.
    if (windowMs === null || (windowMs !== undefined && age(row.first_dispatched_at) + this.#sendTimeoutMs < windowMs)) return row;
    if (service.lookup && (!answer || settleMs !== null)) throw new ActionUncertainError(`${label(row)} cannot be reconciled yet: ${problem}`);
    queue.fenced(lease, () => actions.needsOwner(id, attempts, NO_SAFE_WAY));
    return actions.get(id)!;
  }

  /** Records a clear answer. It needs no lease: it is a fact, whoever reports it. It also releases a run that waits for the owner. */
  #settle(id: string, move: () => boolean): void {
    this.#store.db.tx(() => { if (move()) this.#store.queue.resume(waitKey(id)); });
  }

  #waitForOwner(row: ActionRow): WaitError {
    return new WaitError(waitKey(row.action_id), `${label(row)} waits for the owner: ${row.last_error}`,
      () => this.#store.actions.get(row.action_id)?.state === "needs_owner");
  }
}

const NO_SAFE_WAY = "the result is unknown, and the service offers no safe way to find out or repeat it";

const waitKey = (id: string) => `action:${id}`;
const label = (row: ActionRow) => `${row.kind} "${row.business_key}" for ${row.scope}`;

function outcome(row: ActionRow, replayed: boolean): ActionOutcome {
  return { actionId: row.action_id, externalId: row.external_id, result: JSON.parse(row.result_json ?? "null"), replayed };
}

function request(row: ActionRow, signal: AbortSignal): ServiceRequest {
  return { idempotencyKey: row.action_id, kind: row.kind, payload: JSON.parse(row.payload_json), signal };
}

/** Rejects at the deadline even when the call ignores its signal. */
async function withDeadline<T>(ms: number, signal: AbortSignal, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new Error(`no answer within ${ms} ms`)), ms);
  const limited = AbortSignal.any([signal, deadline.signal]);
  try {
    // A signal that was aborted earlier fires no event, so the race below would never end.
    signal.throwIfAborted();
    return await Promise.race([
      call(limited),
      new Promise<never>((_, reject) => limited.addEventListener("abort", () => reject(limited.reason), { once: true })),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
