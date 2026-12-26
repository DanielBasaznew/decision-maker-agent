// Ported from Week 2 verified-delivery-harness, src/relay/worker.ts @ 4d20e97: pollers that handling never blocks, storing before
// acknowledging, backoff, and recovery after a restart. Changed here: what a message means and its stored answer are in
// endpoint/, so this file only moves messages, and an error of ours is tried again instead of being answered.
import type { Reception, Reply } from "../endpoint/reception.ts";
import type { Logger } from "../log.ts";
import type { Inbox } from "../store/inbox.ts";
import { delay } from "../util.ts";
import { RelayToolError, RelayUnavailableError, type RelayConnection, type RelayConnectionStatus } from "./connection.ts";
import { parseItem, shapeOf, type RelayItem } from "./items.ts";
import { Backoff, RateLimiter, replyOutputProblem } from "./limits.ts";

/** The documentation: 600 polls and 600 replies a minute. */
const PER_MINUTE = 600;
const CALL_TIMEOUT_MS = 15_000;
/**
 * So long an answer may take to arrive before it is sent again over a new connection, first and at most. Each answer belongs to a deadline, and a connection that
 * has died is silent for 15 seconds and more (graded run 2, MW-09). Sending it twice is safe: the first one counts, and the relay says "duplicate" to the second.
 */
const REPLY_MS = 4_000;
const REPLY_AGAIN_MS = 1_500;
/** So long the work on a message waits for its acknowledgement. */
const ACK_MS = 2_000;
/** After this many errors of ours the caller gets an error, and a repeat of its call starts afresh. */
const TRIES = 3;

export interface RelayWorkerOptions {
  connection: RelayConnection;
  inbox: Inbox;
  reception: Reception;
  log: Logger;
  pollers?: number;
  /** How long the relay holds a poll open, 0 to 25. */
  waitSeconds?: number;
  /** How much longer a poll may take before the connection counts as stalled. */
  pollGraceMs?: number;
  maxInFlight?: number;
  /** How long an answer may take to arrive before it is sent again over a new connection. */
  replyMs?: number;
}

/**
 * Fetches the calls of Sim Hours from the relay and brings back the answers: next -> store -> acknowledge -> handle -> reply.
 * A message that was acknowledged is not offered again, so it is stored first, and a restart goes on with what has no answer
 * or whose answer did not arrive. A message that is offered twice is handled once.
 */
export class RelayWorker {
  #o: Required<RelayWorkerOptions>;
  #ended = new AbortController();
  #pollers: Promise<void>[] = [];
  #inFlight = new Map<string, Promise<void>>();
  #polls = new RateLimiter(PER_MINUTE, 60_000);
  #replies = new RateLimiter(PER_MINUTE, 60_000);

  constructor(options: RelayWorkerOptions) { this.#o = { pollers: 2, waitSeconds: 10, pollGraceMs: 15_000, maxInFlight: 32, replyMs: REPLY_MS, ...options }; }

  status(): RelayConnectionStatus & { in_flight: number } {
    return { ...this.#o.connection.status(), in_flight: this.#inFlight.size };
  }

  start(): void {
    if (this.#pollers.length > 0) return;
    this.#recover();
    for (let i = 0; i < this.#o.pollers; i++) this.#pollers.push(this.#poll());
  }

  /** Stops asking for messages, and gives those that are being handled a moment to be answered. The rest is done after a restart. */
  async stop(graceMs = 5_000): Promise<void> {
    this.#ended.abort();
    await Promise.all(this.#pollers);
    const limit = new AbortController();
    await Promise.race([Promise.allSettled(this.#inFlight.values()), delay(graceMs, limit.signal)]);
    limit.abort();
    await this.#o.connection.close();
  }

  async #poll(): Promise<void> {
    const { connection, log, waitSeconds, pollGraceMs, maxInFlight } = this.#o;
    const { signal } = this.#ended;
    const backoff = new Backoff(500, 30_000);
    while (!signal.aborted) {
      while (this.#inFlight.size >= maxInFlight && !signal.aborted) await Promise.race([...this.#inFlight.values(), delay(1_000, signal)]);
      await this.#polls.acquire(signal);
      if (signal.aborted) return;
      try {
        const { item } = await connection.call("endpoint_inbox_next", { wait_s: waitSeconds }, { timeoutMs: waitSeconds * 1000 + pollGraceMs, signal });
        backoff.reset();
        // Not awaited: a slow call must not keep a health check waiting.
        if (item !== null && item !== undefined) this.#accept(item);
      } catch (error) {
        if (signal.aborted) return;
        const pause = backoff.next();
        log.warn("relay poll failed; trying again", { retry_in_ms: pause, status: error instanceof RelayUnavailableError ? error.status : undefined, error });
        await delay(pause, signal);
      }
    }
  }

  #accept(raw: unknown): void {
    const item = parseItem(raw);
    if (!item) return this.#o.log.error("relay item without a usable message_id; it cannot be answered", { shape: shapeOf(raw) });
    if (!item.call) this.#o.log.error("relay item of an unknown form", { message: item.messageId, kind: item.kind, shape: shapeOf(raw) });
    // Stored here, before anything else happens. An error leaves it unacknowledged, so the relay offers it again.
    this.#o.reception.receive("relay", item.messageId, raw, item.call?.tool ?? null);
    this.#track(item.messageId, async () => {
      const acked = this.#acknowledge(item.messageId);
      // The message is stored, so a dead connection does not hold up its work. Without the acknowledgement it is offered again, and recognised.
      const waited = new AbortController();
      await Promise.race([acked, delay(ACK_MS, waited.signal)]);
      waited.abort();
      await this.#handle(item);
      await acked;
    });
  }

  /** A message that is offered again while it is being handled is only acknowledged again. */
  #track(id: string, work: () => Promise<void>): void {
    if (this.#inFlight.has(id)) return void this.#acknowledge(id);
    this.#inFlight.set(id, work().catch((error: unknown) => this.#o.log.error("relay message not finished; a restart or a repeat goes on with it", { message: id, error })).finally(() => this.#inFlight.delete(id)));
  }

  async #acknowledge(id: string): Promise<void> {
    try {
      const { acked } = await this.#o.connection.call("endpoint_inbox_ack", { message_id: id }, { timeoutMs: CALL_TIMEOUT_MS });
      if (acked === true) this.#o.inbox.acked("relay", id);
      else this.#o.log.warn("the relay did not take the acknowledgement", { message: id });
    } catch (error) {
      // It is then offered again, and recognised.
      this.#o.log.warn("acknowledgement failed", { message: id, error });
    }
  }

  async #handle(item: RelayItem): Promise<void> {
    const { reception } = this.#o;
    const call = item.call && { ...item.call, runId: item.runId, deadline: item.deadline, sentAt: item.sentAt };
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.#reply(item.messageId, await reception.answer("relay", item.messageId, call));
      } catch (error) {
        this.#o.log.error("call failed", { message: item.messageId, tool: item.call?.tool, attempt, error });
        if (this.#ended.signal.aborted) return;
        // Nothing is stored as the answer, so the repeat that Sim Hours sends is a new chance.
        if (attempt >= TRIES) return this.#reply(item.messageId, { error: { code: "internal_error", message: "the call was not carried out; it may be repeated" } });
        await delay(200 * attempt, this.#ended.signal);
      }
    }
  }

  /** Tries until the relay has the answer. If the program ends before that, it is sent after the next start. */
  async #reply(id: string, reply: Reply): Promise<void> {
    const { connection, inbox, log } = this.#o;
    const problem = "output" in reply ? replyOutputProblem(reply.output) : undefined;
    const body: Reply = problem ? { error: { code: "output_invalid", message: problem } } : reply;
    const backoff = new Backoff(250, REPLY_AGAIN_MS);
    for (let timeoutMs = this.#o.replyMs; !this.#ended.signal.aborted; timeoutMs = Math.min(timeoutMs * 1.5, CALL_TIMEOUT_MS)) {
      await this.#replies.acquire(this.#ended.signal);
      try {
        const { status } = await connection.call("endpoint_reply", { message_id: id, ...body }, { timeoutMs });
        const answer = typeof status === "string" ? status : "unrecognised";
        inbox.replied("relay", id, answer);
        return log[answer === "accepted" || answer === "duplicate" ? "info" : "warn"]("answer delivered", { message: id, status: answer });
      } catch (error) {
        if (error instanceof RelayToolError) {
          inbox.replied("relay", id, "refused");
          return log.error("the relay refused the answer", { message: id, error });
        }
        const pause = backoff.next();
        log.warn("answer not delivered; trying again", { message: id, retry_in_ms: pause, error });
        await delay(pause, this.#ended.signal);
      }
    }
  }

  #recover(): void {
    const { inbox, reception, log } = this.#o;
    for (const row of inbox.unfinished("relay")) {
      this.#track(row.message_id, async () => {
        log.warn("going on with a message from before the restart", { message: row.message_id, tool: row.tool, answered: row.answer_json !== null });
        if (row.acked === 0) await this.#acknowledge(row.message_id);
        if (row.answer_json !== null) return this.#reply(row.message_id, JSON.parse(row.answer_json) as Reply);
        await this.#handle(parseItem(reception.item(row))!);
      });
    }
  }
}
