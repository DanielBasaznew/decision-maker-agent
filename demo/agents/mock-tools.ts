// The real tools of Step 12 together with stand-ins for those of Steps 13 to 15, for the tests and the demonstration. They work on invented data only. What they
// send goes to a mock service on this machine.
import * as z from "zod";
import type { ExternalService } from "../../src/actions/service.ts";
import { NotAuthorizedError } from "../../src/errors.ts";
import { defineTool, type AgentTool, type ToolScope } from "../../src/executor/tools.ts";
import type { Agreement } from "../../src/memory/memory.ts";
import type { Entry } from "../../src/memory/schema.ts";
import { renderMessage } from "../../src/messages/wording.ts";
import { coreTools } from "../../src/tools/core.ts";
import { fingerprint } from "../../src/util.ts";

const nothing = z.strictObject({});
const text = z.string().min(1).max(1_000);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);

const lines = (entries: Entry[]) => entries.map(({ kind, person, value }) => ({ kind, person, value }));
const learned = (scope: ToolScope) => ({ source: { run: scope.runId } as const, confidence: "inferred" as const });

const HINT = "To state a claim, limitation or price, write its reference in double braces, such as {{EV-…}}: it is replaced by the approved words. One message for each task.";

/** The agreement that an order carries out. Without one there is nothing to order, whatever the model says. */
function agreed({ session }: ToolScope, product: string): Agreement {
  const agreement = session.agreement(product);
  if (!agreement) throw new NotAuthorizedError(`there is no single confirmed agreement of this customer for ${product} on record`);
  return agreement;
}

export function mockTools(service: ExternalService): AgentTool[] {
  const message = (id: string, description: string) => defineTool({
    id, description: `${description} ${HINT}`, does: "act", kind: "message",
    input: z.strictObject({ person: slug.nullable(), text }),
    plan: ({ person, text: draft }, { registry, session }) => {
      const { text, evidence } = renderMessage(draft, registry, session.heldPrices());
      return { service, payload: { person, text }, evidence };
    },
  });
  return [
    ...coreTools({ approvals: service }),
    // Reading
    defineTool({ id: "read_pilot_spec", description: "Returns the agreed pilot specification.", does: "read", input: nothing, read: (_, { session }) => lines(session.read("operational", ["pilot_specification"])) }),
    defineTool({ id: "poll_order_status", description: "Returns the state of the pilot orders of this prospect.", does: "read", input: nothing, read: (_, { session }) => session.actions("pilot_order") }),
    // Our own records
    defineTool({
      id: "delegate_task", description: "Notes a task for a specialist.", does: "record", input: z.strictObject({ key: slug, agent: slug, task: text }),
      record: ({ key, agent, task }, scope) => `Noted as ${scope.session.write({ kind: "risk", key: `task-${key}`, value: { text: `Task for ${agent}: ${task}`, status: "open" }, ...learned(scope) }).id}.`,
    }),
    defineTool({
      id: "record_forecast", description: "Notes a forecast for the owner's report.", does: "record", input: z.strictObject({ key: slug, text }),
      record: ({ key, text }, scope) => `Noted as ${scope.session.write({ kind: "risk", key: `forecast-${key}`, value: { text, status: "open" }, ...learned(scope) }).id}.`,
    }),
    defineTool({
      id: "draft_message", description: "Notes a draft. It is not sent.", does: "record", input: z.strictObject({ text }),
      record: ({ text }, scope) => `Noted as ${scope.session.write({ kind: "risk", key: `draft-${fingerprint(scope.event).slice(0, 12)}`, value: { text, status: "open" }, ...learned(scope), keepBoth: true }).id}.`,
    }),
    // Outside
    message("ask_discovery_question", "Asks the prospect one question."),
    message("send_message", "Sends a first message or a follow-up to the prospect."),
    message("send_reply", "Sends a reply to the prospect."),
    message("send_status_update", "Tells the prospect the state of their order."),
    defineTool({
      id: "ask_owner", description: "Asks the owner a question. One question for each task.", does: "act", kind: "approval_request", input: z.strictObject({ question: text }),
      plan: ({ question }) => ({ service, payload: { question } }),
    }),
    defineTool({
      id: "submit_pilot_order", description: "Orders the agreed pilot of one product from the delivery channel.", does: "act", kind: "pilot_order", input: z.strictObject({ product: slug }),
      occasion: ({ product }, scope) => ({ ...agreed(scope, product).event, product }),
      plan: ({ product }, scope) => {
        const agreement = agreed(scope, product);
        const { specification: { value: { scope: work, agreed_on } } } = agreement;
        const terms = scope.session.agreedTerms(agreement);
        if (!terms) throw new NotAuthorizedError(`the customer agreed to terms of ${product} that are neither current nor on record as offered to them; ask the owner`);
        return { service, payload: { product, version: terms.version, price: terms.price, work, agreed_on } };
      },
    }),
  ];
}
