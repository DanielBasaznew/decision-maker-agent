// The tools of Steps 12 and 13: everything an agent reads, what it saves about a prospect, how the lead gives work away, and how it tells the owner something. They work
// on our own records, and what goes out goes through the service they are given.
import * as z from "zod";
import type { ExternalService } from "../actions/service.ts";
import { defineTool, type AgentTool } from "../executor/tools.ts";
import type { Entry } from "../memory/schema.ts";
import { passagesOf, type Passage } from "../messages/wording.ts";
import type { Registry } from "../registry/load.ts";
import { DiscoveryError } from "../discovery/discovery.ts";
import { setOptOut } from "./opt-out.ts";

const nothing = z.strictObject({});
const text = z.string().min(1).max(1_000);
const expected = z.int().min(0).max(1_000);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);

const lines = (entries: Entry[]) => entries.map(({ kind, key, person, value, confidence }) => ({ kind, ...(kind === "finding" ? { fact: key, confidence } : {}), person, value }));
const offerOf = (registry: Registry, product: string, kinds: Passage["kind"][]) => passagesOf(registry, registry.product(product)).filter(({ kind }) => kinds.includes(kind)).map(({ ref, text }) => ({ reference: `{{${ref}}}`, says: text }));

/** approvals: the service through which the owner is told. The answer never comes back this way (src/owner/). */
export function coreTools({ approvals }: { approvals: ExternalService }): AgentTool[] {
  return [
    defineTool({ id: "read_pipeline", description: "Returns the counts of the pipeline and the plan: what each product still needs, how many research tasks may be given now, the shortlist in its order, and what the owner has to look at.", does: "read", input: nothing, read: (_, { session }) => ({ counts: session.pipelineSummary(), plan: session.plan() }) }),
    defineTool({ id: "read_prospect", description: "Returns what we know about the prospect of this task.", does: "read", input: nothing, read: (_, { session }) => lines(session.read("prospect", ["fact", "finding", "preference", "objection", "question"])) }),
    defineTool({ id: "read_thread", description: "Returns the conversation with the prospect of this task.", does: "read", input: nothing, read: (_, { session }) => session.thread().map(({ direction, person, text }) => ({ direction, person, text })) }),
    defineTool({ id: "read_product", description: "Returns fit criteria and limitations of the live products.", does: "read", authoritative: true, input: nothing, read: (_, { registry }) => registry.liveProducts().map(({ id, summary, customer_fit, limitations }) => ({ id, summary, customer_fit, limitations })) }),
    defineTool({ id: "read_offer", description: "Returns what may be said about one product, with its price.", does: "read", authoritative: true, input: z.strictObject({ product: slug }), read: ({ product }, { registry, session }) => [...offerOf(registry, product, ["about", "claim", "price"]), ...session.heldPrices().filter((passage) => passage.product === product).map(({ ref, text }) => ({ reference: `{{${ref}}}`, says: text, note: "This customer still holds an earlier offer with these terms." }))] }),
    defineTool({ id: "read_evidence", description: "Returns the claims and limitations of one product.", does: "read", authoritative: true, input: z.strictObject({ product: slug }), read: ({ product }, { registry }) => offerOf(registry, product, ["about", "claim", "limitation"]) }),
    defineTool({
      id: "save_memory", description: "Saves what the message of this task says about the team and what no other tool records: a fact, how they prefer to work with us, or an objection. objection_settled: an objection on record under this key is answered to their satisfaction. The same key replaces what was saved before.", does: "record",
      input: z.strictObject({ kind: z.enum(["fact", "preference", "objection", "objection_settled"]), key: slug, text, important: z.boolean() }),
      record: ({ kind: name, key, text, important }, { session, event }) => {
        const kind = name === "objection_settled" ? "objection" : name;
        const value = kind === "fact" ? { text, important } : kind === "preference" ? { text } : { text, status: name === "objection" ? "open" : "answered" };
        const old = session.read("prospect", [kind]).find((entry) => entry.key === key && entry.person === null);
        return `Saved as ${session.write({ kind, key, value, source: { event }, confidence: "inferred", ...(old ? { replaces: old.id } : {}) }).id}.`;
      },
    }),
    defineTool({
      id: "record_findings", description: "Records what the texts about this team state. fact: an ID from the discovery strategy. answer: yes, no or a whole number. quote: the words that state it, copied exactly. source: the ID of the text they stand in, or null for the message that this task is about. not_stated: the IDs of all other facts, which no text states. Every fact of the strategy belongs in one of the two lists. Call it once.", does: "record",
      input: z.strictObject({ findings: z.array(z.strictObject({ fact: z.string().max(64), answer: z.string().max(20), quote: z.string().max(400), source: z.string().max(64).nullable() })).max(30), not_stated: z.array(z.string().max(64)).max(30) }),
      record: ({ findings, not_stated }, { session, runId, event, also }) => {
        const { saved, known, refused, view } = session.recordFindings(findings, runId, event, also);
        const list = (name: string, items: string[]) => (items.length > 0 ? ` ${name}: ${items.join("; ")}.` : "");
        const skipped = session.factsToFind().filter(({ state }) => state !== "known").map(({ id }) => id).filter((id) => !not_stated.includes(id) && !findings.some(({ fact }) => fact === id));
        const missing = session.factsToFind().filter(({ state }) => state !== "known").map(({ id }) => id);
        return `${list("Saved", saved)}${list("Known before", known)}${list("NOT saved", refused)}${list("You said nothing about these; look for them again", skipped)} The team is now ${view.stage}${view.products.length > 0 ? ` for ${view.products.join(", then ")}` : ""}.${list("Still unknown", missing)}`.trim();
      },
    }),
    defineTool({
      id: "delegate_task", description: "Gives one team of the plan to the agent that works on it next: a team of the shortlist to research, a team listed under outreach to the agent that writes the first message. Only the ID of the team is needed.", does: "record", input: z.strictObject({ prospect: slug }),
      record: ({ prospect }, { session }) => session.delegate(prospect),
    }),
    defineTool({
      id: "record_forecast", description: "Records what you expect from now until the end of this week, before the first outreach of the week: how many teams get a first message, how many teams answer for the first time, how many qualified calls are booked, how many pilots are ordered. reason: what the numbers rest on, for example the results so far. Once a week, and it cannot be changed.", does: "record",
      input: z.strictObject({ first_messages: expected, answering_teams: expected, qualified_calls: expected, signed_pilots: expected, reason: z.string().trim().min(1).max(500) }),
      record: ({ reason, ...numbers }, { session, runId }) => session.recordForecast(numbers, reason, runId),
    }),
    defineTool({
      id: "ask_owner", description: "Asks the owner questions of the discovery strategy, by their IDs. Once in a task, with all that are open.", does: "act", kind: "approval_request", input: z.strictObject({ questions: z.array(slug).min(1).max(10) }),
      plan: ({ questions }, { session, runId }) => {
        const all = session.ownerQuestions(runId);
        return { service: approvals, payload: Object.fromEntries([...new Set(questions)].map((id) => {
          const entry = all.find((candidate) => candidate.id === id);
          if (!entry) throw new DiscoveryError(`there is no question ${id} in the discovery strategy`);
          if (entry.state !== "open") throw new DiscoveryError(`${id} is ${entry.state} already; ask only what is open`);
          return [id, entry.question];
        })) };
      },
    }),
    defineTool({
      id: "request_approval", description: "Tells the owner about the pilot of this prospect.", does: "act", kind: "approval_request", input: z.strictObject({ summary: text }),
      plan: ({ summary }) => ({ service: approvals, payload: { summary } }),
    }),
    setOptOut,
  ];
}
