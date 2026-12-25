import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import * as z from "zod";

export interface InventedWorld {
  url: string;
  /** How often a tool was called or a resource opened. */
  used: number;
  /** Refuses the token this many times. */
  refusals: number;
  /** Its tools say that the run is over, in the form that was seen on 2026-12-25. */
  ended: boolean;
  /** The methods that were asked for. */
  seen: string[];
  close: () => void;
}

/** An MCP server on this machine with two tools and one resource. Everything in it is invented: the real market may look different. */
export async function inventedWorld(token: string): Promise<InventedWorld> {
  const world: InventedWorld = { url: "", used: 0, refusals: 0, ended: false, seen: [], close: () => { server.closeAllConnections(); server.close(); } };
  const server = createServer(async (request, response) => {
    if (request.url === "/moved") { response.writeHead(307, { location: world.url }).end(); return; }
    if (request.url === "/silent") return;
    if (request.headers.authorization !== `Bearer ${token}` || (world.refusals > 0 && world.refusals-- > 0)) { response.writeHead(401).end(); return; }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = chunks.length > 0 ? (JSON.parse(Buffer.concat(chunks).toString()) as { method?: string }) : undefined;
    if (body?.method) world.seen.push(body.method);
    const mcp = new McpServer({ name: "invented-world", version: "0" }, { instructions: "Invented: read first." });
    mcp.registerResource("invented-brief", "invented://brief", {}, async () => { world.used++; return { contents: [] }; });
    mcp.registerTool("invented_send", { description: "Sends something", inputSchema: { invented_text: z.string() } }, async () => { world.used++; return { content: [] }; });
    mcp.registerTool("policy_list", { description: "Lists something" }, async () => { world.used++; return world.ended ? { isError: true, content: [{ type: "text" as const, text: '{"ok":false,"data":null,"error":{"code":"run_ended","message":"the run has ended"},"grade":null}' }] } : { content: [{ type: "text" as const, text: '{"invented":true}' }] }; });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined } as unknown as ConstructorParameters<typeof StreamableHTTPServerTransport>[0]);
    await mcp.connect(transport as Parameters<typeof mcp.connect>[0]);
    await transport.handleRequest(request, response, body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  world.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/world`;
  return world;
}
