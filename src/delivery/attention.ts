import type { Store } from "../store/store.ts";
import { failureNotice } from "./status.ts";

/** An order that has not moved for this long, in business time, is something for a person. */
const SILENT_DAYS = 3;

/** Orders that somebody has to look at, in our words. What a channel or a customer wrote is not repeated. */
export function ordersToLookAt(store: Store): { prospect: string; why: string; /** Under which the owner was told already. */ ref?: string }[] {
  const since = new Date(store.clock().getTime() - SILENT_DAYS * 86_400_000).toISOString();
  const closed = new Set(store.db.all<{ action_id: string }>("SELECT action_id FROM closed_pilots").map(({ action_id }) => action_id));
  const orders = store.db.all<{ action_id: string; scope: string; state: string }>("SELECT action_id, scope, state FROM action_ledger WHERE kind = 'pilot_order' AND state IN ('uncertain', 'needs_owner', 'failed') ORDER BY rowid");
  return [
    ...orders.map(({ action_id, scope, state }) => ({ prospect: scope, why: state === "failed" ? `the channel refused order ${action_id}` : `nobody knows yet whether order ${action_id} was placed` })),
    ...store.deliveries.all().filter(({ action_id, state }) => !closed.has(action_id) && state !== "delivered").flatMap(({ action_id, prospect_id: prospect, state, changed_at, problem }) => {
      if (state === "failed") return [{ prospect, why: `the delivery of order ${action_id} failed`, ref: failureNotice(action_id) }];
      if (state === "owner_review") return [{ prospect, why: `the report for order ${action_id} waits for the owner` }];
      if (changed_at < since) return [{ prospect, why: `order ${action_id} is ${state.replaceAll("_", " ")} for more than ${SILENT_DAYS} days${problem === null ? "" : ", and its channel gives no answer"}` }];
      return [];
    }),
  ];
}
