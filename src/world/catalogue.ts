import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface WorldTool { name: string; description: string | null; input_schema: unknown; output_schema: unknown; annotations: unknown }

const PAGES = 20;

/**
 * Asks the world of a session which tools it offers, and calls none of them. The market's tools are documented nowhere, so an adapter can only be written
 * against this list (CLAUDE.md, Safety). The caller has checked the address with worldProblem(). The token goes into the header and nowhere else.
 */
export async function listWorldTools(url: string, token: string, timeoutMs = 15_000): Promise<WorldTool[]> {
  const client = new Client({ name: "decision-maker-agent", version: "1" });
  const signal = AbortSignal.timeout(timeoutMs);
  const refuseRedirects = ((input: string | URL, init?: RequestInit) => fetch(input, { ...init, redirect: "error" })) as typeof fetch;
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } }, fetch: refuseRedirects }), { timeout: timeoutMs, signal });
    const found: WorldTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < PAGES; page++) {
      const { tools, nextCursor } = await client.listTools(cursor ? { cursor } : {}, { timeout: timeoutMs, signal });
      found.push(...tools.map(({ name, description, inputSchema, outputSchema, annotations }) => ({ name, description: description ?? null, input_schema: inputSchema, output_schema: outputSchema ?? null, annotations: annotations ?? null })));
      if (!nextCursor) return found;
      cursor = nextCursor;
    }
    throw new Error(`the list of tools has more than ${PAGES} pages`);
  } finally {
    await client.close().catch(() => undefined);
  }
}
