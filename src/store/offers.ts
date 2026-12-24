import type { Product } from "../registry/schema.ts";
import { canonicalJson, type Clock } from "../util.ts";
import type { Db } from "./db.ts";

/** The terms that one message of ours stated to one prospect. */
export interface Offer {
  action: string;
  product: string;
  /** The product record the terms come from, and its prices at that time. */
  version: string;
  pricing: Product["pricing"];
  made_at: string;
  /** null: the owner had set no validity when it was sent, so nobody can say how long it holds. */
  valid_until: string | null;
}

/**
 * Prices that a prospect was told. Written by PolicyGate in the transaction that starts the send, so each one was authorized. It
 * counts as communicated once the ledger says that the message arrived. Times are business time.
 */
export class Offers {
  #db: Db;
  #clock: Clock;
  constructor(db: Db, clock: Clock) { this.#db = db; this.#clock = clock; }

  /** Callers provide the transaction. A message that was not sent after all may be worded again, and then replaces its offers. */
  record(action: string, prospect: string, products: readonly Product[], validDays: number | null): void {
    this.#db.run("DELETE FROM offers WHERE action_id = ?", action);
    const now = this.#clock().getTime();
    for (const { id, version, pricing } of products) {
      this.#db.run("INSERT INTO offers (action_id, product, prospect_id, version, pricing_json, made_at, valid_until) VALUES (?, ?, ?, ?, ?, ?, ?)",
        action, id, prospect, version, canonicalJson(pricing), new Date(now).toISOString(), validDays === null ? null : new Date(now + validDays * 86_400_000).toISOString());
    }
  }

  /** What this prospect has received, newest first. */
  communicated(prospect: string, product?: string): Offer[] {
    return this.#db.all<Omit<Offer, "pricing"> & { pricing_json: string }>(
      `SELECT o.action_id AS action, product, version, pricing_json, made_at, valid_until FROM offers o JOIN action_ledger USING (action_id)
       WHERE prospect_id = ?1 AND state = 'succeeded' AND (?2 IS NULL OR product = ?2) ORDER BY made_at DESC, o.rowid DESC`, prospect, product ?? null)
      .map(({ pricing_json, ...offer }) => ({ ...offer, pricing: JSON.parse(pricing_json) as Product["pricing"] }));
  }
}
