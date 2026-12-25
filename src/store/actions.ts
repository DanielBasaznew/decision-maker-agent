// Adapted from Week 2 verified-delivery-harness, src/store/actions.ts @ 4d20e97: stable keys, a fingerprint for each request,
// one row for each intended effect. Changed here: Week 2 performed an interrupted or failed action again and relied on the
// remote service to notice. Here such an action becomes "uncertain" and is reconciled first (DEC-06).
import type { Occasion } from "../actions/identity.ts";
import { PermanentError } from "../errors.ts";
import { canonicalJson, fingerprint, type Clock } from "../util.ts";
import type { KillSwitch } from "../safety/kill-switch.ts";
import type { Db } from "./db.ts";

/** market: an act in the market of a session (src/market/). The others are acts of our own business. */
export const ACTION_KINDS = ["message", "approval_request", "pilot_order", "market"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

/**
 * pending      recorded and not sent, or sent and certainly not applied
 * in_progress  a worker is sending it now, or stopped while sending it
 * succeeded    the service confirmed it. Final.
 * failed       the service refused it, or the owner gave it up. Final.
 * uncertain    it was sent and the result is unknown. Reconcile before anything else.
 * needs_owner  the result is unknown and there is no safe way to find out. Never sent again without the owner.
 */
export type ActionState = "pending" | "in_progress" | "succeeded" | "failed" | "uncertain" | "needs_owner";

export interface ActionSpec {
  kind: ActionKind;
  /** Whom or what it concerns, for example a prospect. */
  scope: string;
  /** Names this one business act within the scope. Agents' acts get it from identity.ts. Never random and never from a model: a retry must find the same row. */
  key: string;
  /** The service that carries it out. Part of the request, so one order cannot go out through two channels. */
  service: string;
  payload: unknown;
  /** The registry versions the decision was based on, from Registry.versions. */
  registryVersions: Readonly<Record<string, string>>;
  /** Who proposed it and why. Kept in our records and never sent. PolicyGate refuses an act without it. */
  basis?: ActBasis;
}

export interface ActBasis {
  agent: string;
  tool: string;
  occasion: Occasion;
  /** The product of the task, if it names one. */
  product: string | null;
  /** Evidence IDs and other references whose words the content uses. */
  evidence: string[];
}

export interface ActionRow {
  action_id: string;
  kind: ActionKind;
  scope: string;
  business_key: string;
  service: string;
  payload_json: string;
  request_sha256: string;
  registry_versions_json: string;
  basis_json: string | null;
  run_id: string;
  state: ActionState;
  attempts: number;
  first_dispatched_at: string | null;
  last_dispatched_at: string | null;
  /** The same two moments in real time. */
  first_sent_at: string | null;
  last_sent_at: string | null;
  lease_token: string | null;
  external_id: string | null;
  result_json: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface HistoryRow {
  attempt: number;
  state: ActionState;
  note: string;
  external_id: string | null;
  at: string;
}

/** What the service said about an effect it has applied. */
export interface Receipt {
  externalId?: string | undefined;
  result?: unknown;
}

export class ActionConflictError extends PermanentError {}

/** The same business act always gets the same ID, across retries, restarts and versions. */
export function actionId(kind: ActionKind, scope: string, key: string): string {
  return fingerprint([kind, scope, key]).slice(0, 40);
}

/** What one request to a service consists of, apart from its key. */
export const requestHash = ({ service, payload }: Pick<ActionSpec, "service" | "payload">): string => fingerprint([service, payload]);

/** Rows and transitions only. ActionRunner decides which transition is right. Callers provide the transaction. */
export class ActionLedger {
  #db: Db;
  #clock: Clock;
  #wall: Clock;
  #switch: KillSwitch;
  constructor(db: Db, clock: Clock, wall: Clock, killSwitch: KillSwitch) { this.#db = db; this.#clock = clock; this.#wall = wall; this.#switch = killSwitch; }

  get(id: string): ActionRow | undefined {
    return this.#db.get<ActionRow>("SELECT * FROM action_ledger WHERE action_id = ?", id);
  }

  inState(...states: ActionState[]): ActionRow[] {
    return this.#db.all<ActionRow>("SELECT * FROM action_ledger WHERE state IN (SELECT value FROM json_each(?)) ORDER BY created_at, action_id", JSON.stringify(states));
  }

  /** What a run recorded, and the acts of these IDs that it found already done. */
  ofRun(runId: string, ids: readonly string[] = []): ActionRow[] {
    return this.#db.all<ActionRow>("SELECT * FROM action_ledger WHERE run_id = ? OR action_id IN (SELECT value FROM json_each(?)) ORDER BY rowid", runId, JSON.stringify(ids));
  }

  history(id: string): HistoryRow[] {
    return this.#db.all<HistoryRow>("SELECT attempt, state, note, external_id, at FROM action_history WHERE action_id = ? ORDER BY id", id);
  }

  /**
   * Records the intent, or returns the row of the same act. While nothing was sent, or it certainly was not applied, the act may
   * still be worded differently, and the newest content counts. After that, other content or another service is refused.
   */
  record(runId: string, spec: ActionSpec): ActionRow {
    if (Object.keys(spec.registryVersions).length === 0) throw new PermanentError("an action must name the registry versions it is based on");
    const id = actionId(spec.kind, spec.scope, spec.key);
    const hash = requestHash(spec);
    const basis = spec.basis ? canonicalJson(spec.basis) : null;
    const known = this.get(id);
    if (known) {
      const same = known.request_sha256 === hash;
      if (!same && known.state !== "pending") throw new ActionConflictError(`${spec.kind} "${spec.key}" for ${spec.scope} is already recorded as ${known.state.replace("_", " ")}, with a different service or content; it is not sent again`);
      if (known.state !== "pending") return known;
      this.#db.run("UPDATE action_ledger SET service = ?, payload_json = ?, request_sha256 = ?, registry_versions_json = ?, basis_json = ?, run_id = ?, updated_at = ? WHERE action_id = ? AND state = 'pending'",
        spec.service, canonicalJson(spec.payload), hash, canonicalJson(spec.registryVersions), basis, runId, this.#now(), id);
      if (!same) this.#note(id, "replaced by other content; the earlier one was not sent");
      return this.get(id)!;
    }
    const now = this.#now();
    this.#db.run(
      `INSERT INTO action_ledger (action_id, kind, scope, business_key, service, payload_json, request_sha256, registry_versions_json, basis_json, run_id, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      id, spec.kind, spec.scope, spec.key, spec.service, canonicalJson(spec.payload), hash, canonicalJson(spec.registryVersions), basis, runId, now, now);
    this.#note(id, "recorded before any call");
    return this.get(id)!;
  }

  /**
   * pending -> in_progress, or uncertain -> in_progress where the service recognises the key. attempts identifies this send.
   * request: what the caller is about to send. Refused when another worker has replaced the content meanwhile, and while the
   * kill switch is on. Every send starts here.
   */
  begin(id: string, from: "pending" | "uncertain", leaseToken: string, request: string): ActionRow {
    this.#switch.assertRunning();
    if (this.get(id)?.request_sha256 !== request) throw new ActionConflictError(`action ${id} was replaced by other content before it was sent`);
    const now = this.#now();
    const real = this.#wall().toISOString();
    const { changes } = this.#db.run(
      `UPDATE action_ledger SET state = 'in_progress', attempts = attempts + 1, lease_token = ?, first_dispatched_at = COALESCE(first_dispatched_at, ?), last_dispatched_at = ?,
         first_sent_at = COALESCE(first_sent_at, ?), last_sent_at = ?, updated_at = ?
       WHERE action_id = ? AND state = ?`, leaseToken, now, now, real, real, now, id, from);
    if (changes !== 1) throw new Error(`action ${id} is no longer ${from}`);
    this.#note(id, from === "pending" ? "sending" : "sending the same key again, which is safe at this service");
    return this.get(id)!;
  }

  /**
   * The service applied it. Accepted late as well, for example from a worker that lost its lease, because it is still true.
   * A report about an earlier attempt is ignored: the current attempt uses the same key and will get its own answer.
   */
  succeeded(id: string, attempt: number, receipt: Receipt, note: string): boolean {
    return this.#move(id, "succeeded", ["in_progress", "uncertain", "needs_owner", "pending"], note, { attempt, receipt });
  }

  /** The service certainly did not apply it and will not accept it. */
  failed(id: string, attempt: number, note: string): boolean {
    return this.#move(id, "failed", ["in_progress", "uncertain", "needs_owner"], note, { attempt });
  }

  /** The service certainly did not apply it, so it may be sent again. */
  notApplied(id: string, attempt: number, note: string): boolean {
    return this.#move(id, "pending", ["in_progress", "uncertain", "needs_owner"], note, { attempt });
  }

  uncertain(id: string, attempt: number, note: string): boolean {
    return this.#move(id, "uncertain", ["in_progress"], note, { attempt });
  }

  needsOwner(id: string, attempt: number, note: string): boolean {
    return this.#move(id, "needs_owner", ["uncertain"], note, { attempt });
  }

  #move(id: string, to: ActionState, from: ActionState[], note: string, { attempt, receipt }: { attempt: number; receipt?: Receipt }): boolean {
    const { changes } = this.#db.run(
      `UPDATE action_ledger SET state = ?, lease_token = NULL, last_error = ?, external_id = COALESCE(?, external_id), result_json = COALESCE(?, result_json), updated_at = ?
       WHERE action_id = ? AND attempts = ? AND attempts > 0 AND state IN (SELECT value FROM json_each(?))`,
      to, receipt ? null : note, receipt?.externalId ?? null, receipt ? canonicalJson(receipt.result) : null, this.#now(), id, attempt, JSON.stringify(from));
    if (changes === 1) this.#note(id, note);
    return changes === 1;
  }

  #note(id: string, note: string): void {
    this.#db.run(
      `INSERT INTO action_history (action_id, attempt, state, note, external_id, at)
       SELECT action_id, attempts, state, ?, external_id, ? FROM action_ledger WHERE action_id = ?`, note, this.#now(), id);
  }

  #now(): string {
    return this.#clock().toISOString();
  }
}
