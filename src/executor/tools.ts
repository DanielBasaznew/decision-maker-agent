import * as z from "zod";
import type { ExternalService } from "../actions/service.ts";
import { PermanentError } from "../errors.ts";
import type { AgentSession } from "../memory/session.ts";
import type { Registry } from "../registry/load.ts";
import type { RegistryData } from "../registry/schema.ts";
import type { ActionSpec } from "../store/actions.ts";

/** What a tool gets to work with. The session decides what may be read and written, not the tool. */
export interface ToolScope {
  session: AgentSession;
  registry: Registry;
  runId: string;
  /** The message or decision the task is about, or else the event that started the run. A source for memory, which checks it. */
  event: { source: string; eventId: string };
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

/** Has an effect outside. It only describes the act; ActionRunner carries it out, once. */
export interface ActTool<I extends z.ZodObject = z.ZodObject> extends Common<I> {
  does: "act";
  /** key must name the business act, such as "follow-up-1". A tool call's ID would change when a turn is repeated. */
  plan(input: z.infer<I>, scope: ToolScope): { act: Omit<ActionSpec, "service" | "registryVersions">; service: ExternalService };
}

export type AgentTool = ReadTool | RecordTool | ActTool;

/** Gives a tool's functions the type of its input. */
export function defineTool<I extends z.ZodObject>(tool: ReadTool<I> | RecordTool<I> | ActTool<I>): AgentTool {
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
      if ((entry.kind === "internal") === (does === "act")) throw new PermanentError(`tool ${id} is ${entry.kind} in the catalog, so it cannot be a "${does}" tool`);
    }
  }
}
