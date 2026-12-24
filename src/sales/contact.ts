import type { Memory } from "../memory/memory.ts";
import type { Entry } from "../memory/schema.ts";
import type { ActBasis, ActionRow } from "../store/actions.ts";

/**
 * not_contacted  no message in either direction
 * contacted      we wrote, and nobody has answered yet
 * talking        they have written to us
 * silent         every message we may send without an answer was sent
 * call_booked    a call lies ahead
 * agreed         they accepted an offer
 * declined       they said no
 */
export type ContactState = "not_contacted" | "contacted" | "talking" | "silent" | "call_booked" | "agreed" | "declined";

export interface Contact {
  state: ContactState;
  /** They wrote last, so they wait for us. */
  theirTurn: boolean;
  /** Our messages since then that nobody asked for. The answer to their last message is not one of them. */
  unanswered: number;
  /** How many more of them may follow. After an answer of ours only reminders are left, because it was the first message. */
  left: number;
}

export interface Call { prospect: string; start: string; /** What they said about who will be there, or null. */ role: string | null; action: string }

export const CALL_TOOL = "book_call";
const SENT = ["in_progress", "uncertain", "needs_owner", "succeeded"];
const basisOf = ({ basis_json }: ActionRow) => JSON.parse(basis_json ?? "null") as ActBasis | null;

/** Calls that were booked, from the ledger. The times stand in the evidence of the act, where only code writes. */
export function calls(memory: Memory, prospect?: string): Call[] {
  return memory.actions("message", prospect).flatMap((row) => {
    const { tool, evidence = [] } = basisOf(row) ?? {};
    const value = (name: string) => evidence.find((entry) => entry.startsWith(`${name}:`))?.slice(name.length + 1) ?? null;
    const start = value("call");
    return tool === CALL_TOOL && start && SENT.includes(row.state) ? [{ prospect: row.scope, start, role: value("role"), action: row.action_id }] : [];
  });
}

/** When the contact limit lets us write to them unasked (RULE-07), or null when it does not until they answer. The gate still judges the message. */
export function mayWriteAt(memory: Memory, prospect: string): Date | null {
  const { first_messages, follow_ups, minimum_days_between } = memory.registry.owner.limits.contact;
  const now = memory.store.clock();
  const last = memory.entries({ prospect, kinds: ["message"] }).map(({ sourceAt }) => sourceAt).sort().at(-1);
  const since = memory.actions("message", prospect).filter(({ state, last_dispatched_at }) => SENT.includes(state) && (last === undefined || last_dispatched_at! >= last)).map(({ last_dispatched_at }) => last_dispatched_at!).sort();
  if (since.length === 0) return now;
  if (since.length - (last === undefined ? 0 : 1) >= first_messages + follow_ups) return null;
  return new Date(Math.max(now.getTime(), Date.parse(since.at(-1)!) + minimum_days_between * 86_400_000));
}

/** Where the conversation stands, worked out from the records. exceptRun: a run that continues does not count its own messages. */
export function contactWith(memory: Memory, prospect: string, exceptRun?: string): Contact {
  const { first_messages, follow_ups } = memory.registry.owner.limits.contact;
  const received = memory.entries({ prospect, kinds: ["message"] }).map(({ sourceAt }) => sourceAt).sort();
  const last = received.at(-1);
  const sent = memory.actions("message", prospect).filter(({ state, run_id }) => SENT.includes(state) && run_id !== exceptRun);
  const since = sent.filter(({ last_dispatched_at }) => last === undefined || last_dispatched_at! >= last).length;
  const unanswered = Math.max(0, last === undefined ? since : since - 1);
  const left = Math.max(0, (last === undefined ? first_messages : 0) + follow_ups - unanswered);
  const decision = (memory.entries({ prospect, kinds: ["decision"] }) as Entry<"decision">[]).at(-1)?.value.answer;
  const state = ((): ContactState => {
    if (decision === "accepted") return "agreed";
    if (decision === "declined") return "declined";
    if (calls(memory, prospect).some(({ start }) => start > memory.store.clock().toISOString())) return "call_booked";
    if (left === 0) return "silent";
    return last !== undefined ? "talking" : sent.length > 0 ? "contacted" : "not_contacted";
  })();
  return { state, theirTurn: last !== undefined && since === 0, unanswered, left };
}
