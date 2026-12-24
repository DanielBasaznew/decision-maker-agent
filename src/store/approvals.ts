import { canonicalJson, fingerprint, type Clock } from "../util.ts";
import type { Db } from "./db.ts";

/**
 * pending     the owner has not answered
 * approved    may be used once, for exactly this proposal, until it expires
 * used        the act was sent with it. It stays valid for the same act while that has certainly not happened.
 * rejected, expired, superseded   can never be used
 */
export type ApprovalState = "pending" | "approved" | "used" | "rejected" | "expired" | "superseded";

/** What the owner decides about. Everything in it is part of the fingerprint: any change needs a new decision. */
export interface Proposal {
  action: string;
  kind: string;
  scope: string;
  service: string;
  payload: unknown;
  agent: string;
  tool: string;
  occasion: string;
  /** The records the decision rests on: rules, owner, and the products concerned. */
  versions: Record<string, string>;
  /** What the owner is asked to allow, from `approves` in their own record. */
  authority: string[];
}

export interface ApprovalRow {
  approval_id: string;
  action_id: string;
  run_id: string;
  prospect_id: string | null;
  proposal_sha256: string;
  /** null after a request to forget. */
  proposal_json: string | null;
  reasons_json: string;
  wording_sha256: string | null;
  state: ApprovalState;
  requested_at: string;
  expires_at: string;
  decided_at: string | null;
  decided_by: string | null;
  command_id: string | null;
  note: string | null;
}

export const proposalHash = (proposal: Proposal): string => fingerprint(proposal);
export const approvalKey = (approvalId: string): string => `approval:${approvalId}`;

/** Rows and transitions. PolicyGate decides when to ask, and OwnerDesk brings the answer. Callers provide the transaction. Times are business time. */
export class Approvals {
  #db: Db;
  #clock: Clock;
  constructor(db: Db, clock: Clock) { this.#db = db; this.#clock = clock; }

  get(id: string): ApprovalRow | undefined {
    return this.#db.get<ApprovalRow>("SELECT * FROM approvals WHERE approval_id = ?", id);
  }

  /** At most one is pending or approved for an act. */
  openFor(actionId: string): ApprovalRow | undefined {
    return this.#db.get<ApprovalRow>("SELECT * FROM approvals WHERE action_id = ? AND state IN ('pending', 'approved')", actionId);
  }

  /** The newest answer to exactly this proposal. */
  latest(actionId: string, sha256: string): ApprovalRow | undefined {
    return this.#db.get<ApprovalRow>("SELECT * FROM approvals WHERE action_id = ? AND proposal_sha256 = ? ORDER BY seq DESC LIMIT 1", actionId, sha256);
  }

  inState(...states: ApprovalState[]): ApprovalRow[] {
    return this.#db.all<ApprovalRow>("SELECT * FROM approvals WHERE state IN (SELECT value FROM json_each(?)) ORDER BY seq", JSON.stringify(states));
  }

  request(request: { runId: string; prospect: string | null; proposal: Proposal; reasons: unknown; wording: string | null; validHours: number }): ApprovalRow {
    const { runId, prospect, proposal, reasons, wording, validHours } = request;
    const sha256 = proposalHash(proposal);
    const { n } = this.#db.get<{ n: number }>("SELECT COUNT(*) AS n FROM approvals WHERE action_id = ?", proposal.action)!;
    const id = `appr_${fingerprint([proposal.action, sha256, n]).slice(0, 16)}`;
    this.#db.run(
      `INSERT INTO approvals (approval_id, action_id, run_id, prospect_id, proposal_sha256, proposal_json, reasons_json, wording_sha256, state, requested_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      id, proposal.action, runId, prospect, sha256, canonicalJson(proposal), canonicalJson(reasons), wording, this.#now(), this.#now(validHours));
    return this.get(id)!;
  }

  isExpired(row: ApprovalRow): boolean {
    return row.expires_at <= this.#now();
  }

  /** The owner's answer. An approval is valid from now for the given time. Rejecting also takes back an approval that was not used. */
  decide(id: string, state: "approved" | "rejected", by: { owner: string; commandId: string; note: string }, validHours: number): boolean {
    const from = state === "approved" ? ["pending"] : ["pending", "approved"];
    return this.#db.run(
      "UPDATE approvals SET state = ?, decided_at = ?, decided_by = ?, command_id = ?, note = ?, expires_at = CASE WHEN ? = 'approved' THEN ? ELSE expires_at END WHERE approval_id = ? AND state IN (SELECT value FROM json_each(?))",
      state, this.#now(), by.owner, by.commandId, by.note, state, this.#now(validHours), id, JSON.stringify(from)).changes === 1;
  }

  use(id: string): boolean {
    return this.#db.run("UPDATE approvals SET state = 'used' WHERE approval_id = ? AND state IN ('approved', 'used') AND expires_at > ?", id, this.#now()).changes === 1;
  }

  close(id: string, state: "expired" | "superseded", note: string): void {
    this.#db.run("UPDATE approvals SET state = ?, note = ? WHERE approval_id = ? AND state IN ('pending', 'approved')", state, note, id);
  }

  /** True when the owner's last answer about another message with this wording was yes, and that message was sent with it. */
  allowsWording(sha256: string, exceptAction: string | null): boolean {
    return this.#db.get<{ state: string }>("SELECT state FROM approvals WHERE wording_sha256 = ? AND action_id IS NOT ? AND decided_at IS NOT NULL ORDER BY decided_at DESC, seq DESC LIMIT 1", sha256, exceptAction)?.state === "used";
  }

  /** Deletes what the requests say about a prospect. Returns those that were still open; they can no longer be used. */
  forget(prospect: string): ApprovalRow[] {
    const open = this.inState("pending", "approved").filter((row) => row.prospect_id === prospect);
    for (const row of open) this.close(row.approval_id, "superseded", "the prospect asked us to forget");
    this.#db.run("UPDATE approvals SET proposal_json = NULL WHERE prospect_id = ?", prospect);
    return open;
  }

  #now(hours = 0): string {
    return new Date(this.#clock().getTime() + hours * 3_600_000).toISOString();
  }
}
