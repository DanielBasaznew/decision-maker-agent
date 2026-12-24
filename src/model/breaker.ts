import type { Db } from "../store/db.ts";
import type { Clock } from "../util.ts";

/** So many attempts in a row without a usable answer, of all agents together, pause the model. */
export const PAUSE_AFTER = 5;
/** The first pause. Each probe that fails doubles it, up to the longest. */
export const FIRST_PAUSE_MS = 60_000;
export const LONGEST_PAUSE_MS = 1_800_000;
/** A probe that never ended, because its process died, blocks the next one no longer than this. */
const PROBE_LEASE_MS = 120_000;

/**
 * What an attempt says about the model. up: it answered, also with a refusal. down: it was overloaded, silent or unreachable.
 * unclear: we stopped the call, or a rate limit answered, which has its own wait.
 */
export type Health = "up" | "down" | "unclear";

export interface Pause {
  provider: string; model: string;
  /** Attempts in a row without a usable answer. */
  failures: number;
  /** Pauses of the current or the last incident. */
  pauses: number;
  /** null: the model is in use. */
  opened_at: string | null;
  retry_at: string | null;
  probe_call: number | null;
  probe_until: string | null;
  closed_at: string | null;
}

/**
 * The circuit breaker. It stands in the database, so every agent, process and restart shares it. closed: requests go out. open: none
 * does until retry_at. Then exactly one request goes out as a probe, and its result opens or closes the model for everybody. Callers
 * provide the transaction. Time is real time: a provider's outage has nothing to do with the simulation.
 */
export class Breaker {
  readonly #db: Db;
  readonly #clock: Clock;
  constructor(db: Db, clock: Clock) { this.#db = db; this.#clock = clock; }

  of(provider: string, model: string): Pause | undefined {
    return this.#db.get<Pause>("SELECT * FROM model_breakers WHERE provider = ? AND model = ?", provider, model);
  }
  all(): Pause[] { return this.#db.all<Pause>("SELECT * FROM model_breakers ORDER BY provider, model"); }

  /** Until when nothing may be sent. "probe": this request may go, and shows whether the model works again. */
  admit(provider: string, model: string): { until: Date } | "probe" | "closed" {
    const pause = this.of(provider, model);
    if (!pause || pause.opened_at === null) return "closed";
    const now = this.#clock().toISOString();
    if (pause.retry_at! > now) return { until: new Date(pause.retry_at!) };
    if (pause.probe_call !== null && pause.probe_until! > now) return { until: new Date(pause.probe_until!) };
    return "probe";
  }

  probe(provider: string, model: string, call: number): void {
    this.#db.run("UPDATE model_breakers SET probe_call = ?, probe_until = ? WHERE provider = ? AND model = ?", call, this.#in(PROBE_LEASE_MS), provider, model);
  }

  /** Records the result of an attempt. "opened" and "closed" are told once for each change. */
  note(provider: string, model: string, call: number, health: Health): "opened" | "closed" | undefined {
    const before = this.of(provider, model);
    const open = before !== undefined && before.opened_at !== null;
    const where = [provider, model] as const;
    if (health === "up") {
      if (before) this.#db.run("UPDATE model_breakers SET failures = 0, opened_at = NULL, retry_at = NULL, probe_call = NULL, probe_until = NULL, closed_at = CASE WHEN opened_at IS NULL THEN closed_at ELSE ? END WHERE provider = ? AND model = ?", this.#in(0), ...where);
      return open ? "closed" : undefined;
    }
    if (health === "unclear") {
      this.#db.run("UPDATE model_breakers SET probe_call = NULL, probe_until = NULL WHERE provider = ? AND model = ? AND probe_call = ?", ...where, call);
      return undefined;
    }
    this.#db.run("INSERT INTO model_breakers (provider, model, failures) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET failures = failures + 1", ...where);
    const { failures, pauses, probe_call } = this.of(provider, model)!;
    // A request that was already on its way when the pause began says nothing new. Only the probe makes the pause longer.
    if (open ? probe_call !== call : failures < PAUSE_AFTER) return undefined;
    const length = Math.min(LONGEST_PAUSE_MS, FIRST_PAUSE_MS * 2 ** (open ? pauses : 0));
    this.#db.run("UPDATE model_breakers SET opened_at = COALESCE(opened_at, ?), pauses = ?, retry_at = ?, probe_call = NULL, probe_until = NULL WHERE provider = ? AND model = ?", this.#in(0), open ? pauses + 1 : 1, this.#in(length), ...where);
    return "opened";
  }

  #in(ms: number): string { return new Date(this.#clock().getTime() + ms).toISOString(); }
}
