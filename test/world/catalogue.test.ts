import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import * as z from "zod";
import { listWorldTools } from "../../src/world/catalogue.ts";

const TOKEN = "invented-world-token-0001";
let server: Server;
let url: string;
let called = 0;
const seen: string[] = [];
before(async () => {
  server = createServer(async (request, response) => {
    if (request.url === "/moved") { response.writeHead(307, { location: url }).end(); return; }
    if (request.url === "/silent") return;
    if (request.headers.authorization !== `Bearer ${TOKEN}`) { response.writeHead(401).end(); return; }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = chunks.length > 0 ? (JSON.parse(Buffer.concat(chunks).toString()) as { method?: string }) : undefined;
    if (body?.method) seen.push(body.method);
    const mcp = new McpServer({ name: "invented-world", version: "0" });
    mcp.registerTool("invented_send", { description: "Sends something", inputSchema: { invented_text: z.string() } }, async () => { called++; return { content: [] }; });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined } as unknown as ConstructorParameters<typeof StreamableHTTPServerTransport>[0]);
    await mcp.connect(transport as Parameters<typeof mcp.connect>[0]);
    await transport.handleRequest(request, response, body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/world`;
});
after(() => { server.closeAllConnections(); server.close(); });

describe("the tools of a world", () => {
  it("are listed with their schemas, and none is called", async () => {
    const tools = await listWorldTools(url, TOKEN);
    assert.deepEqual(tools.map(({ name, description }) => [name, description]), [["invented_send", "Sends something"]]);
    assert.deepEqual(Object.keys((tools[0]!.input_schema as { properties: object }).properties), ["invented_text"]);
    assert.equal(called, 0);
    assert.ok(!seen.includes("tools/call"));
  });

  it("are not known when the token is refused, the address leads elsewhere, or nobody answers", async () => {
    await assert.rejects(listWorldTools(url, "another-token"));
    await assert.rejects(listWorldTools(url.replace("/api/world", "/moved"), TOKEN));
    await assert.rejects(listWorldTools(url.replace("/api/world", "/silent"), TOKEN, 300));
  });
});
