// Adapted from Week 2 verified-delivery-harness, src/http/server.ts and src/mcp/server.ts @ 4d20e97: the signature is checked over
// the exact bytes before anything is parsed, and the MCP server keeps no session. Changed here: the tools and their answers to
// repeated messages come from Reception, so there is no second path for a call.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Logger } from "../log.ts";
import type { Clock } from "../util.ts";
import { TOOLS, type ToolName } from "./contract.ts";
import type { Reception } from "./reception.ts";
import { checkSignature } from "./signature.ts";

export interface FrontDoorOptions { key: Buffer; reception: Reception; identity: { name: string; version: string }; wall: Clock; log: Logger }

const PATHS = ["/", "/mcp"];
const MAX_BODY_BYTES = 2_000_000;
/** Longer than any answer may take. */
const REQUEST_TIMEOUT_MS = 150_000;

/** The five tools for one signed request. Its webhook-id is the ID of the message. */
function toolServer({ reception, identity, log }: FrontDoorOptions, webhookId: string): McpServer {
  const server = new McpServer(identity, { capabilities: { tools: {} } });
  for (const [name, { description, input, output }] of Object.entries(TOOLS) as [ToolName, (typeof TOOLS)[ToolName]][]) {
    server.registerTool(name, { description, inputSchema: input, outputSchema: output }, async (args: Record<string, unknown>): Promise<CallToolResult> => {
      try {
        reception.receive("https", webhookId, { tool: name, args }, name);
        const reply = await reception.answer("https", webhookId, { tool: name, args });
        if ("output" in reply) return { content: [{ type: "text", text: JSON.stringify(reply.output) }], structuredContent: reply.output };
        return { isError: true, content: [{ type: "text", text: `${reply.error.code}: ${reply.error.message}` }] };
      } catch (error) {
        log.error("call failed", { tool: name, message: webhookId, error });
        return { isError: true, content: [{ type: "text", text: "internal_error: the call was not carried out; it may be repeated" }] };
      }
    });
  }
  return server;
}

/** The transport for a public https address. TLS is ended by whatever stands in front of it. */
export function createFrontDoor(options: FrontDoorOptions): Server {
  const { key, wall, log } = options;

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = new URL(request.url ?? "/", "http://front-door").pathname;
    if (!PATHS.includes(path)) return refuse(response, 404, "Not found");
    const body = await read(request);
    if (!body) return refuse(response, 413, "Request body too large");
    const checked = checkSignature({ header: (name) => request.headers[name]?.toString(), body, key, now: wall() });
    if ("problem" in checked) {
      log.warn("request refused", { reason: checked.problem });
      return refuse(response, 401, "Unauthorized");
    }
    if (request.method !== "POST") return refuse(response, 405, "Method not allowed");
    let message: unknown;
    try {
      message = JSON.parse(body.toString("utf8"));
    } catch {
      return refuse(response, 400, "Parse error");
    }
    // One webhook-id stands for one call.
    if (Array.isArray(message)) return refuse(response, 400, "Batches are not supported");
    const server = toolServer(options, checked.id);
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    response.on("close", () => { void transport.close(); void server.close(); });
    // The SDK's own types disagree about optional members under exactOptionalPropertyTypes.
    await server.connect(transport as Parameters<McpServer["connect"]>[0]);
    await transport.handleRequest(request, response, message);
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      log.error("request failed", { error });
      refuse(response, 500, "Internal error");
    });
  });
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  return server;
}

function refuse(response: ServerResponse, status: number, message: string): void {
  if (response.headersSent) return;
  response.writeHead(status, { "content-type": "application/json", ...(status === 405 ? { allow: "POST" } : {}), ...(status === 413 ? { connection: "close" } : {}) });
  response.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }));
}

/** undefined: larger than allowed. */
async function read(request: IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
