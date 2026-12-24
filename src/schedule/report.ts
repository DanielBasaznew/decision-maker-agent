import { Discovery } from "../discovery/discovery.ts";
import { Memory } from "../memory/memory.ts";
import type { Registry } from "../registry/load.ts";
import { contactWith, type ContactState } from "../sales/contact.ts";
import { Sales } from "../sales/sales.ts";
import type { ApprovalRow, Proposal } from "../store/approvals.ts";
import type { Stage } from "../store/pipeline.ts";
import type { Store } from "../store/store.ts";
import { corrections } from "./corrections.ts";
import { achieved, type Numbers } from "./progress.ts";

interface Decided { decided: number; rejected: number }
interface Cost { requests: number; tokens: number; /** Requests whose use the provider did not report. tokens leaves them out. */ without_usage: number; usd: number }

/** What the owner gets at the end of each week. Code counts it from the records, so no model can make a number look better. */
export interface OwnerReport {
  week: number;
  of_weeks: number;
  from: string;
  until: string;
  /** The state of teams, offers, orders, risks and requests is that of this moment. It is later than until when the operator was stopped. */
  written_at: string;
  goal: { measure: string; reached: number; target: number; at_risk: string | null }[];
  this_week: Numbers & { messages_sent: number; messages_received: number; opted_out: number };
  forecasts: { week: number; measure: string; expected: number; came: number; off_by: number }[];
  teams: Partial<Record<Stage, number>>;
  conversations: Partial<Record<ContactState, number>>;
  accepted_offers: { prospect: string; product: string; missing: string[]; owner_review: string | null }[];
  expired_offers: { prospect: string; product: string; ended: string }[];
  orders: { order: string; prospect: string; product: string; state: string }[];
  risks: { about: string | null; what: string }[];
  your_decisions: { waiting: { request: string; about: string; until: string }[]; approved: number; rejected: number; not_answered_in_time: number };
  corrections: { agent: string; topic: string; version: number; since: string; before: Decided; after: Decided }[];
  runs: { ended: number; failed: { run: string; agent: string | null; prospect: string | null }[]; waiting: Record<string, number> };
  model: { total: Cost; by_agent: Record<string, Cost>; by_day: Record<string, Cost> };
  planning: { heartbeats: number; without_a_model: number };
}

/** Offers with a price whose time is over and that nobody accepted. A newer offer of the same product replaces an older one. */
export function expiredOffers(memory: Memory): { prospect: string; product: string; ended: string; action: string }[] {
  const { store } = memory;
  const now = store.clock().toISOString();
  return store.db.all<{ prospect: string }>("SELECT DISTINCT prospect_id AS prospect FROM offers WHERE valid_until <= ?", now).flatMap(({ prospect }) => {
    if (contactWith(memory, prospect).state === "agreed") return [];
    const all = store.offers.communicated(prospect);
    return all.filter((offer, i) => all.findIndex(({ product }) => product === offer.product) === i && offer.valid_until !== null && offer.valid_until <= now)
      .map(({ product, valid_until, action }) => ({ prospect, product, ended: valid_until!, action }));
  });
}

/** The goals that a threshold of the owner calls at risk at the end of this week. */
export function atRisk(registry: Registry, week: number, reached: Numbers): { measure: string; why: string }[] {
  return registry.owner.goal.measures.flatMap(({ id, target, at_risk }) => {
    const number = reached[id as keyof Numbers] ?? 0;
    const missed = at_risk.find(({ end_of_week, below }) => end_of_week === week && number < below);
    return missed ? [{ measure: id, why: `${number} of ${target} ${id.replaceAll("_", " ")} at the end of week ${week}, and fewer than ${missed.below} means that the goal is at risk` }] : [];
  });
}

export function buildReport(store: Store, registry: Registry, week: number, from: Date, until: Date): OwnerReport {
  const memory = new Memory(store, registry);
  const { db, approvals, deliveries, queue, schedule } = store;
  const [after, to] = [from.toISOString(), until.toISOString()];
  const within = (at: string | null) => at !== null && at >= after && at < to;
  const reached = achieved(memory, { until: to });
  const risks = atRisk(registry, week, reached);
  const plan = new Sales(memory).plan();
  const agentOf = ({ proposal_json }: ApprovalRow) => (JSON.parse(proposal_json ?? "null") as Proposal | null)?.agent;
  const decided = approvals.inState("approved", "used", "rejected", "expired", "superseded").filter(({ decided_at }) => decided_at !== null);
  const count = (rows: readonly ApprovalRow[]): Decided => ({ decided: rows.length, rejected: rows.filter(({ state }) => state === "rejected").length });
  // Business time stands still between two events, so only the order of the owner's commands says which one came first.
  const commandNo = (id: string | null) => db.get<{ id: number }>("SELECT id FROM owner_commands WHERE command_id = ? AND result = 'done'", id)?.id ?? 0;
  const conversations: OwnerReport["conversations"] = {};
  for (const { prospect_id } of store.pipeline.all()) { const { state } = contactWith(memory, prospect_id); conversations[state] = (conversations[state] ?? 0) + 1; }
  const beats = schedule.heartbeats().filter(({ at }) => within(at));

  return {
    week, of_weeks: registry.owner.goal.cycle_weeks, from: after, until: to, written_at: store.clock().toISOString(),
    goal: registry.owner.goal.measures.map(({ id, target }) => ({ measure: id, reached: reached[id as keyof Numbers] ?? 0, target, at_risk: risks.find(({ measure }) => measure === id)?.why ?? null })),
    this_week: {
      ...achieved(memory, { from: after, until: to }),
      messages_sent: memory.actions("message").filter(({ state, last_dispatched_at }) => state === "succeeded" && within(last_dispatched_at)).length,
      messages_received: memory.entries({ kinds: ["message"] }).filter(({ sourceAt }) => within(sourceAt)).length,
      opted_out: db.get<{ n: number }>("SELECT COUNT(DISTINCT prospect_id) AS n FROM prospect_controls WHERE opted_out = 1 AND recorded_at >= ? AND recorded_at < ?", after, to)!.n,
    },
    forecasts: schedule.forecasts().flatMap(({ week: made, measure, expected, actual }) => (actual === null ? [] : [{ week: made, measure, expected, came: actual, off_by: actual - expected }])),
    teams: new Discovery(memory).stages(),
    conversations,
    accepted_offers: new Sales(memory).accepted().map(({ prospect, product, missing, owner_review }) => ({ prospect, product, missing, owner_review })),
    expired_offers: expiredOffers(memory).map(({ prospect, product, ended }) => ({ prospect, product, ended })),
    orders: deliveries.all().map(({ action_id, prospect_id, product, state }) => ({ order: action_id, prospect: prospect_id, product, state })),
    risks: [...risks.map(({ why }) => ({ about: null, what: why })), ...plan.owner_has_to_look.map(({ prospect, why }) => ({ about: prospect, what: why }))],
    your_decisions: {
      waiting: approvals.inState("pending").filter((row) => row.proposal_json !== null && !approvals.isExpired(row)).map((row) => ({ request: row.approval_id, about: aboutOf(row), until: row.expires_at })),
      approved: decided.filter((row) => row.state !== "rejected" && within(row.decided_at)).length, rejected: decided.filter((row) => row.state === "rejected" && within(row.decided_at)).length,
      not_answered_in_time: approvals.inState("expired").filter((row) => row.decided_at === null && within(row.expires_at)).length,
    },
    corrections: corrections(memory).map(({ agent, topic, version, since, command }) => {
      const own = decided.filter((row) => agent === "all" || agentOf(row) === agent);
      return { agent, topic, version, since, before: count(own.filter((row) => commandNo(row.command_id) < commandNo(command))), after: count(own.filter((row) => commandNo(row.command_id) > commandNo(command))) };
    }),
    runs: {
      ended: db.get<{ n: number }>("SELECT COUNT(*) AS n FROM agent_runs WHERE finished_at >= ? AND finished_at < ?", after, to)!.n,
      failed: db.all("SELECT r.run_id AS run, a.agent_id AS agent, r.prospect_id AS prospect FROM runs r LEFT JOIN agent_runs a USING (run_id) WHERE r.state = 'failed' ORDER BY r.rowid"),
      waiting: queue.runsIn("waiting").reduce<Record<string, number>>((all, { waiting_for }) => { const [what] = waiting_for!.split(":") as [string]; return { ...all, [what]: (all[what] ?? 0) + 1 }; }, {}),
    },
    model: costs(store, after.slice(0, 10), to.slice(0, 10)),
    planning: { heartbeats: beats.length, without_a_model: beats.filter(({ run_id }) => run_id === null).length },
  };
}

/** What a request to the owner is about, in our words. */
export function aboutOf({ proposal_json }: ApprovalRow): string {
  const { kind, scope } = JSON.parse(proposal_json!) as Proposal;
  return `${kind.replaceAll("_", " ")}${scope === "owner" ? "" : ` to ${scope}`}`;
}

/** Requests to models from one simulated day up to, but without, another. */
function costs({ db }: Store, from: string, until: string): OwnerReport["model"] {
  const by = (column: "agent_id" | "simulated_day" | "'all'") => Object.fromEntries(db.all<Cost & { name: string }>(
    `SELECT ${column} AS name, COUNT(*) AS requests, COALESCE(SUM(total_tokens), 0) AS tokens, COALESCE(SUM(state <> 'failed' AND total_tokens IS NULL), 0) AS without_usage, COALESCE(SUM(cost_usd), 0) AS usd
     FROM model_calls WHERE archived = 0 AND simulated_day >= ? AND simulated_day < ? GROUP BY 1 ORDER BY 1`, from, until).map(({ name, ...cost }) => [name, cost]));
  return { total: by("'all'")["all"] ?? { requests: 0, tokens: 0, without_usage: 0, usd: 0 }, by_agent: by("agent_id"), by_day: by("simulated_day") };
}

const words = (name: string) => name.replaceAll("_", " ");
const counts = (values: Readonly<Record<string, number | undefined>>) => Object.entries(values).filter(([, n]) => n).map(([name, n]) => `${n} ${words(name)}`).join(", ") || "none";
const cost = ({ requests, tokens, without_usage, usd }: Cost) => `${requests} requests, ${tokens} tokens${without_usage > 0 ? ` and ${without_usage} requests without a reported use` : ""}, $${usd.toFixed(4)}`;

/** The same report to read. */
export function reportText(report: OwnerReport): string {
  const { goal, this_week, forecasts, your_decisions, model, runs, planning } = report;
  const list = (title: string, items: string[]) => ["", `## ${title}`, ...(items.length > 0 ? items.map((item) => `- ${item}`) : ["- nothing"])];
  return [
    `# Week ${report.week} of ${report.of_weeks}, ${report.from.slice(0, 10)} to ${report.until.slice(0, 10)}`,
    ...(report.written_at > report.until ? ["", `Written on ${report.written_at.slice(0, 10)}. The state of teams, offers, orders and requests is that of this day.`] : []),
    ...list("Goal", goal.map(({ measure, reached, target, at_risk }) => `${words(measure)}: ${reached} of ${target}${at_risk ? `. AT RISK: ${at_risk}` : ""}`)),
    ...list("This week", Object.entries(this_week).map(([name, n]) => `${words(name)}: ${n}`)),
    ...list("Forecasts and what came", forecasts.map(({ week, measure, expected, came, off_by }) => `week ${week}, ${words(measure)}: expected ${expected}, came ${came} (${off_by > 0 ? "+" : ""}${off_by})`)),
    ...list("Customers", [`teams: ${counts(report.teams)}`, `conversations: ${counts(report.conversations)}`,
      ...report.accepted_offers.map(({ prospect, product, missing, owner_review }) => `${prospect} accepted ${product}${missing.length > 0 ? `; still missing: ${missing.join(" ")}` : ""}${owner_review ? `; ${owner_review}` : ""}`),
      ...report.expired_offers.map(({ prospect, product, ended }) => `the offer of ${product} to ${prospect} ended on ${ended.slice(0, 10)}`)]),
    ...list("Orders", report.orders.map(({ order, prospect, product, state }) => `${order}, ${product} for ${prospect}: ${words(state)}`)),
    ...list("Risks and what you have to look at", report.risks.map(({ about, what }) => (about ? `${about}: ${what}` : what))),
    ...list("Your decisions", [`approved ${your_decisions.approved}, rejected ${your_decisions.rejected}, not answered in time ${your_decisions.not_answered_in_time}`, ...your_decisions.waiting.map(({ request, about, until }) => `waiting: ${request}, ${about}, until ${until}`)]),
    ...list("Your corrections, with your decisions before and after", report.corrections.map(({ agent, topic, version, since, before, after }) => `${agent}, ${topic} (version ${version}, since ${since.slice(0, 10)}): rejected ${before.rejected} of ${before.decided} before, ${after.rejected} of ${after.decided} after`)),
    ...list("Work", [`${runs.ended} tasks ended, ${runs.failed.length} failed, waiting for: ${counts(runs.waiting)}`, ...runs.failed.map(({ run, agent, prospect }) => `failed: ${run}${agent ? `, ${agent}` : ""}${prospect ? ` for ${prospect}` : ""}`), `${planning.heartbeats} heartbeats, ${planning.without_a_model} of them without a model`]),
    ...list("Model use", [`all: ${cost(model.total)}`, ...Object.entries(model.by_agent).map(([agent, use]) => `${agent}: ${cost(use)}`), ...Object.entries(model.by_day).map(([day, use]) => `${day}: ${cost(use)}`)]),
    "",
  ].join("\n");
}
