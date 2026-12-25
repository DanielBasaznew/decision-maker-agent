import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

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
