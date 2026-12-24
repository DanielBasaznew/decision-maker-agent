import * as z from "zod";
import { defineTool, type AgentTool } from "../executor/tools.ts";
import { ProspectId } from "../memory/schema.ts";

/** Records an opt-out from the message the task is about. There is no tool to lift one: only the owner can (RULE-01). */
export const setOptOut: AgentTool = defineTool({
  id: "set_opt_out", description: "Records that the person of the message, or with null the whole team, wants no more messages.", does: "record",
  input: z.strictObject({ person: ProspectId.nullable() }),
  record: ({ person }, { session, event }) => { session.optOut(person, { event }); return "The opt-out is recorded."; },
});
