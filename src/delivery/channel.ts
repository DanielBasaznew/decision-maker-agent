import type { ExternalService } from "../actions/service.ts";
import type { Progress } from "../store/deliveries.ts";

/**
 * How an approved order reaches whoever carries it out. The registry names one channel for each product, and the name of the service
 * is that ID. The same agent, gate and ledger serve every channel. A new one needs an entry in the catalog and an adapter here.
 */
export interface DeliveryChannel extends ExternalService {
  /** Why no order can be placed now, or null. Then no order is started, and the owner is told. */
  notReady(): string | null;
  /** What the channel says now about an order it has accepted. Changes nothing. Throws when it gives no clear answer. */
  progress(order: string, signal: AbortSignal): Promise<Progress>;
}
/** By the ID in the catalog. */
export type Channels = Readonly<Record<string, DeliveryChannel>>;
export const byName = (...channels: DeliveryChannel[]): Channels => Object.fromEntries(channels.map((channel) => [channel.name, channel]));
