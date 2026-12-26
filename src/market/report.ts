import { MARKET_SOURCE } from "../jobs/market.ts";
import { AGENT_WORKFLOW } from "../jobs/worker.ts";
import type { Store } from "../store/store.ts";
import type { MarketPayload } from "./wire.ts";
import { MARKET_APPROVAL, type ApprovalFact } from "../policy/market.ts";
import type { Closed, Delivery, Outcome } from "./serve.ts";
import { ORDERS_ARE_FREE, type OwnerPolicy } from "./authority.ts";
import { Knowledge, READERS } from "./knowledge.ts";

const ACTS = "SELECT action_id, scope, state, attempts, external_id, last_error, last_dispatched_at AS at, payload_json, result_json FROM action_ledger WHERE kind = 'market' ORDER BY rowid";
interface Row { action_id: string; scope: string; state: string; attempts: number; external_id: string | null; last_error: string | null; at: string | null; payload_json: string; result_json: string | null }

/** How the market of the current session stands: what could be read, prices, each customer, approvals, orders, and what is unclear. */
export function marketReport(store: Store) {
  const know = new Knowledge(store);
  const acts = store.db.all<Row>(ACTS).map((row) => ({ ...row, payload: JSON.parse(row.payload_json) as MarketPayload }));
  const session = store.sessions.current();
  const outcomes = new Map(know.like<Outcome>("outcome:").map(({ key, value }) => [key, value]));
  const orders = new Map(know.like<{ order: string; status: string }>("order:").map(({ key, value }) => [key, value]));
  const deliveries = new Map(know.like<Delivery>("delivery:").map(({ key, value }) => [key, value]));
  const leads = new Set([...know.leads.map(({ id }) => id), ...know.mails.map(({ lead }) => lead), ...outcomes.keys()]);
  const name = ({ payload, state }: { payload: MarketPayload; state: string }) => `${payload.tool} ${state}`;
  return {
    session: session ? { run: session.run_id, state: session.state, virtual_now: session.virtual_now } : null,
    discovery: know.get("discovery") ? "done" : know.get("read") ? "asking the owner's people" : session?.state === "open" ? "not finished" : "none",
    parts: Object.fromEntries(know.like<{ ok: boolean; why?: string }>("form:").map(({ key, value }) => [key, value.ok ? "ok" : value.why ?? "cannot be read"])),
    products: know.products.map((id) => know.product(id)),
    customers: [...leads].map((lead) => ({ lead, company: know.leads.find(({ id }) => id === lead)?.company ?? "", mails: know.mails.filter((mail) => mail.lead === lead).length, opted_out: know.isOptedOut(lead, null), stage: outcomes.get(lead)?.stage ?? "no result yet", reason: outcomes.get(lead)?.reason ?? "", ...(outcomes.get(lead)?.confirmed === false ? { crm: outcomes.get(lead)?.shows ? `did not confirm this stage; it shows ${outcomes.get(lead)!.shows}` : "did not confirm this stage" } : {}), ...(orders.has(lead) ? { order: orders.get(lead) } : {}), ...(deliveries.has(lead) ? { delivery: deliveries.get(lead) } : {}) })),
    /** Every mail: answered by which confirmed acts, or why not. "open": still being worked on. */
    mails: know.mails.map(({ eventId, lead }) => { const closed = know.get<Closed>(`closed:${eventId}`); return { mail: eventId, lead, answered: closed ? closed.reply.length > 0 : false, ...(closed ? {} : { open: true }), ...(closed?.none ? { why_not: closed.none } : {}), ...(closed?.missed ? { missed: closed.missed } : {}) }; }),
    // subject is what the market got, read from the act that was sent. order is our own name for what the request is about.
    approvals: know.like<ApprovalFact>("approval:").map(({ key, value: { subject: order, ...value } }) => ({ approval: key, subject: sentSubject(store, value.act), order, ...value })),
    /** The owner's own rule that an order at the price in force needs no approval, with their words and its scope. null: they have not said so. */
    orders_without_approval: know.get<OwnerPolicy>(ORDERS_ARE_FREE) ?? null,
    /** Whom a rule of the owner wanted to be asked before an offer, and what they said. null: they could not be reached. */
    consulted: Object.fromEntries(know.like<{ person: string; answer: string | null }[]>("consulted:").map(({ key, value }) => [key, value])),
    /** What became of each change of the owner in the CRM, and where the company size came from that its tool wants. */
    policy_sync: Object.fromEntries(know.like<Record<string, unknown>>("policy-sync:").map(({ key, value }) => [key, value])),
    /** Who did the work: the agents in the shared executor, or fixed rules. Each run of an agent has its own checkpoints and trace. */
    work: workOf(store),
    acts: Object.fromEntries([...new Set(acts.map(name))].map((each) => [each, acts.filter((act) => name(act) === each).length])),
    unclear: acts.filter(({ state }) => state === "uncertain" || state === "needs_owner").map(({ action_id, scope, state, payload, last_error }) => ({ action: action_id, tool: payload.tool, about: scope, state, why: last_error })),
  };
}

/** How much of the market's work the agents did themselves. An act counts for the run that sent it. */
function workOf(store: Store) {
  const runs = store.db.all<{ agent: string; runs: number; turns: number }>("SELECT a.agent_id AS agent, COUNT(*) AS runs, SUM((SELECT COUNT(*) FROM trace_steps t WHERE t.run_id = a.run_id AND t.kind = 'model')) AS turns FROM agent_runs a JOIN runs r USING (run_id) WHERE r.workflow = ? GROUP BY a.agent_id ORDER BY a.agent_id", AGENT_WORKFLOW);
  const acts = store.db.all<{ doer: string; n: number }>("SELECT CASE WHEN r.workflow = ? THEN 'agents' ELSE 'rules' END AS doer, COUNT(*) AS n FROM action_ledger l JOIN runs r USING (run_id) WHERE l.kind = 'market' AND l.state = 'succeeded' GROUP BY doer ORDER BY doer", AGENT_WORKFLOW);
  return { runs_of_agents: Object.fromEntries(runs.map(({ agent, ...counts }) => [agent, counts])), confirmed_acts_by: Object.fromEntries(acts.map(({ doer, n }) => [doer, n])) };
}

/**
 * How the work on an event ended, as Sim Hours may be told. deferred: something of it is still to come, or nothing could be done about it. That is also the word
 * while the owner of the market decides: the published contract of the sibling front door says that it means "accepted, will act later (for example, waiting for
 * an approval)". Their time stands still while Sim Hours waits for our answer, so holding it back helps nobody.
 */
export interface EndOfWork { status: "handled" | "deferred"; summary: string }

/**
 * undefined: the work goes on. It never says "handled" while an earlier request of the same customer is open, an answer waits for another day, or an act has no
 * clear result. A decision of the owner wakes whoever waited for it, so its work is over when theirs is.
 */
export function endOfWork(store: Store, eventId: string): EndOfWork | undefined {
  const own = store.db.get<{ run: string; kind: string; payload: string; state: string; result: string | null }>("SELECT r.run_id AS run, e.kind, e.payload_json AS payload, r.state, a.result_json AS result FROM inbound_events e JOIN runs r ON r.event = e.id LEFT JOIN agent_runs a ON a.run_id = r.run_id WHERE e.source = ? AND e.event_id = ?", MARKET_SOURCE, eventId);
  if (!own) return undefined;
  const know = new Knowledge(store);
  if (own.kind === "mail.received") {
    const at = know.mails.findIndex((mail) => mail.eventId === eventId);
    const mail = know.mails[at];
    // The end of a mail is written with the end of its run, also when the work has failed for good and the owner has it.
    if (mail) {
      const undone = know.mails.slice(0, at + 1).filter((each) => each.lead === mail.lead && !know.get(`closed:${each.eventId}`));
      const waiting = undone.map((each) => waitsForOwner(know, each.eventId));
      if (waiting.some((name) => name === undefined)) return undefined;
      if (waiting.length > 0) return { status: "deferred", summary: `The work goes on when the owner has decided on ${waiting.join(" and ")}.` };
      // What our records say and the CRM has refused is not done in the market.
      const refused = know.get<Outcome>(`outcome:${mail.lead}`)?.confirmed === false || store.db.get("SELECT 1 FROM action_ledger WHERE kind = 'market' AND scope = ? AND payload_json ->> '$.tool' = 'crm_record_opt_out' AND state = 'failed'", mail.lead) !== undefined;
      const { result, missed } = know.get<Closed>(`closed:${eventId}`)!;
      const summary = missed ? `${result}. ${missed}` : result;
      const later = know.like<unknown>(`later:${eventId} `).some(({ value }) => value !== null);
      const unclear = store.db.get("SELECT 1 FROM action_ledger WHERE kind = 'market' AND payload_json ->> '$.about.mail' = ? AND payload_json ->> '$.tool' <> 'ask_person' AND state NOT IN ('succeeded', 'failed')", eventId) !== undefined;
      const open = unclear ? ". An act got no clear answer, and the owner has to look." : refused ? ". The CRM did not take it, and the owner has to look." : "";
      return { status: later || unclear || refused ? "deferred" : "handled", summary: `${summary}${open}` };
    }
  }
  if (own.state !== "succeeded") return undefined;
  if (Object.hasOwn(READERS, own.kind) && !READERS[own.kind as keyof typeof READERS].safeParse((JSON.parse(own.payload) as { payload: unknown }).payload).success) return { status: "deferred", summary: "Stored. Its form cannot be read, so nothing was done about it, and the owner has been told." };
  if (own.kind === "approval.decided" && store.db.get("SELECT 1 FROM runs WHERE workflow IN ('market', 'market_mail', 'market_next', 'market_close', ?) AND (state IN ('queued', 'running') OR (state = 'waiting' AND coalesce(waiting_for, '') <> ?))", AGENT_WORKFLOW, MARKET_APPROVAL)) return undefined;
  const { summary } = JSON.parse(own.result ?? "{}") as { summary?: unknown };
  return { status: "handled", summary: typeof summary === "string" && summary ? summary : "The work on it is done." };
}

/** The subject of a request for approval as it was sent to the market. null: there is no such act in the ledger. */
const sentSubject = (store: Store, act: string | undefined): string | null => {
  const row = act === undefined ? undefined : store.actions.get(act);
  return row ? String((JSON.parse(row.payload_json) as MarketPayload).arguments["subject"]) : null;
};

/** The order of this mail that only the owner of the market can let go on. undefined: something else is still to do. */
const waitsForOwner = (know: Knowledge, mail: string): string | undefined => know.like<ApprovalFact>("approval:").find(({ value }) => value.status === "pending" && value.mail === mail)?.value.subject;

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
