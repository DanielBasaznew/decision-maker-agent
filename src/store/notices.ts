import type { Clock } from "../util.ts";
import type { Db } from "./db.ts";

/** Something the owner is told without having asked. ref names its cause, so the same thing is told once. */
export interface Notice { ref: string; kind: string; prospect: string | null; text: string; at: string }

/** What the runtime reports to the owner. `npm run owner -- notices` shows it. In our words only: nothing a stranger wrote stands here. Callers provide the transaction. */
export class Notices {
  #db: Db;
  #clock: Clock;
  constructor(db: Db, clock: Clock) { this.#db = db; this.#clock = clock; }

  /** False when it was told before. */
  tell(ref: string, kind: string, text: string, prospect: string | null = null): boolean {
    return this.#db.run("INSERT OR IGNORE INTO owner_notices (ref, kind, prospect_id, text, at) VALUES (?, ?, ?, ?, ?)", ref, kind, prospect, text, this.#clock().toISOString()).changes === 1;
  }
  has(ref: string): boolean { return this.#db.get("SELECT 1 FROM owner_notices WHERE ref = ?", ref) !== undefined; }
  all(): Notice[] { return this.#db.all<Notice>("SELECT ref, kind, prospect_id AS prospect, text, at FROM owner_notices ORDER BY id"); }
}
