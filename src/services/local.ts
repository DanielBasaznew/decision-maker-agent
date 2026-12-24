import { join } from "node:path";
import type { ExternalService, LookupResult, ServiceRequest } from "../actions/service.ts";
import type { Receipt } from "../store/actions.ts";
import { Db } from "../store/db.ts";
import { canonicalJson } from "../util.ts";

export interface LocalServiceOptions {
  /** Present: a repeated key returns the first receipt. null: for ever. */
  idempotencyWindowMs?: number | null;
  /** Present: the service can be asked about a key. */
  settleMs?: number | null;
  /** Keys of one session mean nothing in another. */
  session?: () => string;
}

/**
 * A simulated outside service on this machine. It reaches nobody. It keeps its own database, so its records do not depend on
 * what the agent remembers, and without idempotency it really repeats an effect, which is how a duplicate becomes visible.
 */
export class LocalService implements ExternalService {
  readonly name: string;
  readonly idempotency?: { windowMs: number | null };
  readonly lookup?: { settleMs: number | null; find: (request: ServiceRequest) => Promise<LookupResult> };
  #db: Db;
  #session: () => string;

  constructor(name: string, path: string, options: LocalServiceOptions = {}) {
    this.name = name;
    this.#db = new Db(path);
    this.#db.exec("CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY, key TEXT NOT NULL); CREATE TABLE IF NOT EXISTS effects (id INTEGER PRIMARY KEY, key TEXT NOT NULL, payload TEXT NOT NULL)");
    this.#session = options.session ?? (() => "");
    if (options.idempotencyWindowMs !== undefined) this.idempotency = { windowMs: options.idempotencyWindowMs };
    if (options.settleMs !== undefined) this.lookup = { settleMs: options.settleMs, find: async ({ idempotencyKey }) => this.find(idempotencyKey) };
  }

  async send({ idempotencyKey, payload }: ServiceRequest): Promise<Receipt> {
    return this.apply(idempotencyKey, payload);
  }

  apply(idempotencyKey: string, payload: unknown): Receipt {
    const key = this.#key(idempotencyKey);
    return this.#db.tx(() => {
      this.#db.run("INSERT INTO calls (key) VALUES (?)", key);
      const known = this.idempotency ? this.#receipt(key) : undefined;
      if (known) return known;
      this.#db.run("INSERT INTO effects (key, payload) VALUES (?, ?)", key, canonicalJson(payload));
      return this.#receipt(key)!;
    });
  }

  find(idempotencyKey: string): LookupResult {
    const receipt = this.#receipt(this.#key(idempotencyKey));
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

  #key(key: string): string {
    const session = this.#session();
    return session ? `${session}/${key}` : key;
  }

  #receipt(key: string): Receipt | undefined {
    const row = this.#db.get<{ id: number }>("SELECT MAX(id) AS id FROM effects WHERE key = ? HAVING COUNT(*) > 0", key);
    return row && { externalId: `ext-${row.id}`, result: { accepted: true } };
  }
}

/**
 * The outside services of the business, one for each kind of effect. Tools are given these and know no other. The pipeline is not
 * among them: it is our own database. An adapter for the real market takes the same place once its tools and what they guarantee
 * are known; until then only local ones exist.
 */
export interface Services { mail: ExternalService; calendar: ExternalService; approvals: ExternalService; delivery: ExternalService }
export const SERVICE_NAMES = ["mail", "calendar", "approvals", "delivery"] as const satisfies readonly (keyof Services)[];

export function openLocalServices(dir: string, session: () => string): { services: Services; close: () => void } {
  const open = (name: keyof Services) => new LocalService(name, join(dir, `local-${name}.db`), { idempotencyWindowMs: null, settleMs: 0, session });
  const services = { mail: open("mail"), calendar: open("calendar"), approvals: open("approvals"), delivery: open("delivery") };
  return { services, close: () => { for (const service of Object.values(services)) service.close(); } };
}
