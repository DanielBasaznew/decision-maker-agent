// Ported from Week 2 verified-delivery-harness, src/log.ts @ 4d20e97.
// Changed here: numeric token counts stay readable, dates are kept, and repeated objects are not called circular.
/**
 * Structured JSON-lines logger with two layers of redaction:
 *  1. values under sensitive-looking keys are replaced, whatever they contain;
 *  2. every registered secret value is replaced wherever it appears inside any string value, including error messages.
 */
export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogSink = (line: string) => void;

export const REDACTED = "[REDACTED]";
const SENSITIVE_KEY = /(token|secret|password|passwd|authorization|api[-_]?key|signature|cookie|credential|private[-_]?key)/i;
/** Counts such as tokens_in, budgetTokens or token_budget. Only numbers under these keys are kept. */
const TOKEN_COUNT_KEY = /(^|_)tokens(_|$)|[a-z]Tokens([A-Z]|$)|^token_budget$/;
const MIN_SECRET_LENGTH = 4;

export class SecretRegistry {
  #values = new Set<string>();

  add(value: string | null | undefined): void {
    if (typeof value === "string" && value.length >= MIN_SECRET_LENGTH) this.#values.add(value);
  }

  scrub(text: string): string {
    let out = text;
    // Longest first so a secret containing another secret is removed whole.
    for (const secret of [...this.#values].sort((a, b) => b.length - a.length)) {
      if (out.includes(secret)) out = out.split(secret).join(REDACTED);
    }
    return out;
  }
}

/** Whether something under this name is a credential, whatever it holds. */
export const isSecretName = (key: string): boolean => SENSITIVE_KEY.test(key);

export function redact(value: unknown, secrets: SecretRegistry, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return secrets.scrub(value);
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Error) return { name: value.name, message: secrets.scrub(value.message) };
  if (value instanceof Date) return value.toJSON();
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  const out = Array.isArray(value) ? value.map((item) => redact(item, secrets, seen)) : redactRecord(value, secrets, seen);
  // Only ancestors count as circular; the same object may appear twice side by side.
  seen.delete(value);
  return out;
}

function redactRecord(value: object, secrets: SecretRegistry, seen: WeakSet<object>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    const isTokenCount = typeof item === "number" && TOKEN_COUNT_KEY.test(key);
    out[key] = SENSITIVE_KEY.test(key) && !isTokenCount ? REDACTED : redact(item, secrets, seen);
  }
  return out;
}

export class Logger {
  readonly secrets: SecretRegistry;
  #sink: LogSink;
  #bindings: Record<string, unknown>;

  constructor(sink: LogSink = (line) => process.stderr.write(line + "\n"), bindings: Record<string, unknown> = {}, secrets = new SecretRegistry()) {
    this.#sink = sink;
    this.#bindings = bindings;
    this.secrets = secrets;
  }

  child(bindings: Record<string, unknown>): Logger {
    return new Logger(this.#sink, { ...this.#bindings, ...bindings }, this.secrets);
  }

  registerSecret(value: string | null | undefined): void {
    this.secrets.add(value);
  }

  /** Redacts a free-text message (for example an error note stored in the database). */
  scrub(text: string): string {
    return this.secrets.scrub(text);
  }

  debug(msg: string, fields?: Record<string, unknown>): void { this.#write("debug", msg, fields); }
  info(msg: string, fields?: Record<string, unknown>): void { this.#write("info", msg, fields); }
  warn(msg: string, fields?: Record<string, unknown>): void { this.#write("warn", msg, fields); }
  error(msg: string, fields?: Record<string, unknown>): void { this.#write("error", msg, fields); }

  #write(level: LogLevel, msg: string, fields?: Record<string, unknown>): void {
    const record = redact({ time: new Date().toISOString(), level, msg, ...this.#bindings, ...fields }, this.secrets);
    this.#sink(JSON.stringify(record));
  }
}
