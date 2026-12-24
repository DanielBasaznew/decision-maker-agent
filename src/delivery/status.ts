import { WordingError } from "../messages/wording.ts";
import type { Registry } from "../registry/load.ts";
import type { ActBasis } from "../store/actions.ts";
import type { DeliveryState } from "../store/deliveries.ts";
import type { Store } from "../store/store.ts";

export type News = "ordered" | "needs_documents" | "delivered" | "failed";
/** What a customer is told about their order, by the ID of the phrase in messages.json. An audit is confirmed together with the request for its documents. */
const PHRASES: Record<News, string> = { ordered: "order-confirmed", needs_documents: "order-documents", delivered: "order-delivered", failed: "order-problem" };
/** The news in a state. They hear nothing about a result that waits for the owner. */
export const newsIn = (state: DeliveryState): News | null => (state === "accepted" || state === "in_progress" ? "ordered" : state === "owner_review" ? null : state);
export const newsEvent = (order: string, news: News): string => `order_status:${order}:${news}`;
/** The name under which the owner is told about a delivery that failed. */
export const failureNotice = (order: string): string => `delivery_failed:${order}`;

/** The order and the news that a task is about, if the order is on record as placed by this customer. */
export function orderNews(store: Store, prospect: string, { source, eventId }: ActBasis["occasion"]): { order: string; news: News; state: DeliveryState } | undefined {
  const [, order, news] = /^order_status:([^:]+):([a-z_]+)$/.exec(source === "runtime" ? eventId : "") ?? [];
  const row = order === undefined ? undefined : store.deliveries.get(order);
  if (!row || row.prospect_id !== prospect || !Object.hasOwn(PHRASES, news!) || store.actions.get(order!)?.state !== "succeeded") return undefined;
  return { order: order!, news: news as News, state: row.state };
}

/** The words for the news that a task is about. The event names the order and the news, so nothing old goes out and nobody can make some up. */
export function statusUpdate(store: Store, registry: Registry, prospect: string, event: ActBasis["occasion"]): { text: string; evidence: string[] } {
  const about = orderNews(store, prospect, event);
  if (!about) throw new WordingError("this task is not about the state of an order of this customer");
  const { order, news, state } = about;
  if (newsIn(state) !== news) throw new WordingError(`the order is ${state.replaceAll("_", " ")} by now, so this news is old`);
  const phrase = registry.messages.phrases.find(({ id }) => id === PHRASES[news]);
  if (!phrase) throw new WordingError(`there are no words for an order that is ${news.replaceAll("_", " ")}`);
  return { text: phrase.text, evidence: [`SAY-${phrase.id}`, `order:${order}`] };
}
