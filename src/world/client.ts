import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

/** Where the world of a session is. The caller has checked the address with worldProblem(). The token goes into the header and nowhere else. */
export interface WorldAccess { url: string; token: string }

/**
 * A connection for one piece of work. connected: what is thrown before it is reached has sent no tool call.
 * connectMs: after so long without an answer the connection is made anew, within timeoutMs. Nothing has been sent by then, so this is safe before an act too.
 */
export async function withWorld<T>({ url, token }: WorldAccess, { timeoutMs, signal, connectMs = timeoutMs }: { timeoutMs: number; signal: AbortSignal; connectMs?: number }, work: (client: Client) => Promise<T>, connected: () => void = () => {}): Promise<T> {
  const refuseRedirects = ((input: string | URL, init?: RequestInit) => fetch(input, { ...init, redirect: "error" })) as typeof fetch;
  const end = performance.now() + timeoutMs;
  for (;;) {
    const client = new Client({ name: "decision-maker-agent", version: "1" });
    try {
      const left = Math.max(1, Math.ceil(end - performance.now()));
      try {
        await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } }, fetch: refuseRedirects }), { timeout: Math.min(connectMs, left), signal });
      } catch (error) {
        if (error instanceof McpError && error.code === ErrorCode.RequestTimeout && !signal.aborted && performance.now() < end) continue;
        throw error;
      }
      connected();
      return await work(client);
    } finally {
      await client.close().catch(() => undefined);
    }
  }
}
