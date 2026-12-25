import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { NotAppliedError, type ExternalService, type ServiceRequest } from "../actions/service.ts";
import type { Receipt } from "../store/actions.ts";
import { errorMessage } from "../util.ts";

/** Where the world of a session is. The caller has checked the address with worldProblem(). The token goes into the header and nowhere else. */
export interface WorldAccess { url: string; token: string }

/** A connection for one piece of work. connected: what is thrown before it is reached has sent no tool call. */
export async function withWorld<T>({ url, token }: WorldAccess, { timeoutMs, signal }: { timeoutMs: number; signal: AbortSignal }, work: (client: Client) => Promise<T>, connected: () => void = () => {}): Promise<T> {
  const client = new Client({ name: "decision-maker-agent", version: "1" });
  const refuseRedirects = ((input: string | URL, init?: RequestInit) => fetch(input, { ...init, redirect: "error" })) as typeof fetch;
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } }, fetch: refuseRedirects }), { timeout: timeoutMs, signal });
    connected();
    return await work(client);
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** What has to be known about one tool of the world before it may carry out an act. It is written down from the real list of tools and real answers, never guessed. */
export interface WorldToolBinding {
  tool: string;
  arguments: (request: ServiceRequest) => Record<string, unknown>;
  /** Reads the answer. It throws when the answer does not say that the act happened, and then the result counts as unknown. */
  receipt: (answer: { structured: unknown; text: string }) => Receipt;
  /** True for an error of the tool that proves that nothing happened. Without it every error is unclear, and the owner decides. */
  provesNothingHappened?: (error: string) => boolean;
  /** Only what the tool's own description promises. */
  idempotency?: ExternalService["idempotency"];
  lookup?: ExternalService["lookup"];
}

/**
 * One tool of the world as an outside service, for the place that the local services have now. No part of the program uses it yet: the tools of the
 * market are not known, so there is no binding. It repeats nothing and claims no guarantee that the binding does not state.
 */
export class WorldService implements ExternalService {
  readonly name: string;
  readonly idempotency?: NonNullable<ExternalService["idempotency"]>;
  readonly lookup?: NonNullable<ExternalService["lookup"]>;
  readonly #access: () => WorldAccess | null;
  readonly #binding: WorldToolBinding;
  readonly #timeoutMs: number;

  /** access: null when no session with a usable token is open. */
  constructor(name: string, access: () => WorldAccess | null, binding: WorldToolBinding, timeoutMs = 20_000) {
    this.name = name;
    this.#access = access;
    this.#binding = binding;
    this.#timeoutMs = timeoutMs;
    if (binding.idempotency) this.idempotency = binding.idempotency;
    if (binding.lookup) this.lookup = binding.lookup;
  }

  async send(request: ServiceRequest): Promise<Receipt> {
    const access = this.#access();
    if (!access) throw new NotAppliedError("no session with access to the world is open", { retryable: true });
    const input = this.#binding.arguments(request);
    let sent = false;
    try {
      return await withWorld(access, { timeoutMs: this.#timeoutMs, signal: request.signal }, async (client) => {
        const answer = await client.callTool({ name: this.#binding.tool, arguments: input }, undefined, { timeout: this.#timeoutMs, signal: request.signal });
        const text = (Array.isArray(answer.content) ? answer.content : []).map((part: { text?: unknown }) => (typeof part.text === "string" ? part.text : "")).join("\n");
        if (answer.isError) {
          if (this.#binding.provesNothingHappened?.(text)) throw new NotAppliedError(`${this.#binding.tool} refused: ${text.slice(0, 300)}`, { retryable: false });
          throw new Error(`${this.#binding.tool} gave an error: ${text.slice(0, 300)}`);
        }
        return this.#binding.receipt({ structured: answer.structuredContent, text });
      }, () => { sent = true; });
    } catch (error) {
      if (error instanceof NotAppliedError || sent) throw error;
      throw new NotAppliedError(`the world cannot be reached: ${errorMessage(error).replaceAll(access.token, "[token]").slice(0, 300)}`, { retryable: true });
    }
  }
}
