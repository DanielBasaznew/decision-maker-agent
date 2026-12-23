// Ported from Week 2 verified-delivery-harness, src/util.ts @ 4d20e97.
// Changed here: canonicalJson() writes dates out, so different dates no longer share a fingerprint.
import { createHash } from "node:crypto";

/** Injectable wall clock (real time, not the scenario's virtual time). */
export type Clock = () => Date;
export const systemClock: Clock = () => new Date();

export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

/** Deterministic JSON: object keys sorted, undefined members dropped. Used for request fingerprints. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map((v) => canonicalJson(v)).join(",") + "]";
  if (value instanceof Date) return canonicalJson(value.toJSON());
  const record = value as Record<string, unknown>;
  return "{" + Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => JSON.stringify(key) + ":" + canonicalJson(record[key]))
    .join(",") + "}";
}

export function fingerprint(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "unknown error";
}

export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}
