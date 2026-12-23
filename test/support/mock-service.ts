import { NotAppliedError, type ExternalService, type LookupResult, type ServiceRequest } from "../../src/actions/service.ts";
import type { Receipt } from "../../src/store/actions.ts";
import { Db } from "../../src/store/db.ts";
import { canonicalJson } from "../../src/util.ts";

export interface MockOptions {
  /** Present: a repeated key returns the first receipt. */
  idempotencyWindowMs?: number | null;
  /** Present: the service can be asked about a key. */
  settleMs?: number | null;
}

/** lose_answer: applied, then no answer. lose_request: never arrives. hang: applied, never answers. */
export type Fault = "lose_answer" | "lose_request" | "hang" | "unavailable" | "refuse";

/**
 * An invented outside service. It keeps its own database, so its records do not depend on what the agent remembers.
 * It really repeats an effect when it is not idempotent, which is how a duplicate becomes visible.
 */
export class MockService implements ExternalService {
  readonly name = "delivery";
  readonly idempotency?: { windowMs: number | null };
  readonly lookup?: { settleMs: number | null; find: (request: ServiceRequest) => Promise<LookupResult> };
  /** One per call, first to last. */
  faults: Fault[] = [];
  lookupDown = false;
  #db: Db;

  constructor(path: string, options: MockOptions = {}) {
    this.#db = new Db(path);
    this.#db.exec("CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY, key TEXT NOT NULL); CREATE TABLE IF NOT EXISTS effects (id INTEGER PRIMARY KEY, key TEXT NOT NULL, payload TEXT NOT NULL)");
    if (options.idempotencyWindowMs !== undefined) this.idempotency = { windowMs: options.idempotencyWindowMs };
    if (options.settleMs !== undefined) this.lookup = { settleMs: options.settleMs, find: async ({ idempotencyKey }) => this.find(idempotencyKey) };
  }

  async send({ idempotencyKey: key, payload }: ServiceRequest): Promise<Receipt> {
    const fault = this.faults.shift();
    if (fault === "lose_request") throw new Error("connection reset");
    if (fault === "unavailable") throw new NotAppliedError("503 try later", { retryable: true });
    if (fault === "refuse") throw new NotAppliedError("422 unknown product", { retryable: false });
    const receipt = this.apply(key, payload);
    if (fault === "lose_answer") throw new Error("socket hang up");
    if (fault === "hang") return new Promise(() => {});
    return receipt;
  }

  apply(key: string, payload: unknown): Receipt {
    return this.#db.tx(() => {
      this.#db.run("INSERT INTO calls (key) VALUES (?)", key);
      const known = this.idempotency ? this.#receipt(key) : undefined;
      if (known) return known;
      this.#db.run("INSERT INTO effects (key, payload) VALUES (?, ?)", key, canonicalJson(payload));
      return this.#receipt(key)!;
    });
  }

  find(key: string): LookupResult {
    if (this.lookupDown) throw new Error("lookup is unavailable");
    const receipt = this.#receipt(key);
    return receipt ? { status: "found", receipt } : { status: "not_found" };
  }

  get effects(): number {
    return this.#db.get<{ n: number }>("SELECT COUNT(*) AS n FROM effects")!.n;
  }

  get calls(): number {
    return this.#db.get<{ n: number }>("SELECT COUNT(*) AS n FROM calls")!.n;
  }

  close(): void {
    this.#db.close();
  }

  #receipt(key: string): Receipt | undefined {
    const row = this.#db.get<{ id: number }>("SELECT MAX(id) AS id FROM effects WHERE key = ? HAVING COUNT(*) > 0", key);
    return row && { externalId: `ext-${row.id}`, result: { accepted: true } };
  }
}
