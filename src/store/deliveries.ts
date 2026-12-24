import { canonicalJson, sha256Hex, type Clock } from "../util.ts";
import type { Db } from "./db.ts";

/**
 * accepted         the channel has the order and nothing has started
 * needs_documents  the customer has to send something first
 * in_progress      it is being worked on
 * owner_review     the result waits for the owner
 * delivered, failed  the end
 */
export const DELIVERY_STATES = ["accepted", "needs_documents", "in_progress", "owner_review", "delivered", "failed"] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];
export const isOver = (state: DeliveryState): boolean => state === "delivered" || state === "failed";

/** What a channel reports about an order. note is its own text, for the owner only. */
export interface Progress { state: DeliveryState; stage: string | null; note: string | null; release: string | null }

export interface DeliveryRow extends Progress {
  action_id: string;
  prospect_id: string;
  product: string;
  channel: string;
  checks: number;
  problem: string | null;
  checked_at: string | null;
  changed_at: string;
}

const START: Progress = { state: "accepted", stage: null, note: null, release: null };

/** The last known state of every order that a channel accepted, and each change of it. Callers provide the transaction. */
export class Deliveries {
  #db: Db;
  #clock: Clock;
  constructor(db: Db, clock: Clock) { this.#db = db; this.#clock = clock; }

  get(order: string): DeliveryRow | undefined { return this.#db.get<DeliveryRow>("SELECT * FROM deliveries WHERE action_id = ?", order); }

  all(prospect?: string): DeliveryRow[] {
    return this.#db.all<DeliveryRow>("SELECT * FROM deliveries WHERE prospect_id = COALESCE(?, prospect_id) ORDER BY rowid", prospect ?? null);
  }

  history(order: string): { state: DeliveryState; stage: string | null; at: string }[] {
    return this.#db.all("SELECT state, stage, at FROM delivery_history WHERE action_id = ? ORDER BY id", order);
  }

  /** Orders that a channel certainly accepted and that nobody follows yet, whoever found out that they were accepted. */
  untracked(): { action_id: string; scope: string; service: string; product: string }[] {
    return this.#db.all(`SELECT action_id, scope, service, payload_json ->> '$.product' AS product FROM action_ledger
      WHERE kind = 'pilot_order' AND state = 'succeeded' AND basis_json IS NOT NULL AND action_id NOT IN (SELECT action_id FROM deliveries) ORDER BY rowid`);
  }

  start({ action_id, scope, service, product }: ReturnType<Deliveries["untracked"]>[number]): void {
    this.#db.run("INSERT INTO deliveries (action_id, prospect_id, product, channel, state, changed_at) VALUES (?, ?, ?, ?, ?, ?)", action_id, scope, product, service, START.state, this.#now());
    this.#log(action_id, START);
  }

  /** Writes down what the channel said, or why it said nothing. Returns true when the state is another one. What is over stays over. */
  record(order: string, answer: Progress | { problem: string }): boolean {
    const before = this.get(order);
    if (!before || isOver(before.state)) return false;
    const now = this.#now();
    if ("problem" in answer) {
      this.#db.run("UPDATE deliveries SET checks = checks + 1, checked_at = ?, problem = ? WHERE action_id = ?", now, answer.problem.slice(0, 300), order);
      return false;
    }
    const { state, stage, note, release } = answer;
    const moved = before.state !== state || before.stage !== stage;
    this.#db.run("UPDATE deliveries SET checks = checks + 1, checked_at = ?, problem = NULL, state = ?, stage = ?, note = ?, release = ?, changed_at = ? WHERE action_id = ?",
      now, state, stage, note?.slice(0, 1_000) ?? null, release, moved ? now : before.changed_at, order);
    if (moved) this.#log(order, answer);
    return before.state !== state;
  }

  forget(prospect: string): void { this.#db.run("UPDATE deliveries SET note = NULL WHERE prospect_id = ?", prospect); }

  #log(order: string, { state, stage }: Progress): void {
    this.#db.run("INSERT INTO delivery_history (action_id, state, stage, at) VALUES (?, ?, ?, ?)", order, state, stage, this.#now());
  }
  #now(): string { return this.#clock().toISOString(); }
}

export interface ReviewDocument { name: string; sha256: string; document: unknown }
export interface ReviewRow {
  order_id: string;
  prospect_id: string;
  order_json: string | null;
  state: "needs_documents" | "owner_review" | "delivered" | "failed";
  documents_json: string | null;
  report: string | null;
  report_sha256: string | null;
  reason: string | null;
  decided_by: string | null;
  command_id: string | null;
  received_at: string;
  changed_at: string;
}
interface Decision { owner: string; commandId: string; reason: string }

/** The orders that the owner completes by hand. Callers provide the transaction. */
export class Reviews {
  #db: Db;
  #clock: Clock;
  constructor(db: Db, clock: Clock) { this.#db = db; this.#clock = clock; }

  get(order: string): ReviewRow | undefined { return this.#db.get<ReviewRow>("SELECT * FROM reviews WHERE order_id = ?", order); }
  all(): ReviewRow[] { return this.#db.all<ReviewRow>("SELECT * FROM reviews ORDER BY rowid"); }
  documents(row: ReviewRow): ReviewDocument[] { return JSON.parse(row.documents_json ?? "[]") as ReviewDocument[]; }

  /** The same order again is the same row. */
  add(order: string, prospect: string, payload: unknown): void {
    const now = this.#now();
    this.#db.run("INSERT OR IGNORE INTO reviews (order_id, prospect_id, order_json, state, received_at, changed_at) VALUES (?, ?, ?, 'needs_documents', ?, ?)", order, prospect, canonicalJson(payload), now, now);
  }

  prepared(order: string, documents: ReviewDocument[], report: string): void {
    this.#db.run("UPDATE reviews SET state = 'owner_review', documents_json = ?, report = ?, report_sha256 = ?, changed_at = ? WHERE order_id = ? AND state IN ('needs_documents', 'owner_review')",
      canonicalJson(documents), report, sha256Hex(report), this.#now(), order);
  }

  /** False when the order is over already, or when the report is not the one that the owner has read. */
  release(order: string, report: string, { owner, commandId, reason }: Decision): boolean {
    return this.#db.run("UPDATE reviews SET state = 'delivered', reason = ?, decided_by = ?, command_id = ?, changed_at = ? WHERE order_id = ? AND state = 'owner_review' AND report_sha256 = ?",
      reason, owner, commandId, this.#now(), order, report).changes === 1;
  }

  decline(order: string, { owner, commandId, reason }: Decision): boolean {
    return this.#db.run("UPDATE reviews SET state = 'failed', reason = ?, decided_by = ?, command_id = ?, changed_at = ? WHERE order_id = ? AND state IN ('needs_documents', 'owner_review')", reason, owner, commandId, this.#now(), order).changes === 1;
  }

  forget(prospect: string): void { this.#db.run("UPDATE reviews SET order_json = NULL, documents_json = NULL, report = NULL WHERE prospect_id = ?", prospect); }

  #now(): string { return this.#clock().toISOString(); }
}
