import { StandInHarness } from "../../demo/delivery/stand-in-harness.ts";
import { meets } from "../../demo/memory/scenario.ts";
import { byName } from "../../src/delivery/channel.ts";
import { FactoryChannel, type FactoryAccess } from "../../src/delivery/factory.ts";
import { OwnerReviewChannel } from "../../src/delivery/owner-review.ts";
import type { Operator, OperatorParts } from "../../src/operator.ts";
import { Memory } from "../../src/memory/memory.ts";
import { coreTools } from "../../src/tools/core.ts";
import { pilotTools } from "../../src/tools/pilot.ts";
import { salesTools } from "../../src/tools/sales.ts";
import type { ActionRow } from "../../src/store/actions.ts";
import { AUDIT } from "./discovery-bench.ts";
import { call, finish, say, turnOf } from "./agent-bench.ts";
import { HARNESS } from "./policy-bench.ts";
import { SalesBench } from "./sales-bench.ts";

export { AUDIT, HARNESS };
/** An OpenAPI description with two gaps that OpenAPI itself forbids or that we advise against. */
export const DOCUMENT = { openapi: "3.0.3", info: { title: "Tickets", version: "1" }, security: [], paths: { "/tickets/{id}": { get: { operationId: "getTicket", responses: { 200: { description: "ok" } } } } } };

/** The operator with both real channels: the harness is a stand-in on this machine, and the review queue is the real one. */
export class DeliveryBench extends SalesBench {
  readonly harness = new StandInHarness(() => this.scenario.store.wall());
  /** What the harness needs; null: it is not connected. */
  access: () => FactoryAccess | null = () => this.harness.access;

  constructor() {
    super();
    const script = this.provider.script;
    // A task about news of an order needs no words of a test: the agent has one thing to do.
    this.provider.script = (body, count) => (!JSON.stringify(body.messages).includes("Tell them once, with send_status_update") ? script(body, count) : say(turnOf(body) === 1 ? call("send_status_update") : finish()));
  }

  async open(): Promise<this> {
    await this.provider.start();
    await this.harness.start();
    this.freePlaces();
    this.change(() => {});
    // The scenario brings an agreement of its own. These tests make theirs.
    this.store.db.run("DELETE FROM memory_entries WHERE kind = 'pilot_specification'");
    return this;
  }
  async shut(): Promise<void> { await this.harness.stop(); this.close(); }

  override operator(options: Partial<OperatorParts> = {}): Operator {
    const { store, service } = this;
    const services = { mail: service, calendar: service, approvals: service };
    const channels = byName(new FactoryChannel({ access: () => this.access(), clock: store.clock, wall: store.wall }), new OwnerReviewChannel(store));
    return super.operator({ tools: [...coreTools(services), ...salesTools(services), ...pilotTools(services, channels)], sandbox: [service.name, ...Object.keys(channels)], channels, ...options });
  }

  /** A customer has an offer, accepts it, and has told us everything. The pilot agent will order when it is started. */
  accepts(prospect: string, product = HARNESS, text = "We accept the offer as stated. The pilot should cover our refund tool."): { source: string; eventId: string } {
    const memory = new Memory(this.store, this.scenario.registry);
    const { source } = this.scenario.reply(text, "ada", prospect);
    memory.write({ kind: "decision", key: "our-offer", value: { answer: "accepted", product: { id: product, version: this.scenario.registry.product(product).version }, quote: "We accept the offer as stated." }, source, confidence: "confirmed" }, { by: "conversation", prospect });
    memory.write({ kind: "pilot_specification", key: `pilot-${product}`, value: { product: { id: product, version: this.scenario.registry.product(product).version }, scope: "our refund tool", agreed_on: "2027-01-04", missing: [] }, source, confidence: "confirmed" }, { by: "conversation", prospect });
    meets(memory, product, source, prospect);
    this.willOrder(product);
    return source.event;
  }
  willOrder(product = HARNESS): void { this.will("pilot", [call("read_pilot_spec"), call("submit_pilot_order", { product })]); }

  orders(): ActionRow[] { return this.store.db.all<ActionRow>("SELECT * FROM action_ledger WHERE kind = 'pilot_order' AND basis_json IS NOT NULL ORDER BY rowid"); }
  state(order: string): string | undefined { return this.store.deliveries.get(order)?.state; }
  /** Business time passes, and what became due is worked on. */
  async later(hours: number): Promise<void> { this.scenario.now += hours * 3_600_000; await this.work(); }
  /** Real time passes, as after a wait for a service. */
  async wait(minutes: number): Promise<void> { this.scenario.ahead += minutes * 60_000; await this.work(); }
}
