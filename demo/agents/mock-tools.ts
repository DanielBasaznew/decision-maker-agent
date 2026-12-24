// Stand-ins for the tools of Steps 11 to 15, for the tests and the demonstration. They work on invented data only. What they
// send goes to a mock service on this machine.
import * as z from "zod";
import type { ExternalService } from "../../src/actions/service.ts";
import { defineTool, type AgentTool, type ToolScope } from "../../src/executor/tools.ts";
import type { Entry } from "../../src/memory/schema.ts";

const nothing = z.strictObject({});
const text = z.string().min(1).max(1_000);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);

const lines = (entries: Entry[]) => entries.map(({ kind, person, value }) => ({ kind, person, value }));
const learned = (scope: ToolScope) => ({ source: { run: scope.runId } as const, confidence: "inferred" as const });

export function mockTools(service: ExternalService): AgentTool[] {
  const message = (id: string, description: string) => defineTool({
    id, description, does: "act",
    input: z.strictObject({ purpose: slug.describe("Names this one message, for example first-message or answer-to-price-question"), person: slug.nullable(), text }),
    plan: ({ purpose, person, text }, { session }) => ({ service, act: { kind: "message", scope: session.prospect!, key: purpose, payload: { person, text } } }),
  });
  return [
    // Reading
    defineTool({ id: "read_pipeline", description: "Returns the counts of the whole pipeline.", does: "read", authoritative: true, input: nothing, read: (_, { session }) => session.pipelineSummary() }),
    defineTool({ id: "read_prospect", description: "Returns what we know about the prospect of this task.", does: "read", input: nothing, read: (_, { session }) => lines(session.read("prospect", ["fact", "preference", "objection", "question"])) }),
    defineTool({ id: "read_thread", description: "Returns the conversation with the prospect of this task.", does: "read", input: nothing, read: (_, { session }) => session.thread().map(({ direction, person, text }) => ({ direction, person, text })) }),
    defineTool({ id: "read_product", description: "Returns fit criteria and limitations of the live products.", does: "read", authoritative: true, input: nothing, read: (_, { registry }) => registry.liveProducts().map(({ id, summary, customer_fit, limitations }) => ({ id, summary, customer_fit, limitations })) }),
    defineTool({ id: "read_offer", description: "Returns the price and the claims of one product.", does: "read", authoritative: true, input: z.strictObject({ product: slug }), read: ({ product }, { registry }) => {
      // Not the note about who approved the price: it names the owner.
      const { currency, pilot, after_pilot } = registry.product(product).pricing;
      return { pricing: { currency, pilot, after_pilot }, claims: registry.sellableClaims(product).map(({ id, claim, qualifier }) => ({ id, claim, qualifier })) };
    } }),
    defineTool({ id: "read_evidence", description: "Returns the claims of one product with their evidence.", does: "read", authoritative: true, input: z.strictObject({ product: slug }), read: ({ product }, { registry }) => registry.sellableClaims(product).map(({ id, claim, qualifier }) => ({ id, claim, qualifier })) }),
    defineTool({ id: "read_pilot_spec", description: "Returns the agreed pilot specification.", does: "read", input: nothing, read: (_, { session }) => lines(session.read("operational", ["pilot_specification"])) }),
    defineTool({ id: "poll_order_status", description: "Returns the state of the pilot orders of this prospect.", does: "read", input: nothing, read: (_, { session }) => session.actions("pilot_order") }),
    // Our own records
    defineTool({
      id: "save_memory", description: "Saves one fact about the prospect, taken from the message that started this task.", does: "record",
      input: z.strictObject({ key: slug, text, important: z.boolean() }),
      record: ({ key, text, important }, { session, event }) => `Saved as ${session.write({ kind: "fact", key, value: { text, important }, source: { event }, confidence: "inferred" }).id}.`,
    }),
    defineTool({
      id: "delegate_task", description: "Notes a task for a specialist.", does: "record", input: z.strictObject({ key: slug, agent: slug, task: text }),
      record: ({ key, agent, task }, scope) => `Noted as ${scope.session.write({ kind: "risk", key: `task-${key}`, value: { text: `Task for ${agent}: ${task}`, status: "open" }, ...learned(scope) }).id}.`,
    }),
    defineTool({
      id: "record_forecast", description: "Notes a forecast for the owner's report.", does: "record", input: z.strictObject({ key: slug, text }),
      record: ({ key, text }, scope) => `Noted as ${scope.session.write({ kind: "risk", key: `forecast-${key}`, value: { text, status: "open" }, ...learned(scope) }).id}.`,
    }),
    defineTool({
      id: "draft_message", description: "Notes a draft. It is not sent.", does: "record", input: z.strictObject({ purpose: slug, text }),
      record: ({ purpose, text }, scope) => `Noted as ${scope.session.write({ kind: "risk", key: `draft-${purpose}`, value: { text, status: "open" }, ...learned(scope) }).id}.`,
    }),
    defineTool({
      id: "set_opt_out", description: "Records that the person of the message, or with null the whole team, wants no more messages.", does: "record", input: z.strictObject({ person: slug.nullable() }),
      record: ({ person }, { session, event }) => { session.optOut(person, { event }); return "The opt-out is recorded."; },
    }),
    // Outside
    message("ask_discovery_question", "Asks the prospect one question."),
    message("send_message", "Sends a first message or a follow-up to the prospect."),
    message("send_reply", "Sends a reply to the prospect."),
    message("send_status_update", "Tells the prospect the state of their order."),
    defineTool({
      id: "ask_owner", description: "Asks the owner a question.", does: "act", input: z.strictObject({ subject: slug, question: text }),
      plan: ({ subject, question }) => ({ service, act: { kind: "approval_request", scope: "owner", key: subject, payload: { question } } }),
    }),
    defineTool({
      id: "request_approval", description: "Asks the owner to approve the pilot of this prospect.", does: "act", input: z.strictObject({ subject: slug, summary: text }),
      plan: ({ subject, summary }, { session }) => ({ service, act: { kind: "approval_request", scope: session.prospect!, key: subject, payload: { summary } } }),
    }),
    defineTool({
      id: "submit_pilot_order", description: "Orders the agreed pilot from the delivery channel.", does: "act", input: z.strictObject({ order: slug, product: slug }),
      plan: ({ order, product }, { session, registry }) => ({ service, act: { kind: "pilot_order", scope: session.prospect!, key: order, payload: { product, version: registry.product(product).version } } }),
    }),
  ];
}
