import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { delay } from "../util.ts";
import { withWorld, type WorldAccess } from "./client.ts";

export interface WorldTool { name: string; description: string | null; input_schema: unknown; output_schema: unknown; annotations: unknown }

/** What the server of a world says about itself. unreadable: lists that it offers and did not give, with the reason. */
export interface WorldRecord { server: unknown; capabilities: unknown; instructions: string | null; tools: WorldTool[]; resources: unknown[]; resource_templates: unknown[]; prompts: unknown[]; unreadable: Record<string, string> }

const PAGES = 20;

async function pages<T>(what: string, page: (cursor: { cursor?: string }) => Promise<{ items: T[]; nextCursor?: string | undefined }>): Promise<T[]> {
  const found: T[] = [];
  let cursor: string | undefined;
  for (let n = 0; n < PAGES; n++) {
    const { items, nextCursor } = await page(cursor ? { cursor } : {});
    found.push(...items);
    if (!nextCursor) return found;
    cursor = nextCursor;
  }
  throw new Error(`the list of ${what} has more than ${PAGES} pages`);
}

/**
 * Asks the world of a session what it offers: its tools with their schemas, its instructions, resources and prompts. It calls no tool and opens no
 * resource. The market's tools are documented nowhere, so an adapter can only be written against this list (CLAUDE.md, Safety).
 */
export async function describeWorld(access: WorldAccess, timeoutMs = 15_000, stop?: AbortSignal): Promise<WorldRecord> {
  const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(stop ? [stop] : [])]);
  const how = { timeout: timeoutMs, signal };
  return withWorld(access, { timeoutMs, signal }, async (client: Client) => {
    const tools = await pages("tools", async (at) => { const { tools: items, nextCursor } = await client.listTools(at, how); return { items, nextCursor }; });
    const capabilities = client.getServerCapabilities() ?? {};
    const unreadable: Record<string, string> = {};
    // The tools are what counts. A server may announce another list and not have it.
    const also = async (what: string, offered: boolean, list: () => Promise<unknown[]>): Promise<unknown[]> => {
      if (!offered) return [];
      try { return await list(); } catch (error) { unreadable[what] = (error instanceof Error ? error.message : String(error)).slice(0, 300); return []; }
    };
    return {
      server: client.getServerVersion() ?? null, capabilities, instructions: client.getInstructions() ?? null,
      tools: tools.map(({ name, description, inputSchema, outputSchema, annotations }) => ({ name, description: description ?? null, input_schema: inputSchema, output_schema: outputSchema ?? null, annotations: annotations ?? null })),
      resources: await also("resources", capabilities.resources !== undefined, () => pages("resources", async (at) => { const { resources: items, nextCursor } = await client.listResources(at, how); return { items, nextCursor }; })),
      resource_templates: await also("resource_templates", capabilities.resources !== undefined, () => pages("resource templates", async (at) => { const { resourceTemplates: items, nextCursor } = await client.listResourceTemplates(at, how); return { items, nextCursor }; })),
      prompts: await also("prompts", capabilities.prompts !== undefined, () => pages("prompts", async (at) => { const { prompts: items, nextCursor } = await client.listPrompts(at, how); return { items, nextCursor }; })),
      unreadable,
    };
  });
}

/** Seconds before each try. The token may only work once Sim Hours has our answer to start_session, and a world may still be starting. */
export const TRIES_AFTER_S = [0, 2, 5, 10, 20, 30, 60, 60, 120, 120] as const;

/** The same, tried again until it works, the tries are used up or stop is aborted. failed hears about each try that did not work. */
export async function describeWorldPatiently(access: WorldAccess, { stop, failed, triesAfterS = TRIES_AFTER_S }: { stop: AbortSignal; failed: (error: unknown, last: boolean) => void; triesAfterS?: readonly number[] }): Promise<WorldRecord | undefined> {
  for (const [n, seconds] of triesAfterS.entries()) {
    if (seconds > 0) await delay(seconds * 1_000, stop);
    if (stop.aborted) return undefined;
    try {
      return await describeWorld(access, undefined, stop);
    } catch (error) {
      if (stop.aborted) return undefined;
      failed(error, n === triesAfterS.length - 1);
    }
  }
  return undefined;
}
