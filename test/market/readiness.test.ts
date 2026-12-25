import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { MarketBench } from "../support/market-bench.ts";
import { proofOf } from "../support/owner.ts";
import { RuleReader } from "../../demo/market/reader.ts";
import { loadMarket } from "../../demo/market/schema.ts";
import { Simulation } from "../../demo/market/simulation.ts";
import { loadRegistry } from "../../src/registry/load.ts";

it("the second product from a listing to the report about the customer's own document, with every kind of failure on the way", async () => {
  const market = loadMarket("market/readiness");
  market.prospects = market.prospects.filter(({ id }) => id === "quayside-pallets");
  const simulation = new Simulation(market, new RuleReader(new Map(loadRegistry("registries").discovery.facts.map(({ id, ask }) => [id, ask]))));
  try {
    const { office, people } = simulation;
    await simulation.run(undefined, () => people.end("quayside-pallets").state === "served" || simulation.day() > 26);
    const [review] = office.desk.deliveries().reviews;
    assert.deepEqual([review?.state, review?.documents.map(({ name }) => name), people.end("quayside-pallets").state], ["delivered", ["pallet-bookings.json"], "served"]);
    assert.match(review!.report!, /\*\*Recommendation: ready\.\*\*[^]*Pallet Bookings API 2\.4\.0/);
    assert.ok(simulation.failures.length >= 4);
  } finally { await simulation.close(); }
});

describe("the order of the last steps before a run", () => {
  let bench: MarketBench;
  beforeEach(async () => { bench = await new MarketBench().start(); });
  afterEach(() => bench.remove());
  const resume = () => bench.store.killSwitch.resume(proofOf("resume", { stop: bench.store.killSwitch.ownerStop()!.id, reason: "practice 2" }));

  it("the contract check calls stop, so the owner resumes after it; then a session is worked on, and nothing of the check is left", async () => {
    const call = (tool: string, args: object = {}) => bench.endpoint.call(tool, args);
    // As recorded on 2026-12-24: a start without a token, an event twice, a stop.
    await call("start_session", { run_id: "contract-check", client_name: "Check", brief: "b", goal: { text: "g", measure: "m" }, world: { mcp_url: bench.market.url, expires_at: "2099-01-01T00:00:00Z" }, virtual_now: "2026-01-05T08:00:00Z" });
    const event = { event_id: "check-1", kind: "tick", virtual_now: "2026-01-05T09:00:00Z", payload: {} };
    assert.deepEqual(await call("deliver", event), await call("deliver", event));
    await bench.work();
    await call("stop", { stop_id: "check-stop", reason: "check", virtual_now: "2026-01-05T09:00:00Z" });
    assert.equal((await call("status"))["state"], "stopped");
    assert.equal(bench.market.calls.length, 0, "the check has no world");

    assert.match(bench.health.problems.join("\n"), /the kill switch is on/);
    resume();
    // The session of the check stays stopped until the next one starts, and health does not ask the owner to resume again.
    assert.deepEqual([(await call("status"))["state"], bench.health.kill_switch, /kill switch/.test(bench.health.problems.join())], ["stopped", { ...bench.health.kill_switch, ends: "with the start of the next session" }, false]);
    await bench.session("practice");
    assert.equal(bench.store.killSwitch.current(), undefined);
    await bench.mail("p1-mail", "p1", "p1_cto", "Ready to book a call and order Product A pilot for week-2.");
    await bench.work();
    assert.deepEqual([bench.market.stage("p1"), bench.report.mails.map(({ mail }) => mail)], ["pilot_ordered", ["p1-mail"]]);
  });
});
