import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Logger, REDACTED, redact, SecretRegistry } from "../src/log.ts";

describe("log redaction", () => {
  // Adapted from Week 2 test/redaction.test.ts.
  it("hides sensitive keys and registered secret values at any depth", () => {
    const lines: string[] = [];
    const log = new Logger((line) => lines.push(line));
    log.registerSecret("s3cr3t-value");
    log.child({ run: "r1" }).info("saw s3cr3t-value", {
      authorization: "Bearer abc", nested: { api_key: "k", note: "is s3cr3t-value" }, list: ["s3cr3t-value"], err: new Error("bad s3cr3t-value"),
    });
    const { time, ...record } = JSON.parse(lines[0]!);
    assert.ok(!Number.isNaN(Date.parse(time)));
    assert.deepEqual(record, {
      level: "info", msg: `saw ${REDACTED}`, run: "r1", authorization: REDACTED, nested: { api_key: REDACTED, note: `is ${REDACTED}` },
      list: [REDACTED], err: { name: "Error", message: `bad ${REDACTED}` },
    });
  });

  it("keeps numeric token counts but no other value under a token key", () => {
    assert.deepEqual(
      redact({ tokens_in: 12, budget_tokens: 500, tokens: "abc", access_token: 12345, tokens_out: "abc" }, new SecretRegistry()),
      { tokens_in: 12, budget_tokens: 500, tokens: REDACTED, access_token: REDACTED, tokens_out: REDACTED });
  });

  it("keeps the sizes that an assembled context reports", () => {
    const sizes = { estimatedTokens: 12, budgetTokens: 7000, token_budget: 7000 };
    assert.deepEqual(redact(sizes, new SecretRegistry()), sizes);
    assert.deepEqual(redact({ accessToken: 12, token: 12, sessionTokens: "abc" }, new SecretRegistry()), { accessToken: REDACTED, token: REDACTED, sessionTokens: REDACTED });
  });

  it("keeps dates and repeated objects, and stops at real cycles", () => {
    const shared = { id: 1 };
    const loop: Record<string, unknown> = { at: new Date(0), first: shared, second: shared };
    loop["self"] = loop;
    assert.deepEqual(redact(loop, new SecretRegistry()),
      { at: "1970-01-01T00:00:00.000Z", first: { id: 1 }, second: { id: 1 }, self: "[Circular]" });
  });
});
