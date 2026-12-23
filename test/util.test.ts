import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canonicalJson, delay, fingerprint } from "../src/util.ts";

describe("fingerprint", () => {
  it("ignores key order and undefined members", () => {
    assert.equal(canonicalJson({ b: [1, { d: 2, c: null }], a: undefined }), '{"b":[1,{"c":null,"d":2}]}');
    assert.equal(fingerprint({ a: 1, b: 2 }), fingerprint({ b: 2, a: 1, c: undefined }));
  });

  it("differs when a value differs, including dates and array order", () => {
    assert.notEqual(fingerprint({ price: 1500 }), fingerprint({ price: 1400 }));
    assert.notEqual(fingerprint([1, 2]), fingerprint([2, 1]));
    assert.notEqual(fingerprint({ at: new Date(1) }), fingerprint({ at: new Date(2) }));
  });
});

describe("delay", () => {
  it("ends early when aborted", async () => {
    const controller = new AbortController();
    const started = performance.now();
    const waiting = delay(60_000, controller.signal);
    controller.abort();
    await waiting;
    await delay(60_000, controller.signal);
    assert.ok(performance.now() - started < 5_000);
  });
});
