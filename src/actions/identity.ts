import type { Db } from "../store/db.ts";
import { PermanentError } from "../errors.ts";

/**
 * What an act answers or follows from: a stored event, and for an order the registered product. Nothing in it is a name that
 * a model chose, so a repeated or restarted run finds the same act again.
 */
export interface Occasion {
  source: string;
  eventId: string;
  product?: string;
}

/**
 * The business key of an act: one tool acts once for one occasion. A second message for the same occasion is the same act, and
 * the ledger refuses it when its content differs. A new message, order or question needs a new event.
 */
export function businessKey(db: Db, tool: string, { source, eventId, product }: Occasion): string {
  if (!db.get("SELECT 1 FROM inbound_events WHERE source = ? AND event_id = ?", source, eventId)) throw new PermanentError(`${tool} names event ${source}/${eventId}, which was never received`);
  return [tool, `${source}/${eventId}`, ...(product === undefined ? [] : [product])].join(" ");
}
