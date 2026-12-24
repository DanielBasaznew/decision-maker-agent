// The tools of Step 12: everything an agent reads, what it saves about a prospect, and how it tells the owner something. They work
// on our own records, and what goes out goes through the service they are given.
import * as z from "zod";
import type { ExternalService } from "../actions/service.ts";
import { defineTool, type AgentTool } from "../executor/tools.ts";
import type { Entry } from "../memory/schema.ts";
import { passagesOf, type Passage } from "../messages/wording.ts";
import type { Registry } from "../registry/load.ts";
import { setOptOut } from "./opt-out.ts";

const nothing = z.strictObject({});
const text = z.string().min(1).max(1_000);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);

const lines = (entries: Entry[]) => entries.map(({ kind, person, value }) => ({ kind, person, value }));
const offerOf = (registry: Registry, product: string, kinds: Passage["kind"][]) => passagesOf(registry, registry.product(product)).filter(({ kind }) => kinds.includes(kind)).map(({ ref, text }) => ({ reference: `{{${ref}}}`, says: text }));

/** approvals: the service through which the owner is told. The answer never comes back this way (src/owner/). */
export function coreTools({ approvals }: { approvals: ExternalService }): AgentTool[] {
  return [
    defineTool({ id: "read_pipeline", description: "Returns the counts of the whole pipeline.", does: "read", authoritative: true, input: nothing, read: (_, { session }) => session.pipelineSummary() }),
    defineTool({ id: "read_prospect", description: "Returns what we know about the prospect of this task.", does: "read", input: nothing, read: (_, { session }) => lines(session.read("prospect", ["fact", "preference", "objection", "question"])) }),
    defineTool({ id: "read_thread", description: "Returns the conversation with the prospect of this task.", does: "read", input: nothing, read: (_, { session }) => session.thread().map(({ direction, person, text }) => ({ direction, person, text })) }),
    defineTool({ id: "read_product", description: "Returns fit criteria and limitations of the live products.", does: "read", authoritative: true, input: nothing, read: (_, { registry }) => registry.liveProducts().map(({ id, summary, customer_fit, limitations }) => ({ id, summary, customer_fit, limitations })) }),
    defineTool({ id: "read_offer", description: "Returns what may be said about one product, with its price.", does: "read", authoritative: true, input: z.strictObject({ product: slug }), read: ({ product }, { registry, session }) => [...offerOf(registry, product, ["claim", "price"]), ...session.heldPrices().filter((passage) => passage.product === product).map(({ ref, text }) => ({ reference: `{{${ref}}}`, says: text, note: "This customer still holds an earlier offer with these terms." }))] }),
    defineTool({ id: "read_evidence", description: "Returns the claims and limitations of one product.", does: "read", authoritative: true, input: z.strictObject({ product: slug }), read: ({ product }, { registry }) => offerOf(registry, product, ["claim", "limitation"]) }),
    defineTool({
      id: "save_memory", description: "Saves one fact about the prospect, taken from the message that started this task.", does: "record",
      input: z.strictObject({ key: slug, text, important: z.boolean() }),
      record: ({ key, text, important }, { session, event }) => `Saved as ${session.write({ kind: "fact", key, value: { text, important }, source: { event }, confidence: "inferred" }).id}.`,
    }),
    defineTool({
      id: "request_approval", description: "Tells the owner about the pilot of this prospect.", does: "act", kind: "approval_request", input: z.strictObject({ summary: text }),
      plan: ({ summary }) => ({ service: approvals, payload: { summary } }),
    }),
    setOptOut,
  ];
}
