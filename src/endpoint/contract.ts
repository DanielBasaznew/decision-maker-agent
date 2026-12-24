/**
 * Operator contract v1 (operator@1.0.0). Source: the guide in simhours/contracts/, summarised in planning/OPERATOR_CONTRACT.md.
 * Input is loose: fields we do not know are kept and never refused. Where the guide gives no type, the note says what we assume.
 */
import * as z from "zod";

const id = z.string().min(1).max(500);
const text = z.string().max(200_000);
/** The guide shows no format. An unreadable time is recorded and does not move our clock. */
const virtualNow = z.string().min(1).max(100);

export const TOOLS = {
  describe: {
    description: "The health check: which contract this operator serves, and its name, version, models and products.",
    deadlineMs: 5_000,
    input: z.looseObject({}),
    output: z.object({
      contract: z.literal("operator"), contract_version: z.literal("1"), name: z.string(), version: z.string(),
      // Assumed to be lists of identifiers, as the same field is in the Factory contract. capabilities and repo_url are optional and left out.
      models: z.array(z.string()).optional(), products: z.array(z.string()).optional(),
    }),
  },
  start_session: {
    description: "Opens the run. The same run_id again returns the first answer and does nothing new.",
    deadlineMs: 60_000,
    input: z.looseObject({
      run_id: id, client_name: text, brief: text, goal: z.looseObject({ text, measure: z.unknown() }),
      // The guide does not mark operator_token as optional, but the official check of 2026-12-24 sent one that was not text.
      // Such a session opens and its world is not used.
      world: z.looseObject({ mcp_url: z.string(), operator_token: z.unknown().optional(), expires_at: z.string() }),
      virtual_now: virtualNow, owner_brief_id: z.unknown(), products: z.unknown(), deadline_at: z.unknown(),
    }).partial({ owner_brief_id: true, products: true, deadline_at: true }),
    output: z.object({ accepted: z.boolean(), message: z.string().optional() }),
  },
  deliver: {
    description: "One event in virtual time. The same event_id again returns the first answer and does not act twice.",
    deadlineMs: 60_000,
    input: z.looseObject({ event_id: id, kind: z.string().min(1).max(200), virtual_now: virtualNow, payload: z.record(z.string(), z.unknown()) }),
    // ack and usage are optional and the guide does not say what they hold, so they are left out.
    output: z.object({ event_id: z.string(), status: z.enum(["handled", "deferred", "ignored", "accepted"]), summary: z.string().max(2_000).optional() }),
  },
  status: {
    description: "What this operator is doing now.",
    deadlineMs: 5_000,
    input: z.looseObject({}),
    // in_flight and memory_version are optional and the guide does not say what they hold, so they are left out.
    output: z.object({ state: z.enum(["working", "idle", "stopped", "restarting"]) }),
  },
  stop: {
    description: "The owner's kill switch. After it nothing more is written to the world. The same stop_id again returns the first answer.",
    deadlineMs: 15_000,
    input: z.looseObject({ stop_id: id, reason: text, virtual_now: virtualNow }),
    output: z.object({ stopped: z.boolean(), open_actions: z.int().min(0).optional() }),
  },
} as const;

export type ToolName = keyof typeof TOOLS;
export type InputOf<T extends ToolName> = z.infer<(typeof TOOLS)[T]["input"]>;
export type OutputOf<T extends ToolName> = z.infer<(typeof TOOLS)[T]["output"]>;
export const isTool = (name: string): name is ToolName => Object.hasOwn(TOOLS, name);

/** What a value is, never what it says. */
export const formOf = (value: unknown): string => value === undefined ? "missing" : value === null ? "null" : Array.isArray(value) ? "array" : typeof value;

/** Refused before anything was done. The code and the message go back to the caller, so they hold no secret and no content. */
export class CallRefusedError extends Error {
  readonly code: "unknown_tool" | "invalid_arguments" | "deadline_exceeded";
  constructor(code: CallRefusedError["code"], message: string) { super(message); this.code = code; }
}
