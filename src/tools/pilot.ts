// The tools of Step 15: the agreed pilot, its order, and what became of it. The agent chooses a product of the agreement and nothing
// else. What is ordered, where, and what the customer is told follow from the records.
import * as z from "zod";
import type { ExternalService } from "../actions/service.ts";
import { NotAuthorizedError } from "../errors.ts";
import type { ActTool, ToolScope } from "../executor/tools.ts";

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
const Input = z.strictObject({ product: slug });

/** What an order tool does, whichever services stand behind the channels. channel: the service for a delivery channel of the registry. */
export function pilotOrder(channel: (id: string) => ExternalService): Pick<ActTool<typeof Input>, "input" | "occasion" | "plan"> {
  const made = ({ session }: ToolScope, product: string) => {
    const result = session.pilotOrder(product);
    if ("problem" in result) throw new NotAuthorizedError(`nothing can be ordered: ${result.problem}`);
    return result;
  };
  return {
    input: Input,
    occasion: ({ product }, scope) => ({ ...made(scope, product).agreement.event, product }),
    plan: ({ product }, scope) => ({ service: channel(scope.registry.product(product).delivery_channel), payload: made(scope, product).order }),
  };
}
