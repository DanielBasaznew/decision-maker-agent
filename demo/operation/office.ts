// The whole operator on one database, as the program builds it, for the demonstration of its operation and for a second process that is
// killed. Its business time is only ever what the simulation says: every step of it is a call of the real endpoint.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as z from "zod";
import { byName } from "../../src/delivery/channel.ts";
import { FactoryChannel, type FactoryAccess } from "../../src/delivery/factory.ts";
import { OwnerReviewChannel } from "../../src/delivery/owner-review.ts";
import { receiveListing, type Listing } from "../../src/discovery/intake.ts";
import { Endpoint } from "../../src/endpoint/endpoint.ts";
import { PermanentError } from "../../src/errors.ts";
import type { EventReader } from "../../src/jobs/market.ts";
import { Logger } from "../../src/log.ts";
import { Memory } from "../../src/memory/memory.ts";
import type { Transport } from "../../src/model/types.ts";
import { assembleOperator, type Operator } from "../../src/operator.ts";
import { loadRegistry, type Registry } from "../../src/registry/load.ts";
import { SecretBox } from "../../src/secrets.ts";
import { Store } from "../../src/store/store.ts";
import { coreTools } from "../../src/tools/core.ts";
import { pilotTools } from "../../src/tools/pilot.ts";
import { salesTools } from "../../src/tools/sales.ts";
import { MockService } from "../../test/support/mock-service.ts";
import { MockOwner } from "../agents/mock-owner.ts";
import { StandInHarness } from "../delivery/stand-in-harness.ts";

/** An invented form of a message. The real one is not known, and nothing in src/ reads this. */
const Mail = z.object({ invented_team: z.string(), invented_person: z.string(), invented_text: z.string() });
const readInvented: EventReader = (payload) => {
  const mail = Mail.safeParse(payload);
  if (!mail.success) throw new PermanentError("this is not the mail that the demonstration sends");
  return { prospect: mail.data.invented_team, person: mail.data.invented_person, text: mail.data.invented_text };
};

export interface Parts { store: Store; registry: () => Registry; service: MockService; access: () => FactoryAccess; ownerKey: string; transport: Transport; log: Logger; sleep: (ms: number) => Promise<void> }

export function assemble({ store, registry, service, access, ownerKey, transport, log, sleep }: Parts): Operator {
  const services = { mail: service, calendar: service, approvals: service };
  const channels = byName(new FactoryChannel({ access, clock: store.clock, wall: store.wall }), new OwnerReviewChannel(store));
  return assembleOperator({
    store, registry, transport, ownerKey, log, channels, readers: { "mail.received": readInvented }, gateway: { sleep },
    tools: [...coreTools(services), ...salesTools(services), ...pilotTools(services, channels)], sandbox: [service.name, ...Object.keys(channels)],
  });
}

/** Noon at the model provider, whose day must not end by chance while the demonstration runs. */
export const NOON = Date.parse("2026-12-24T20:00:00Z");

/** The program, from its start until it is started again. */
export class Office {
  readonly dir = mkdtempSync(join(tmpdir(), "dma-operation-"));
  readonly path = join(this.dir, "operator.db");
  readonly service = new MockService(join(this.dir, "service.db"), { settleMs: 0, idempotencyWindowMs: null });
  readonly harness = new StandInHarness(() => this.wall());
  readonly owner: MockOwner;
  /** Real time that has passed on top of this computer's clock, which is set to one fixed day, for leases, quotas and pauses. It never moves business time. */
  ahead = NOON - Date.now();
  /** Every step of business time, by the event that made it. */
  readonly told: { event: string; virtual_now: string }[] = [];
  registry: Registry;
  store!: Store;
  operator!: Operator;
  #endpoint!: Endpoint;
  readonly #transport: Transport;

  constructor(transport: Transport, registry: Registry = loadRegistry("registries")) {
    this.#transport = transport;
    this.registry = registry;
    this.owner = new MockOwner(this.registry.owner.id, this.wall);
    this.boot();
  }

  readonly wall = (): Date => new Date(Date.now() + this.ahead);
  get desk() { return this.operator.desk; }
  get memory(): Memory { return new Memory(this.store, this.registry); }

  boot(): void {
    const log = new Logger(() => {});
    const registry = () => this.registry;
    this.store = Store.forMarket(this.path, this.wall);
    this.operator = assemble({ store: this.store, registry, service: this.service, access: () => this.harness.access, ownerKey: this.owner.key, transport: this.#transport, log, sleep: async (ms) => { this.ahead += ms; } });
    // Here the work is done by work(), between two calls, so there is no loop to hold.
    const loop = { hold: async <T>(_ms: number, fn: () => T) => fn(), wake: () => {} };
    this.#endpoint = new Endpoint({ store: this.store, registry, loop, box: new SecretBox("invented"), log, identity: { name: "operator", version: "0" }, readable: ["mail.received"] });
  }
  /** Everything that is not in the database is gone. */
  restart(): void { this.store.close(); this.boot(); }

  async begin(virtual_now: string): Promise<void> {
    const world = { mcp_url: "https://world.invalid/api/mcp", operator_token: "invented-token", expires_at: "2099-01-01T00:00:00Z" };
    await this.#endpoint.call("start_session", { run_id: "invented-run", client_name: "Invented client", brief: "Sell pilots.", goal: { text: "Two pilots", measure: "signed_pilots" }, world, virtual_now });
    this.told.push({ event: "start_session", virtual_now });
  }
  /** One event of the simulation. Returns what the endpoint answers. */
  async event(event_id: string, kind: string, virtual_now: string, payload: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const answer = await this.#endpoint.call("deliver", { event_id, kind, virtual_now, payload });
    this.told.push({ event: event_id, virtual_now });
    return answer;
  }
  /** What a directory says. There is no adapter for a real one yet. */
  list(listings: readonly Listing[]): void { for (const listing of listings) receiveListing(this.store, this.registry, listing); }

  /** What the loop of the program does: one piece of work after the other until nothing is due. */
  async work(): Promise<number> {
    let done = 0;
    while (await this.operator.runNext()) done++;
    return done;
  }
  count(sql: string): number { return this.store.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${sql}`)!.n; }
  async close(): Promise<void> {
    await this.harness.stop();
    this.service.close();
    this.store.close();
    rmSync(this.dir, { recursive: true, force: true });
  }
}
