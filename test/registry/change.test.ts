import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { runRegistryCommand } from "../../src/registry/commands.ts";
import { renderDocuments } from "../../src/registry/documents.ts";
import { verifyEvidence } from "../../src/registry/evidence.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { Fixture, problemsOf, type Loose } from "./helpers.ts";

const HARNESS = "products/delivery-harness.json";
const AUDIT = "products/spec-readiness-audit.json";
let fixture: Fixture;
beforeEach(() => { fixture = new Fixture(); });
afterEach(() => fixture.remove());

const run = (command: string) => runRegistryCommand(command, fixture.directory, fixture.root);
const load = () => loadRegistry(fixture.directory);

describe("changes made only in configuration", () => {
  it("a new product is served by the same agents and appears in OFFER.md", () => {
    const agents = JSON.stringify(load().agents);
    const { capabilities, ...rest } = fixture.read(AUDIT);
    fixture.write("products/test-plan-review.json", {
      ...rest, id: "test-plan-review", name: "Test Plan Review", capabilities: [{ ...capabilities[0], id: "EV-P3-01" }],
      pricing: { ...rest.pricing, pilot: { amount: 199.5, unit: "fixed", includes: "One test plan" } },
    });
    assert.match(problemsOf(load), /product:test-plan-review 1\.0\.0 is not in versions\.json/);
    assert.match(run("update"), /new versions: product:test-plan-review 1\.0\.0\./);

    const registry = load();
    assert.equal(registry.product("test-plan-review").pricing.pilot.amount, 199.5);
    assert.deepEqual(registry.sellableClaims("test-plan-review").map((claim) => claim.id), ["EV-P3-01"]);
    assert.equal(JSON.stringify(registry.agents), agents);
    assert.match(fixture.document("OFFER.md"), /offers 3 products[^]*## Test Plan Review[^]*\$199\.50 fixed/);
    run("check");
  });

  it("a new price needs a new version, then reaches lookups and OFFER.md at once", () => {
    run("update");
    const before = load();
    fixture.edit(HARNESS, (record) => { record.pricing.pilot.amount = 1600; });
    assert.match(problemsOf(load), /product:delivery-harness changed but is still version 1\.0\.0/);
    assert.match(problemsOf(() => run("update")), /1\.0\.0 is not newer than 1\.0\.0/);

    fixture.release(HARNESS, "1.1.0", "Test price", () => {});
    run("update");
    const after = load();
    assert.deepEqual([after.product("delivery-harness").pricing.pilot.amount, after.versions["product:delivery-harness"]], [1600, "1.1.0"]);
    assert.deepEqual([before.product("delivery-harness").pricing.pilot.amount, before.versions["product:delivery-harness"]], [1500, "1.0.0"]);
    assert.match(fixture.document("OFFER.md"), /version 1\.1\.0[^]*\$1,600 fixed/);
    assert.doesNotMatch(fixture.document("OFFER.md"), /\$1,500/);
    // A price change leaves the evidence valid, because the capabilities did not change.
    assert.equal(after.sellableClaims("delivery-harness").length, 7);
    assert.deepEqual(fixture.read("versions.json").filter((entry: Loose) => entry.record === "product:delivery-harness").map((entry: Loose) => entry.version), ["1.0.0", "1.1.0"]);
  });

  it("a new owner limit changes the rule text without editing the rule", () => {
    fixture.release("owner.json", "1.1.0", "Test limit", (record) => { record.limits.contact.minimum_days_between = 5; });
    run("update");
    assert.match(fixture.document("RULES.md"), /at least 5 simulated days apart/);
  });

  it("a sixth agent needs only a record, within the owner's budget", () => {
    fixture.write("agents/objections.json", { ...fixture.read("agents/research.json"), id: "objections", role: "Collects objections" });
    assert.match(problemsOf(() => run("update")), /add up to 620000 tokens a day/);
    for (const [name, version] of [["research", "1.1.0"], ["objections", "1.0.0"]] as const) {
      fixture.edit(`agents/${name}.json`, (record) => { record.budget.tokens_per_day = 60_000; record.budget.usd_per_day_if_paid_use_is_authorized = 0.25; });
      if (version === "1.1.0") fixture.release(`agents/${name}.json`, version, "Shared budget", () => {});
    }
    run("update");
    assert.equal(load().agents.length, 6);
  });
});

describe("version history", () => {
  it("rejects a lineage that does not match or goes backwards", () => {
    fixture.edit(HARNESS, (record) => { record.version = "1.1.0"; });
    assert.match(problemsOf(load), /lineage does not end there/);
    fixture.release(HARNESS, "0.9.0", "Backwards", () => {});
    assert.match(problemsOf(load), /lineage goes from 1\.0\.0 to 0\.9\.0/);
  });

  it("rejects a released record that was deleted, and a missing version list", () => {
    rmSync(join(fixture.directory, "agents/research.json"));
    assert.match(problemsOf(load), /agent:research was released but its file is gone/);
    rmSync(join(fixture.directory, "versions.json"));
    assert.match(problemsOf(load), /versions\.json: ENOENT/);
  });
});

describe("claims that lost their evidence", () => {
  it("are withheld from agents and from the capability table", () => {
    fixture.release(HARNESS, "1.1.0", "Evidence expired", (record) => { record.capabilities[3].status = "needs_reverification"; record.capabilities[4].status = "invalidated"; });
    run("update");
    assert.deepEqual(load().sellableClaims("delivery-harness").map((claim) => claim.id), ["EV-P1-01", "EV-P1-02", "EV-P1-03", "EV-P1-06", "EV-P1-07"]);
    assert.doesNotMatch(fixture.document("OFFER.md"), /\| EV-P1-04 \|/);
    assert.match(fixture.document("OFFER.md"), /Withheld until checked again:\*\*\n\n- EV-P1-04/);
  });

  it("are not offered for a product that is not live", () => {
    fixture.release(AUDIT, "1.1.0", "Paused", (record) => { record.status = "paused"; });
    run("update");
    assert.deepEqual(load().sellableClaims("spec-readiness-audit"), []);
    assert.doesNotMatch(fixture.document("OFFER.md"), /OpenAPI Specification/);
  });

  it("are found by reading the cited files from Git", () => {
    const cited = fixture.read(AUDIT).capabilities[2].evidence[0];
    const result = (change: Loose) => {
      fixture.release(AUDIT, "1.1.0", "Test", (record) => { record.capabilities = [record.capabilities[2]]; record.capabilities[0].evidence = [{ ...cited, ...change }]; });
      run("update");
      const own = verifyEvidence(load(), process.cwd()).filter((entry) => entry.product === "spec-readiness-audit").map((entry) => entry.result);
      fixture.remove();
      fixture = new Fixture();
      return own;
    };
    assert.deepEqual(result({}), ["ok"]);
    assert.deepEqual(result({ sha256: "0".repeat(64) }), ["changed"]);
    assert.deepEqual(result({ path: "demo/nothing.md" }), ["missing_file"]);
    assert.deepEqual(result({ commit: "0".repeat(40) }), ["missing_repository"]);
    fixture.edit("catalog.json", (record) => { record.repositories[0].local_path = "nowhere"; });
    fixture.release("catalog.json", "1.1.0", "Moved", () => {});
    run("update");
    assert.throws(() => runRegistryCommand("evidence", fixture.directory, process.cwd()), /EV-P1-01 .*missing_repository/);
  });
});

describe("generated documents", () => {
  it("are identical for identical records", () => {
    assert.deepEqual(renderDocuments(load()), renderDocuments(load()));
  });

  it("are reported when edited by hand or missing", () => {
    run("update");
    assert.match(run("check"), /12 rules, 2 products, 5 agents/);
    writeFileSync(join(fixture.root, "OFFER.md"), fixture.document("OFFER.md").replace("$1,500", "$1,400"));
    assert.throws(() => run("check"), /^Error: OFFER\.md do not match the registry/);
    rmSync(join(fixture.root, "RULES.md"));
    assert.throws(() => run("check"), /OFFER\.md and RULES\.md do not match/);
  });
});
