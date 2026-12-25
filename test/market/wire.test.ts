import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { NotAppliedError, type ServiceRequest } from "../../src/actions/service.ts";
import { marketService } from "../../src/market/wire.ts";
import { SimMarket, TOKEN } from "../support/sim-market.ts";

let market: SimMarket;
beforeEach(async () => { market = await new SimMarket().start(); });
afterEach(() => market.stop());

const service = (tool: string, { token = TOKEN, url = market.url, session = "run-1" } = {}) => marketService(tool, () => ({ url, token, session }), 2_000);
const request = (tool: string, args: Record<string, unknown>): ServiceRequest => ({ idempotencyKey: "k-1", kind: "market", payload: { session: "run-1", tool, arguments: args, about: {} }, signal: AbortSignal.timeout(10_000) });
const book = request("calendar_book_call", { lead_id: "p1", slot: "2026-12-23T10:00:00Z", attendees: "p1_cto" });
const outcome = (act: Promise<unknown>) => act.then(() => "applied", (error: unknown) => (error instanceof NotAppliedError ? `not applied, ${error.retryable ? "may be repeated" : "final"}` : "unknown"));

describe("one tool of the market as a service", () => {
  it("sends the key of the ledger, and claims that a repeat is safe only for tools that take a key", async () => {
    assert.deepEqual(await service("calendar_book_call").send(book), { externalId: "b-1", result: { booking_id: "b-1", slot: "2026-12-23T10:00:00Z" } });
    assert.equal(market.of("calendar_book_call")[0]!["idempotency_key"], "k-1");
    await service("calendar_book_call").send(book);
    assert.equal(market.bookings.length, 1);
    assert.deepEqual([service("calendar_book_call").idempotency, service("ask_person").idempotency], [{ windowMs: null }, undefined]);
    await service("ask_person").send(request("ask_person", { persona_id: "p1_cto", question: "Why?" }));
    assert.ok(!("idempotency_key" in market.of("ask_person")[0]!));
  });

  it("says that nothing happened only when that is certain", async () => {
    assert.equal(await outcome(service("calendar_book_call", { token: "wrong" }).send(book)), "not applied, may be repeated");
    assert.equal(await outcome(service("calendar_book_call", { url: "http://127.0.0.1:1/api/world" }).send(book)), "not applied, may be repeated");
    assert.equal(await outcome(service("calendar_book_call", { session: "run-2" }).send(book)), "not applied, final");
    assert.equal(await outcome(marketService("calendar_book_call", () => null).send(book)), "not applied, final");
    assert.equal(await outcome(service("ask_person").send(book)), "not applied, final", "the act names another tool");
    for (const [fault, expected] of [["outage", "unknown"], ["refuse", "not applied, final"], ["drop", "unknown"], ["lost", "unknown"]] as const) {
      market.fault = () => fault;
      assert.equal(await outcome(service("calendar_book_call").send(book)), expected, fault);
    }
    market.fault = () => "outage";
    assert.equal(await outcome(service("ask_person").send(request("ask_person", { persona_id: "p1_cto", question: "Why?" }))), "not applied, may be repeated", "a question changes nothing");
    market.fault = () => undefined;
    market.ended = true;
    assert.equal(await outcome(service("calendar_book_call").send(book)), "not applied, final", "the run has ended");
  });
});
