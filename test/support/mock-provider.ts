// Pattern from Week 2 verified-delivery-harness, test/fake-gateway.ts @ 4d20e97.
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Logger } from "../../src/log.ts";
import { ModelGateway, type GatewayOptions } from "../../src/model/gateway.ts";
import { OpenAiTransport } from "../../src/model/http.ts";
import type { ModelRequest, ToolSpec } from "../../src/model/types.ts";
import { readRegistry, Registry } from "../../src/registry/load.ts";
import type { RegistryData } from "../../src/registry/schema.ts";
import { State } from "./state.ts";

export interface Reply {
  text?: string | null;
  toolCalls?: { id?: string; name: string; arguments: string; extra_content?: unknown }[];
  finish?: string;
  usage?: Record<string, unknown> | null;
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  /** never: accepts the request and does not answer. hang_up: closes the connection. */
  fault?: "never" | "hang_up";
}

export const KEY = "model-key-that-must-never-appear";
export const PRIMARY = "gemini-3.5-flash-lite";
export const FALLBACK = "gemini-3.1-flash-lite";

/** An invented provider on this machine. It is scripted, so it says nothing about how a real model behaves. */
export class MockProvider {
  requests: { headers: Record<string, unknown>; body: any }[] = [];
  /** Decides each answer from the request and its number, starting at 0. */
  script: (body: any, index: number) => Reply = () => ({ text: "ok" });
  #server: Server | undefined;

  async start(): Promise<void> {
    this.#server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      this.requests.push({ headers: request.headers, body });
      const reply = this.script(body, this.requests.length - 1);
      if (reply.fault === "never") return;
      if (reply.fault === "hang_up") return void request.socket.destroy();
      response.writeHead(reply.status ?? 200, { "content-type": "application/json", ...reply.headers });
      const message = {
        role: "assistant", content: reply.text === undefined ? null : reply.text,
        ...(reply.toolCalls ? { tool_calls: reply.toolCalls.map(({ id, name, arguments: input, extra_content }, i) => ({ id: id ?? `c${i}`, type: "function", function: { name, arguments: input }, ...(extra_content ? { extra_content } : {}) })) } : {}),
      };
      const usage = reply.usage === undefined ? { prompt_tokens: 100, completion_tokens: 20, total_tokens: 130 } : reply.usage;
      response.end(reply.body ?? JSON.stringify({ model: `served/${body.model}`, choices: [{ index: 0, message, finish_reason: reply.finish ?? (reply.toolCalls ? "tool_calls" : "stop") }], ...(usage ? { usage } : {}) }));
    });
    this.#server.listen(0, "127.0.0.1");
    await once(this.#server, "listening");
  }

  get url(): string {
    return `http://127.0.0.1:${(this.#server!.address() as AddressInfo).port}/v1`;
  }

  stop(): void {
    this.#server?.closeAllConnections();
    this.#server?.close();
  }
}

/** The approved registry with changes that exist only in this test. */
export function registryWith(change: (data: RegistryData) => void = () => {}): Registry {
  const data = readRegistry("registries");
  change(data);
  return new Registry(data);
}

/** The same with the first model alone, for tests of what one model does when nothing stands behind it. */
export const oneModel = (change: (data: RegistryData) => void = () => {}): Registry =>
  registryWith((data) => { data.models.models = [{ ...data.models.models[0]!, fallbacks: [] }]; change(data); });

/** A gateway over the mock provider and a real database, with one model unless a registry is given. Pauses move the test clock instead of taking time. */
export class ModelBench {
  readonly state = new State();
  readonly store = this.state.open();
  readonly provider = new MockProvider();
  readonly lines: string[] = [];
  readonly slept: number[] = [];

  gateway(options: GatewayOptions & { registry?: Registry } = {}): ModelGateway {
    const { registry, ...rest } = options;
    const log = new Logger((line) => this.lines.push(line));
    log.registerSecret(KEY);
    return new ModelGateway({ registry: registry ?? oneModel(), store: this.store, transport: new OpenAiTransport(this.provider.url, KEY), log },
      { sleep: async (ms) => { this.slept.push(ms); this.state.now += ms; }, ...rest });
  }

  rows(): any[] {
    return this.store.db.all("SELECT * FROM model_calls ORDER BY id");
  }

  close(): void {
    this.provider.stop();
    this.state.remove();
  }
}

export const ask = (change: Partial<ModelRequest> = {}): ModelRequest => ({
  agentId: "research", runId: null, simulatedDay: "2026-12-23", purpose: "test", system: "You qualify teams.", messages: [{ role: "user", content: "Qualify larch-labs" }], ...change,
});

export const TOOL: ToolSpec = {
  name: "save_fact", description: "Save a fact",
  inputSchema: { type: "object", properties: { team: { type: "string" }, size: { type: "integer" } }, required: ["team", "size"], additionalProperties: false },
};
