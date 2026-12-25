import { MARKET_SOURCE } from "../jobs/market.ts";
import type { Store } from "../store/store.ts";
import type { MarketPayload } from "./wire.ts";
import type { ApprovalFact } from "../policy/market.ts";
import type { Closed, Outcome } from "./serve.ts";
import { Knowledge } from "./knowledge.ts";

const ACTS = "SELECT action_id, scope, state, attempts, external_id, last_error, last_dispatched_at AS at, payload_json, result_json FROM action_ledger WHERE kind = 'market' ORDER BY rowid";
interface Row { action_id: string; scope: string; state: string; attempts: number; external_id: string | null; last_error: string | null; at: string | null; payload_json: string; result_json: string | null }

/** How the market of the current session stands: what could be read, prices, each customer, approvals, orders, and what is unclear. */
export function marketReport(store: Store) {
  const know = new Knowledge(store);
  const acts = store.db.all<Row>(ACTS).map((row) => ({ ...row, payload: JSON.parse(row.payload_json) as MarketPayload }));
  const session = store.sessions.current();
  const outcomes = new Map(know.like<Outcome>("outcome:").map(({ key, value }) => [key, value]));
  const orders = new Map(know.like<{ order: string; status: string }>("order:").map(({ key, value }) => [key, value]));
  const leads = new Set([...know.leads.map(({ id }) => id), ...know.mails.map(({ lead }) => lead), ...outcomes.keys()]);
  const name = ({ payload, state }: { payload: MarketPayload; state: string }) => `${payload.tool} ${state}`;
  return {
    session: session ? { run: session.run_id, state: session.state, virtual_now: session.virtual_now } : null,
    discovery: know.get("discovery") ? "done" : know.get("read") ? "asking the owner's people" : session?.state === "open" ? "not finished" : "none",
    parts: Object.fromEntries(know.like<{ ok: boolean; why?: string }>("form:").map(({ key, value }) => [key, value.ok ? "ok" : value.why ?? "cannot be read"])),
    products: know.products.map((id) => know.product(id)),
    customers: [...leads].map((lead) => ({ lead, company: know.leads.find(({ id }) => id === lead)?.company ?? "", mails: know.mails.filter((mail) => mail.lead === lead).length, opted_out: know.isOptedOut(lead, null), stage: outcomes.get(lead)?.stage ?? "no result yet", reason: outcomes.get(lead)?.reason ?? "", ...(outcomes.get(lead)?.confirmed === false ? { crm: "did not confirm this stage" } : {}), ...(orders.has(lead) ? { order: orders.get(lead) } : {}) })),
    /** Every mail: answered by which confirmed acts, or why not. "open": still being worked on. */
    mails: know.mails.map(({ eventId, lead }) => { const closed = know.get<Closed>(`closed:${eventId}`); return { mail: eventId, lead, answered: closed ? closed.reply.length > 0 : false, ...(closed ? {} : { open: true }), ...(closed?.none ? { why_not: closed.none } : {}), ...(closed?.missed ? { missed: closed.missed } : {}) }; }),
    approvals: know.like<ApprovalFact>("approval:").map(({ key, value }) => ({ approval: key, ...value })),
    acts: Object.fromEntries([...new Set(acts.map(name))].map((each) => [each, acts.filter((act) => name(act) === each).length])),
    unclear: acts.filter(({ state }) => state === "uncertain" || state === "needs_owner").map(({ action_id, scope, state, payload, last_error }) => ({ action: action_id, tool: payload.tool, about: scope, state, why: last_error })),
  };
}

/** How the work on an event of the simulation ended, in a few words. undefined: it goes on. A decision of the owner wakes whoever waited for it, so its work is over when theirs is. */
export function endOfWork(store: Store, eventId: string): string | undefined {
  const own = store.db.get<{ kind: string; state: string; result: string | null }>("SELECT e.kind, r.state, a.result_json AS result FROM inbound_events e JOIN runs r ON r.event = e.id LEFT JOIN agent_runs a ON a.run_id = r.run_id WHERE e.source = ? AND e.event_id = ?", MARKET_SOURCE, eventId);
  if (own?.state !== "succeeded") return undefined;
  if (own.kind === "approval.decided" && store.db.get("SELECT 1 FROM runs WHERE workflow IN ('market', 'market_mail') AND state IN ('queued', 'running', 'waiting')")) return undefined;
  const { summary } = JSON.parse(own.result ?? "{}") as { summary?: unknown };
  return typeof summary === "string" && summary ? summary : "The work on it is done.";
}

/** What was said in the market, both ways, in the order in which it was said. */
export function marketTalk(store: Store) {
  const know = new Knowledge(store);
  const ours = store.db.all<Row>(ACTS).flatMap(({ action_id, scope, state, at, payload_json, result_json }) => {
    const { tool, arguments: args, about } = JSON.parse(payload_json) as MarketPayload;
    if (state !== "succeeded" || (tool !== "ask_person" && tool !== "world_channel_send")) return [];
    const text = tool === "ask_person" ? args["question"] : (args["payload"] as { body?: string; text?: string }).body ?? (args["payload"] as { text?: string }).text;
    return [{ at: at!, team: scope, from: "operator", person: (about["person"] ?? null) as string | null, tool, action: action_id, text: String(text), ...(tool === "ask_person" ? { answer: JSON.parse(result_json ?? "null") as unknown } : {}) }];
  });
  return [...ours, ...know.mails.map(({ at, lead, person, text }) => ({ at, team: lead, from: "prospect", person, text }))].sort((a, b) => a.at.localeCompare(b.at));
}
