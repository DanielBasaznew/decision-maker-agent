// The tools of Step 15: the agreed pilot, its order, and what became of it. The agent chooses a product of the agreement and nothing
// else. What is ordered, where, and what the customer is told follow from the records.
import * as z from "zod";
import type { ExternalService } from "../actions/service.ts";
import type { Channels } from "../delivery/channel.ts";
import { NotAuthorizedError } from "../errors.ts";
import { defineTool, type ActTool, type AgentTool, type ToolScope } from "../executor/tools.ts";

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
const Input = z.strictObject({ product: slug });

const nothing = z.strictObject({});

/** mail: how the customer is written to. channels: the ways to deliver that exist here. */
export function pilotTools({ mail }: { mail: ExternalService }, channels: Channels): AgentTool[] {
  return [
    defineTool({
      id: "read_pilot_spec", description: "Returns what the customer of this task agreed to: for each product the exact order that would be placed, or what it lacks.", does: "read", input: nothing,
      read: (_, { session, registry }) => session.read("operational", ["pilot_specification"]).map(({ value: { product } }) => {
        const made = session.pilotOrder(product.id);
        return "order" in made ? { product: product.id, order: made.order, delivered_through: registry.product(product.id).delivery_channel } : { product: product.id, cannot_be_ordered: made.problem };
      }),
    }),
    defineTool({
      id: "submit_pilot_order", description: "Orders the pilot that the customer agreed to. product: its ID. The order is made from our records. The runtime asks the owner first, and you go on when they have answered.", does: "act", kind: "pilot_order",
      ...pilotOrder((id) => {
        const channel = channels[id];
        if (!channel) throw new NotAuthorizedError(`there is no connection to ${id}`);
        return channel;
      }),
    }),
    defineTool({ id: "poll_order_status", description: "Returns how the orders of this customer stand: what was sent, and what the delivery channel last said.", does: "read", input: nothing, read: (_, { session }) => ({ orders: session.actions("pilot_order").map(({ action_id, state }) => ({ order: action_id, state })), deliveries: session.deliveries() }) }),
    defineTool({
      id: "send_status_update", description: "Tells the customer the change of their order that this task is about, in our approved words. It needs no input.", does: "act", kind: "message", input: nothing,
      plan: (_, { session, event }) => { const { text, person, evidence } = session.statusUpdate(event); return { service: mail, payload: { person, text }, evidence }; },
    }),
  ];
}

/** What an order tool does, whichever services stand behind the channels. channel: the service for a delivery channel of the registry. */
export function pilotOrder(channel: (id: string) => ExternalService): Pick<ActTool<typeof Input>, "input" | "occasion" | "plan"> {
  const made = ({ session }: ToolScope, product: string) => {
    const result = session.pilotOrder(product);
    if ("problem" in result) {
      // An order that is on its way is not undone by a change of our records. The runtime finds out what became of it.
      const unclear = session.actions("pilot_order").find(({ state }) => state === "in_progress" || state === "uncertain" || state === "needs_owner");
      throw new NotAuthorizedError(`${unclear ? `order ${unclear.action_id} was sent and its result is unknown; do not say that it did not happen. No` : "no"} new order is possible: ${result.problem}`);
    }
    return result;
  };
  return {
    input: Input,
    occasion: ({ product }, scope) => ({ ...made(scope, product).agreement.event, product }),
    plan: ({ product }, scope) => ({ service: channel(scope.registry.product(product).delivery_channel), payload: made(scope, product).order }),
  };
}
