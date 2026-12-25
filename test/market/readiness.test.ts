import assert from "node:assert/strict";
import { it } from "node:test";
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
