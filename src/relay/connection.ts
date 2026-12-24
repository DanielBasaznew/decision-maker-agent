// Ported from Week 2 verified-delivery-harness, src/relay/connection.ts @ 4d20e97. Changed here: only the name it gives itself.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { Agent, fetch as undiciFetch } from "undici";
import type { Logger } from "../log.ts";
import { errorMessage } from "../util.ts";

/** The relay could not be reached, refused the session, or the session ended. The caller backs off and retries. */
export class RelayUnavailableError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

/** The relay answered the tool call with an error result (isError). */
export class RelayToolError extends Error {}

export interface RelayConnectionStatus {
  connected: boolean;
  sessions_opened: number;
  last_error: string | null;
  last_error_at: string | null;
}

/**
 * One persistent MCP client session to the Sim Hours relay (Streamable HTTP, Authorization: Bearer <relay key>),
 * shared by every poller and reply. It is opened on first use and reused for all calls. When a call fails at the
 * transport level (network down, session expired or refused), the session is dropped once (generation check, so
 * concurrent failures do not tear down a fresh session) and the next call opens a new one.
 *
 * Each session has its own connection pool (an undici Agent), destroyed when the session is dropped. On 15 Dec 2026
 * long polls from this network stalled without the connection closing (half-open), and reopening took 13-38 s:
 * the initialize had no timeout and could go out on a pooled socket that was already dead. Now a new session always
 * starts on fresh sockets, and opening it is bounded by connectTimeoutMs.
 */
export interface RelayConnectionOptions {
  /** Bound on opening a session (TCP/TLS connect plus MCP initialize). */
  connectTimeoutMs?: number;
}

export class RelayConnection {
  #url: URL;
  #key: string;
  #log: Logger;
  #client: Client | undefined;
  #connecting: Promise<Client> | undefined;
  #generation = 0;
  #sessionsOpened = 0;
  #lastError: { message: string; at: string } | undefined;
  #closed = false;
  #agent: Agent | undefined;
  #connectTimeoutMs: number;
  #lastLostAt: number | undefined;

  constructor(url: string, key: string, log: Logger, options: RelayConnectionOptions = {}) {
    this.#url = new URL(url);
    this.#key = key;
    this.#log = log;
    this.#connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
    log.registerSecret(key);
  }

  status(): RelayConnectionStatus {
    return {
      connected: this.#client !== undefined,
      sessions_opened: this.#sessionsOpened,
      last_error: this.#lastError?.message ?? null,
      last_error_at: this.#lastError?.at ?? null,
    };
  }

  async #session(): Promise<{ client: Client; generation: number }> {
    if (this.#closed) throw new RelayUnavailableError("relay connection is closed");
    if (this.#client) return { client: this.#client, generation: this.#generation };
    this.#connecting ??= (async () => {
      const started = Date.now();
      const agent = new Agent({ connect: { timeout: this.#connectTimeoutMs }, keepAliveTimeout: 30_000 });
      const sessionFetch = ((input: string | URL, init?: RequestInit) =>
        undiciFetch(input, { ...(init as object), dispatcher: agent } as Parameters<typeof undiciFetch>[1])) as unknown as typeof fetch;
      const client = new Client({ name: "decision-maker-agent", version: "1" });
      const transport = new StreamableHTTPClientTransport(this.#url, {
        requestInit: { headers: { authorization: `Bearer ${this.#key}` } },
        fetch: sessionFetch,
      });
      try {
        await client.connect(transport, { timeout: this.#connectTimeoutMs });
      } catch (error) {
        await client.close().catch(() => undefined);
        await agent.destroy().catch(() => undefined);
        throw this.#unavailable(error);
      }
      this.#client = client;
      this.#agent = agent;
      this.#generation++;
      this.#sessionsOpened++;
      this.#log.info("relay session opened", {
        session: this.#sessionsOpened, connect_ms: Date.now() - started,
        ...(this.#lastLostAt !== undefined ? { gap_ms: Date.now() - this.#lastLostAt } : {}),
      });
      this.#lastLostAt = undefined;
      return client;
    })().finally(() => { this.#connecting = undefined; });
    const client = await this.#connecting;
    return { client, generation: this.#generation };
  }

  /** Calls a relay tool and returns its structured result (or the JSON in its first text block). */
  async call(name: string, args: Record<string, unknown>, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<Record<string, unknown>> {
    const { client, generation } = await this.#session();
    let result: CallToolResult;
    try {
      result = (await client.callTool({ name, arguments: args }, undefined, { timeout: opts.timeoutMs, ...(opts.signal ? { signal: opts.signal } : {}) })) as CallToolResult;
    } catch (error) {
      if (opts.signal?.aborted) throw new RelayUnavailableError("aborted");
      await this.#drop(generation);
      throw this.#unavailable(error);
    }
    if (result.isError) {
      const text = result.content?.find((c) => c.type === "text")?.text ?? "";
      throw new RelayToolError(`${name} returned an error: ${this.#log.scrub(text).slice(0, 300)}`);
    }
    if (result.structuredContent && typeof result.structuredContent === "object") return result.structuredContent as Record<string, unknown>;
    const text = result.content?.find((c) => c.type === "text")?.text;
    if (text) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
      } catch { /* fall through */ }
    }
    throw new RelayToolError(`${name} returned no structured result`);
  }

  async #drop(generation: number): Promise<void> {
    if (generation !== this.#generation || !this.#client) return;
    const client = this.#client;
    const agent = this.#agent;
    this.#client = undefined;
    this.#agent = undefined;
    this.#lastLostAt = Date.now();
    await client.close().catch(() => undefined);
    // Destroy, not close: a half-open socket would never finish closing gracefully.
    await agent?.destroy().catch(() => undefined);
  }

  #unavailable(error: unknown): RelayUnavailableError {
    const status = error instanceof StreamableHTTPError ? error.code : undefined;
    const message = status === 401 || status === 403
      ? `relay refused the key (HTTP ${status}); check SIMHOURS_RELAY_KEY`
      : this.#log.scrub(errorMessage(error)).slice(0, 300);
    this.#lastError = { message, at: new Date().toISOString() };
    return new RelayUnavailableError(message, status);
  }

  async close(): Promise<void> {
    this.#closed = true;
    const client = this.#client;
    const agent = this.#agent;
    this.#client = undefined;
    this.#agent = undefined;
    await client?.close().catch(() => undefined);
    await agent?.destroy().catch(() => undefined);
  }
}
