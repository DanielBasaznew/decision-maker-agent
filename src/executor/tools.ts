import * as z from "zod";
import type { ExternalService } from "../actions/service.ts";
import { PermanentError } from "../errors.ts";
import type { RunContext } from "../jobs/worker.ts";
import type { AgentSession } from "../memory/session.ts";
import type { Registry } from "../registry/load.ts";
import type { RegistryData } from "../registry/schema.ts";
import type { Occasion } from "../actions/identity.ts";
import type { ActionKind } from "../store/actions.ts";

/** What a tool gets to work with. The session decides what may be read and written, not the tool. */
export interface ToolScope {
  session: AgentSession;
  registry: Registry;
  runId: string;
  /** The message or decision the task is about, or else the event that started the run. A source for memory, which checks it. */
  event: { source: string; eventId: string };
  /** Earlier messages of the same person that this task answers as well, because nobody had begun with them. */
  also: readonly { source: string; eventId: string }[];
}

interface Common<I extends z.ZodObject> {
  /** The name in registries/catalog.json. */
  id: string;
  description: string;
  input: I;
}

/**
 * Looks something up and changes nothing. Its result is never stored: the graph state keeps only the question, and the
 * answer is read again for every model call. So a run that continues after a day sees today's price and no forgotten text.
 */
export interface ReadTool<I extends z.ZodObject = z.ZodObject> extends Common<I> {
  does: "read";
  /** True only when everything it returns comes from our registries. Otherwise the result stands in a DATA block. */
  authoritative?: true;
  read(input: z.infer<I>, scope: ToolScope): unknown;
}

/** Changes only our own records, in one transaction under the lease of the job. A repeat must be harmless. */
export interface RecordTool<I extends z.ZodObject = z.ZodObject> extends Common<I> {
  does: "record";
  /** Returns a short note for the agent. */
  record(input: z.infer<I>, scope: ToolScope): string;
}

/**
 * Has an effect outside. It only describes the act; ActionRunner carries it out, once. It does not name the act: the runtime
 * builds the identity from the tool and the occasion, and the prospect is the one of the task.
 */
export interface ActTool<I extends z.ZodObject = z.ZodObject> extends Common<I> {
  does: "act";
  kind: ActionKind;
  /** The stored event the act answers or follows from. Without it, the event of the task. Never something the model wrote. */
  occasion?(input: z.infer<I>, scope: ToolScope): Occasion;
  /** payload is all the service gets. evidence stays in our records. Throws WordingError when the agent must word it differently. */
  plan(input: z.infer<I>, scope: ToolScope): { payload: unknown; evidence?: string[]; service: ExternalService };
}

/**
 * Works in the market of a session (src/market/tools.ts). One use may need several acts, such as a booking and the stage in the CRM. Each of them goes through
 * ActionRunner, which asks the policy again before it is sent, and code names each act after the mail it follows from. So a use that is repeated finds what it
 * has done in the ledger. Returns a note for the agent, and throws ToolRefusal when nothing was done.
 */
export interface SessionTool<I extends z.ZodObject = z.ZodObject> extends Common<I> {
  does: "session";
  work(input: z.infer<I>, context: RunContext, session: AgentSession): Promise<string>;
}

export type AgentTool = ReadTool | RecordTool | ActTool | SessionTool;

/** Gives a tool's functions the type of its input. */
export function defineTool<I extends z.ZodObject>(tool: ReadTool<I> | RecordTool<I> | ActTool<I> | SessionTool<I>): AgentTool {
  return tool as unknown as AgentTool;
}

export type CatalogTool = RegistryData["catalog"]["tools"][number];

/** The tools that exist in this program. The registry says which agent may use which. */
export class Toolbox {
  #tools = new Map<string, AgentTool>();

  constructor(tools: readonly AgentTool[]) {
    for (const tool of tools) {
      if (this.#tools.has(tool.id)) throw new Error(`tool ${tool.id} is defined twice`);
      this.#tools.set(tool.id, tool);
    }
  }

  get(id: string): AgentTool | undefined {
    return this.#tools.get(id);
  }

  /** Refuses a tool that the catalog does not know, or that would reach outside without the action ledger. */
  check(registry: Registry): void {
    for (const { id, does } of this.#tools.values()) {
      const entry = registry.catalog.tools.find((candidate) => candidate.id === id);
      if (!entry) throw new PermanentError(`tool ${id} is not in the catalog`);
      if ((entry.session_market === true) !== (does === "session")) throw new PermanentError(`tool ${id} is ${entry.session_market ? "" : "not "}for a market session in the catalog, so it cannot be a "${does}" tool`);
      if (does !== "session" && (entry.kind === "internal") === (does === "act")) throw new PermanentError(`tool ${id} is ${entry.kind} in the catalog, so it cannot be a "${does}" tool`);
    }
  }
}
