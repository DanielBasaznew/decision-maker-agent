// Ported from Week 2 verified-delivery-harness, src/relay/items.ts @ 4d20e97. Changed here: only fields that were seen in real
// traffic are read, and the run of the item is used.
/**
 * An item of the relay's inbox, as seen in real traffic on 2026-12-15 (Factory contract):
 *   message_id  ^[A-Za-z0-9_.:-]{1,160}$        run_id  string, or null during the checks
 *   kind        "health" or "call"              tool, args  the call ("describe" for a health check)
 *               "webhook": a service of the market tells us something, as seen on 2026-12-25 in practice 5. webhook_id is the same in
 *               each of the four tries, and message_id is not. type and body.type name the event, and body.data holds it.
 *   sent_at, deadline (ISO), deadline_ms (absolute, epoch milliseconds), delivery
 * The documentation also names "probe", which was not seen.
 */
export interface RelayItem {
  messageId: string;
  kind: string;
  runId: string | null;
  /** Both by the clock of the relay, in milliseconds. */
  deadline: number | undefined;
  sentAt: number | undefined;
  call: { tool: string; args: Record<string, unknown> } | null;
}

/** The name under which the endpoint takes what a service of the market tells us. It is no tool of the contract, so nobody can call it. */
export const WEBHOOK = "webhook:event";
const MESSAGE_ID = /^[A-Za-z0-9_.:-]{1,160}$/;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** null: without a usable message_id it can be neither acknowledged nor answered. */
export function parseItem(item: unknown): RelayItem | null {
  if (!isRecord(item) || typeof item["message_id"] !== "string" || !MESSAGE_ID.test(item["message_id"])) return null;
  const { message_id: messageId, kind, run_id: runId, deadline_ms: deadline, sent_at: sent, tool, args = {} } = item;
  // A check of our health needs no more than its kind.
  const name = typeof tool === "string" && tool !== "" ? tool : kind === "health" || kind === "probe" ? "describe" : undefined;
  const body = kind === "webhook" && isRecord(item["body"]) ? item["body"] : undefined;
  const news = body !== undefined && typeof body["type"] === "string" && typeof item["webhook_id"] === "string" && MESSAGE_ID.test(item["webhook_id"]) && isRecord(body["data"])
    ? { tool: WEBHOOK, args: { event_id: item["webhook_id"], kind: body["type"], payload: body["data"] } } : null;
  const isCall = (kind === "call" || kind === "health" || kind === "probe") && name !== undefined && isRecord(args);
  return {
    messageId: messageId as string, kind: typeof kind === "string" ? kind : "", runId: typeof runId === "string" ? runId : null,
    deadline: typeof deadline === "number" && Number.isFinite(deadline) && deadline > 0 ? deadline : undefined,
    sentAt: typeof sent === "string" && !Number.isNaN(Date.parse(sent)) ? Date.parse(sent) : undefined,
    call: isCall ? { tool: name, args } : news,
  };
}

/** Field names and types, never a value, so an unknown item can be logged. */
export function shapeOf(value: unknown, depth = 3): unknown {
  if (value === null) return "null";
  if (Array.isArray(value)) return depth > 0 && value.length > 0 ? [shapeOf(value[0], depth - 1)] : "array";
  if (typeof value !== "object") return typeof value;
  return depth === 0 ? "object" : Object.fromEntries(Object.entries(value).slice(0, 40).map(([key, inner]) => [key, shapeOf(inner, depth - 1)]));
}
