// Ported unchanged from Week 2 verified-delivery-harness, src/relay/limits.ts @ 4d20e97.
import { delay } from "../util.ts";

/**
 * Sliding-window rate limiter: at most `limit` acquisitions in any `windowMs`. The guide's relay limits are
 * 600 polls/min and 600 replies/min; the harness stays under them even when items arrive back to back or when
 * errors make the pollers spin.
 */
export class RateLimiter {
  #limit: number;
  #windowMs: number;
  #stamps: number[] = [];
  #now: () => number;

  constructor(limit: number, windowMs: number, now: () => number = Date.now) {
    this.#limit = limit;
    this.#windowMs = windowMs;
    this.#now = now;
  }

  /** Resolves when a slot is free (or at once if the signal is aborted). */
  async acquire(signal?: AbortSignal): Promise<void> {
    for (;;) {
      if (signal?.aborted) return;
      const now = this.#now();
      while (this.#stamps.length > 0 && this.#stamps[0]! <= now - this.#windowMs) this.#stamps.shift();
      if (this.#stamps.length < this.#limit) {
        this.#stamps.push(now);
        return;
      }
      await delay(this.#stamps[0]! + this.#windowMs - now + 1, signal);
    }
  }
}

/** Exponential backoff with full jitter, for reconnecting after network or relay failures. */
export class Backoff {
  #baseMs: number;
  #maxMs: number;
  #attempt = 0;

  constructor(baseMs: number, maxMs: number) {
    this.#baseMs = baseMs;
    this.#maxMs = maxMs;
  }

  next(): number {
    const ceiling = Math.min(this.#maxMs, this.#baseMs * 2 ** this.#attempt);
    this.#attempt = Math.min(this.#attempt + 1, 30);
    return Math.round(ceiling / 2 + Math.random() * (ceiling / 2));
  }

  reset(): void {
    this.#attempt = 0;
  }
}

/** The guide: endpoint_reply output is an object of at most 64 KiB with no NUL bytes. */
export const MAX_REPLY_OUTPUT_BYTES = 64 * 1024;

export function replyOutputProblem(output: unknown): string | undefined {
  if (output === null || typeof output !== "object" || Array.isArray(output)) return "output is not an object";
  const text = JSON.stringify(output);
  if (Buffer.byteLength(text, "utf8") > MAX_REPLY_OUTPUT_BYTES) return "output is larger than 64 KiB";
  if (text.includes("\\u0000")) return "output contains a NUL byte";
  return undefined;
}
