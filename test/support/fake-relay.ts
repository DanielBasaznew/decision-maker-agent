// Ported from Week 2 verified-delivery-harness, test/fake-relay.ts @ 4d20e97. Changed here: the deadlines are those of the operator
// contract, and run_webhook_send is left out.
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import * as z from "zod";

/**
 * SIMULATED Sim Hours relay for local tests. NOT the real relay, and passing tests against it is not official
 * verification. It implements only what the guide documents:
 *   endpoint_inbox_next {wait_s 0-25}     -> {"item": {...}} | {"item": null}
 *   endpoint_inbox_ack  {message_id}      -> {"acked": bool}
 *   endpoint_reply      {message_id, output | error} -> {"status": "accepted" | "duplicate" | "expired" | "unknown"}
 * Streamable HTTP with sessions, Authorization: Bearer <key>, unacknowledged items re-offered with the same
 * message_id after reofferMs (30 s in the guide). Items use the shape CONFIRMED by real relay traffic
 * (see src/relay/items.ts); relayItem() builds one.
 */
export interface FakeItem {
  message_id: string;
  kind: string;
  [field: string]: unknown;
}

/** Contract deadlines, as observed in real items' deadline_ms - sent_at. */
const CONTRACT_DEADLINE_MS: Record<string, number> = { describe: 5_000, start_session: 60_000, deliver: 60_000, status: 5_000, stop: 15_000 };
let counter = 0;

/** An item in the real relay format: message_id, run_id, kind, sent_at, deadline, deadline_ms, delivery, tool, args. */
export function relayItem(kind: string, tool: string, args: Record<string, unknown> = {}, opts: { sentAt?: number; deadlineMs?: number; messageId?: string; runId?: string | null } = {}): FakeItem {
  const sent = opts.sentAt ?? Date.now();
  const deadline = opts.deadlineMs ?? sent + (CONTRACT_DEADLINE_MS[tool] ?? 5_000);
  return {
    message_id: opts.messageId ?? `msg_${Date.now().toString(36)}_${++counter}`,
    run_id: opts.runId ?? null,
    kind,
    sent_at: new Date(sent).toISOString(),
    deadline: new Date(deadline).toISOString(),
    deadline_ms: deadline,
    delivery: 1,
    tool,
    args,
  };
}

interface Tracked {
  item: FakeItem;
  offeredAt: number | null;
  acked: boolean;
  /** Reply deadline (wall ms); a reply after it gets "expired". */
  expiresAt: number | null;
}

export interface FakeReply {
  message_id: string;
  output?: Record<string, unknown>;
  error?: { code: string; message?: string | undefined };
  status: string;
  at: number;
}

function result(value: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
}

export class FakeRelay {
  readonly key: string;
  reofferMs: number;
  /** Return a 503 to every request while true (network-ish failure without closing the port). */
  failing = false;
  /** The next answer is taken, and nobody is told. */
  loseReceipt = false;
  /** While true, acks are lost: answered {"acked": false} and not recorded, so the item is re-offered. */
  dropAcks = false;
  /** Called on every ack, before it is recorded (tests check the item was already persisted). */
  onAck: ((messageId: string) => void) | undefined;
  #queue: string[] = [];
  #items = new Map<string, Tracked>();
  #pollWaiters = new Set<() => void>();
  #http: Server | undefined;
  #port = 0;
  #sessions = new Map<string, { transport: StreamableHTTPServerTransport; server: McpServer }>();
  /** Bumped by stop(): polls from before an outage must not hand out items to connections that no longer exist. */
  #epoch = 0;
  #sockets = new Set<Socket>();
  #dead = new Set<Socket>();
  replies: FakeReply[] = [];
  acks: string[] = [];
  sessionsOpened = 0;
  rejectedAuth = 0;
  concurrentPolls = 0;
  maxConcurrentPolls = 0;
  polls = 0;

  constructor(opts: { key?: string; reofferMs?: number } = {}) {
    this.key = opts.key ?? "swrelay.v1.invented-key";
    this.reofferMs = opts.reofferMs ?? 30_000;
  }

  get url(): string {
    return `http://127.0.0.1:${this.#port}/api/mcp/relay`;
  }

  enqueue(item: FakeItem, opts: { expiresAt?: number } = {}): void {
    if (!this.#items.has(item.message_id)) this.#items.set(item.message_id, { item, offeredAt: null, acked: false, expiresAt: opts.expiresAt ?? null });
    this.#queue.push(item.message_id);
    for (const wake of this.#pollWaiters) wake();
  }

  /** Marks an id as handed out and acknowledged earlier (for restart-recovery tests). */
  knowDelivered(item: FakeItem): void {
    this.#items.set(item.message_id, { item, offeredAt: Date.now(), acked: true, expiresAt: null });
  }

  repliesFor(id: string): FakeReply[] {
    return this.replies.filter((r) => r.message_id === id);
  }

  #next(): FakeItem | null {
    const now = Date.now();
    for (const [id, t] of this.#items) {
      if (t.offeredAt !== null && !t.acked && now - t.offeredAt >= this.reofferMs && !this.#queue.includes(id)) {
        t.offeredAt = null;
        this.#queue.push(id); // re-offered with the same message_id
      }
    }
    const id = this.#queue.shift();
    if (id === undefined) return null;
    const tracked = this.#items.get(id)!;
    tracked.offeredAt = now;
    return tracked.item;
  }

  #buildServer(): McpServer {
    const server = new McpServer({ name: "fake-simhours-relay", version: "0" }, { capabilities: { tools: {} } });
    server.registerTool("endpoint_inbox_next", { inputSchema: { wait_s: z.number().int().min(0).max(25).optional() } }, async ({ wait_s }) => {
      this.polls++;
      this.concurrentPolls++;
      this.maxConcurrentPolls = Math.max(this.maxConcurrentPolls, this.concurrentPolls);
      const epoch = this.#epoch;
      try {
        const until = Date.now() + (wait_s ?? 20) * 1000;
        for (;;) {
          if (epoch !== this.#epoch) return result({ item: null });
          const item = this.#next();
          if (item) return result({ item });
          const left = until - Date.now();
          if (left <= 0) return result({ item: null });
          await new Promise<void>((resolve) => {
            const wake = () => { clearTimeout(timer); this.#pollWaiters.delete(wake); resolve(); };
            const timer = setTimeout(wake, Math.min(left, 50));
            this.#pollWaiters.add(wake);
          });
        }
      } finally {
        this.concurrentPolls--;
      }
    });
    server.registerTool("endpoint_inbox_ack", { inputSchema: { message_id: z.string() } }, async ({ message_id }) => {
      const t = this.#items.get(message_id);
      this.onAck?.(message_id);
      if (this.dropAcks) return result({ acked: false });
      this.acks.push(message_id);
      if (!t) return result({ acked: false });
      t.acked = true;
      return result({ acked: true });
    });
    server.registerTool("endpoint_reply", {
      inputSchema: { message_id: z.string(), output: z.record(z.string(), z.unknown()).optional(), error: z.object({ code: z.string(), message: z.string().optional() }).optional() },
    }, async ({ message_id, output, error }) => {
      const t = this.#items.get(message_id);
      let status: string;
      if (!t) status = "unknown";
      else if (this.replies.some((r) => r.message_id === message_id && r.status === "accepted")) status = "duplicate";
      else if (t.expiresAt !== null && Date.now() > t.expiresAt) status = "expired";
      else status = "accepted";
      this.replies.push({ message_id, ...(output ? { output } : {}), ...(error ? { error } : {}), status, at: Date.now() });
      // The answer counts, and the sender never hears of it.
      if (this.loseReceipt) { this.loseReceipt = false; return new Promise<never>(() => undefined); }
      return result({ status });
    });
    return server;
  }

  /**
   * Simulates half-open TCP connections (seen on 15 Dec 2026 from this network): every connection open now silently
   * stops delivering responses and never closes, while new connections work. Polls in progress hand out nothing.
   */
  halfOpen(): number {
    this.#epoch++;
    let n = 0;
    for (const socket of this.#sockets) {
      if (this.#dead.has(socket)) continue;
      this.#dead.add(socket);
      socket.write = (() => true) as typeof socket.write;
      socket.end = (() => socket) as typeof socket.end;
      n++;
    }
    return n;
  }

  /** While true, every request is accepted and never answered (a relay or path that has stopped responding). */
  blackhole = false;

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (this.#dead.has(req.socket) || this.blackhole) return; // never answered
    if (this.failing) {
      res.writeHead(503).end();
      return;
    }
    if (req.headers.authorization !== `Bearer ${this.key}`) {
      this.rejectedAuth++;
      res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    const sessionId = req.headers["mcp-session-id"];
    const existing = typeof sessionId === "string" ? this.#sessions.get(sessionId) : undefined;
    if (existing) {
      await existing.transport.handleRequest(req, res);
      return;
    }
    if (typeof sessionId === "string") {
      res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message: "Session not found" }, id: null }));
      return;
    }
    const server = this.#buildServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (id) => { this.sessionsOpened++; this.#sessions.set(id, { transport, server }); },
    });
    transport.onclose = () => { if (transport.sessionId) this.#sessions.delete(transport.sessionId); };
    await server.connect(transport);
    await transport.handleRequest(req, res);
  }

  async start(port = 0): Promise<void> {
    this.#http = createServer((req, res) => { this.#handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500).end(); }); });
    this.#http.on("connection", (socket: Socket) => {
      this.#sockets.add(socket);
      socket.on("close", () => { this.#sockets.delete(socket); this.#dead.delete(socket); });
    });
    await new Promise<void>((resolve) => this.#http!.listen(port || this.#port, "127.0.0.1", resolve));
    this.#port = (this.#http.address() as AddressInfo).port;
  }

  /** Drops every connection and forgets all sessions (a network outage / relay restart). Items are kept. */
  async stop(): Promise<void> {
    this.#epoch++;
    for (const { transport, server } of this.#sessions.values()) { await transport.close().catch(() => undefined); await server.close().catch(() => undefined); }
    this.#sessions.clear();
    for (const [id, t] of this.#items) {
      // Handed out but never acknowledged: the relay offers it again.
      if (!t.acked && t.offeredAt !== null) { t.offeredAt = null; if (!this.#queue.includes(id)) this.#queue.push(id); }
    }
    await new Promise<void>((resolve) => {
      if (!this.#http) return resolve();
      this.#http.close(() => resolve());
      this.#http.closeAllConnections();
    });
  }

  /** Comes back on the same port after stop(). */
  async restart(): Promise<void> {
    await this.start(this.#port);
  }
}
