import { WordingError } from "../messages/wording.ts";
import type { Registry } from "../registry/load.ts";
import type { DeliveryState } from "../store/deliveries.ts";
import type { Store } from "../store/store.ts";

/** What a customer is told about their order, by the ID of the phrase in messages.json. They hear nothing about the other states. */
export const STATUS_PHRASES: Partial<Record<DeliveryState, string>> = { needs_documents: "order-documents", delivered: "order-delivered", failed: "order-problem" };

/** The words for the news that a task is about. The event names the order and the state, so no old news goes out and nobody can make some up. */
export function statusUpdate(store: Store, registry: Registry, prospect: string, eventId: string): { text: string; evidence: string[] } {
  const [, order, state] = /^order_status:([^:]+):([a-z_]+)$/.exec(eventId) ?? [];
  const row = order === undefined ? undefined : store.deliveries.get(order);
  if (row?.prospect_id !== prospect) throw new WordingError("this task is not about the state of an order of this customer");
  if (row.state !== state) throw new WordingError(`the order is ${row.state.replaceAll("_", " ")} by now, so this news is old`);
  const phrase = registry.messages.phrases.find(({ id }) => id === STATUS_PHRASES[row.state]);
  if (!phrase) throw new WordingError(`there are no words for an order that is ${row.state.replaceAll("_", " ")}`);
  return { text: phrase.text, evidence: [`SAY-${phrase.id}`, `order:${order}`] };
}
