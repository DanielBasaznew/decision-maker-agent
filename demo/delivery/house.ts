import { byName } from "../../src/delivery/channel.ts";
import { FactoryChannel, type FactoryAccess } from "../../src/delivery/factory.ts";
import { OwnerReviewChannel } from "../../src/delivery/owner-review.ts";
import type { Clock } from "../../src/util.ts";
import type { Operator } from "../../src/operator.ts";
import { coreTools } from "../../src/tools/core.ts";
import { pilotTools } from "../../src/tools/pilot.ts";
import { salesTools } from "../../src/tools/sales.ts";
import { House } from "../discovery/setup.ts";
import { StandInHarness } from "./stand-in-harness.ts";

/** The house with both ways to deliver: a stand-in for the Week 2 harness, and the real review queue. */
export class DeliveryHouse extends House {
  readonly harness = new StandInHarness(() => this.s.store.wall());
  /** null: the harness is not connected, so no order is started. */
  access: () => FactoryAccess | null = () => this.harness.access;
  /** The time that signatures carry. */
  signs: Clock = () => this.s.store.wall();

  override operator(): Operator {
    const { s: { store }, service } = this;
    const services = { mail: service, calendar: service, approvals: service };
    const channels = byName(new FactoryChannel({ access: () => this.access(), clock: store.clock, wall: () => this.signs() }), new OwnerReviewChannel(store));
    return super.operator({ tools: [...coreTools(services), ...salesTools(services), ...pilotTools(services, channels)], sandbox: [service.name, ...Object.keys(channels)], channels });
  }
}
