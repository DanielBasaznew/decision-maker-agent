import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import * as z from "zod";
import { NotAppliedError, type ServiceRequest } from "../../src/actions/service.ts";
import { WorldService, type WorldToolBinding } from "../../src/world/client.ts";

// An invented tool. Nothing here says what the tools of the real market look like.
const TOKEN = "invented-world-token-0002";
let server: Server;
let url: string;
let answer: "sent" | "refused" | "broken" | "strange" | "lost" = "sent";
const texts: string[] = [];
before(async () => {
  server = createServer(async (request, response) => {
    if (request.headers.authorization !== `Bearer ${TOKEN}`) { response.writeHead(401).end(); return; }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const mcp = new McpServer({ name: "invented-world", version: "0" });
    mcp.registerTool("invented_send", { inputSchema: { invented_text: z.string() } }, async ({ invented_text }) => {
      texts.push(invented_text);
      if (answer === "lost") request.socket.destroy();
      if (answer === "refused") return { isError: true, content: [{ type: "text" as const, text: "nobody_there" }] };
      if (answer === "broken") return { isError: true, content: [{ type: "text" as const, text: "internal" }] };
      return { content: [{ type: "text" as const, text: answer === "sent" ? "sent as m-1" : "hello" }] };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined } as unknown as ConstructorParameters<typeof StreamableHTTPServerTransport>[0]);
    await mcp.connect(transport as Parameters<typeof mcp.connect>[0]);
    await transport.handleRequest(request, response, chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : undefined);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/world`;
});
after(() => { server.closeAllConnections(); server.close(); });

const binding: WorldToolBinding = {
  tool: "invented_send", arguments: ({ payload }) => ({ invented_text: (payload as { text: string }).text }), provesNothingHappened: (error) => error === "nobody_there",
  receipt: ({ text }) => { const id = /^sent as (\S+)$/.exec(text)?.[1]; if (!id) throw new Error("the answer names no message"); return { externalId: id, result: {} }; },
};
const request: ServiceRequest = { idempotencyKey: "k", kind: "message", payload: { text: "Hello" }, signal: AbortSignal.timeout(10_000) };
const service = (token = TOKEN, at = url) => new WorldService("invented-mail", () => ({ url: at, token }), binding, 2_000);
const outcome = (act: Promise<unknown>) => act.then(() => "applied", (error: unknown) => (error instanceof NotAppliedError ? `not applied, ${error.retryable ? "may be repeated" : "final"}` : "unknown"));

describe("a tool of the world as a service", () => {
  it("is called once, and its answer becomes the receipt", async () => {
    answer = "sent";
    assert.deepEqual(await service().send(request), { externalId: "m-1", result: {} });
    assert.deepEqual(texts, ["Hello"]);
  });

  it("claims no guarantee that its binding does not state", () => {
    assert.deepEqual([service().idempotency, service().lookup], [undefined, undefined]);
  });

  it("says that nothing happened only when that is certain", async () => {
    const before = texts.length;
    assert.equal(await outcome(new WorldService("m", () => null, binding).send(request)), "not applied, may be repeated");
    assert.equal(await outcome(service("wrong").send(request)), "not applied, may be repeated");
    assert.equal(await outcome(service(TOKEN, "http://127.0.0.1:1/api/world").send(request)), "not applied, may be repeated");
    assert.equal(texts.length, before);
    answer = "refused";
    assert.equal(await outcome(service().send(request)), "not applied, final");
    for (answer of ["broken", "strange", "lost"] as const) assert.equal(await outcome(service().send(request)), "unknown", answer);
  });
});
