import * as z from "zod";
import { defineTool, type AgentTool } from "../executor/tools.ts";
import { ProspectId } from "../memory/schema.ts";

/** Records an opt-out from the message the task is about. There is no tool to lift one: only the owner can (RULE-01). */
export const setOptOut: AgentTool = defineTool({
  id: "set_opt_out", description: "Records that the person of the message, or with null the whole team, wants no more messages. Use null when they write for \"us\" or name nobody.", does: "record",
  input: z.strictObject({ person: ProspectId.nullable() }),
  record: ({ person }, { session, event, also }) => (session.optOut(person, { event }, also) === null ? "The opt-out is recorded for the whole team." : "The opt-out is recorded for this person."),
});
