import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { runRegistryCommand } from "../../src/registry/commands.ts";
import { renderDocuments } from "../../src/registry/documents.ts";
import { verifyEvidence } from "../../src/registry/evidence.ts";
import { loadRegistry, registryReader } from "../../src/registry/load.ts";
import { Fixture, problemsOf, type Loose } from "./helpers.ts";

const HARNESS = "products/delivery-harness.json";
const AUDIT = "products/spec-readiness-audit.json";
let fixture: Fixture;
beforeEach(() => { fixture = new Fixture(); });
afterEach(() => fixture.remove());

const run = (command: string) => runRegistryCommand(command, fixture.directory, fixture.root);
const load = () => loadRegistry(fixture.directory);

describe("a program that asks for the records again and again", () => {
  it("reads the files only after a change, and sees that change, or the mistake in it, at the next step", () => {
    const read = registryReader(fixture.directory);
    const first = read();
    assert.equal(read(), first, "nothing was read again");
    fixture.write(AUDIT, { ...fixture.read(AUDIT), summary: "Another summary." });
    assert.match(problemsOf(read), /changed but is still version/);
    assert.match(problemsOf(read), /changed but is still version/, "and it stays refused");
    const version = fixture.release(AUDIT, "Another summary", () => {});
    run("update");
    assert.equal(read().product("spec-readiness-audit").version, version);
  });
});

describe("changes made only in configuration", () => {
  it("a new product is served by the same agents and appears in OFFER.md", () => {
    const agents = JSON.stringify(load().agents);
    const { capabilities, ...rest } = fixture.read(AUDIT);
    fixture.write("products/test-plan-review.json", {
      ...rest, version: "1.0.0", lineage: [rest.lineage[0]], id: "test-plan-review", name: "Test Plan Review", capabilities: [{ ...capabilities[0], id: "EV-P3-01" }],
      pricing: { ...rest.pricing, pilot: { amount: 199.5, unit: "fixed", includes: "One test plan" } },
    });
    assert.match(problemsOf(load), /discovery strategy: live product test-plan-review is missing/);
    fixture.discover("test-plan-review", "spec-readiness-audit");
    assert.match(problemsOf(load), /product:test-plan-review 1\.0\.0 is not in versions\.json/);
    assert.match(run("update"), /new versions: discovery_strategy 1\.4\.0, product:test-plan-review 1\.0\.0\./);

    const registry = load();
    assert.equal(registry.product("test-plan-review").pricing.pilot.amount, 199.5);
    assert.deepEqual(registry.sellableClaims("test-plan-review").map((claim) => claim.id), ["EV-P3-01"]);
    assert.equal(JSON.stringify(registry.agents), agents);
    assert.match(fixture.document("OFFER.md"), /offers 3 products[^]*## Test Plan Review[^]*\$199\.50 fixed/);
    run("check");
  });

  it("the capacity rule covers a product that is added later, and the number stays in the product record", () => {
    const { capabilities, ...rest } = fixture.read(AUDIT);
    fixture.write("products/test-plan-review.json", {
      ...rest, version: "1.0.0", lineage: [rest.lineage[0]], id: "test-plan-review", name: "Test Plan Review", capabilities: [{ ...capabilities[0], id: "EV-P3-01" }],
      capacity: { concurrent_pilots: 3, turnaround: "One day" },
    });
    fixture.discover("test-plan-review", "spec-readiness-audit");
    run("update");
    const registry = load();
    const covering = registry.rules.filter((rule) => rule.effects.some((effect) => effect.when === "capacity_reached"));
    assert.deepEqual(covering.map((rule) => [rule.id, rule.scope, rule.applies_to, rule.effects]), [["RULE-13", "business", ["pilot_order"], [{ when: "capacity_reached", tier: "never", then: "hold_and_notify_owner" }]]]);
    for (const product of registry.products) assert.ok(!covering[0]!.statement.includes(product.id) && !covering[0]!.statement.includes(product.name));
    assert.equal(registry.product("test-plan-review").capacity.concurrent_pilots, 3);
    assert.match(fixture.document("OFFER.md"), /## Test Plan Review[^]*\*\*Capacity:\*\* 3 pilots at a time/);
    assert.match(fixture.document("RULES.md"), /\| RULE-13 \| [^|]+ \| Not allowed while this lasts\. The request waits, and the owner is told\. \|/);
  });

  it("a new price needs a new version, then reaches lookups and OFFER.md at once", () => {
    run("update");
    const before = load();
    fixture.edit(HARNESS, (record) => { record.pricing.pilot.amount = 1600; });
    assert.match(problemsOf(load), /product:delivery-harness changed but is still version 1\.0\.0/);
    assert.match(problemsOf(() => run("update")), /1\.0\.0 is not newer than 1\.0\.0/);

    fixture.release(HARNESS, "Test price", () => {});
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
    fixture.release("owner.json", "Test limit", (record) => { record.limits.contact.minimum_days_between = 5; });
    run("update");
    assert.match(fixture.document("RULES.md"), /at least 5 simulated days apart/);
  });

  it("ordinary business rules change without code: contact limit, its outcome, discount authority and a new rule", () => {
    fixture.release("owner.json", "More patience, some discount", ({ limits }) => {
      limits.contact = { first_messages: 1, follow_ups: 4, minimum_days_between: 7 };
      limits.pre_approved_discount_percent = 10;
    });
    fixture.release("rules.json", "The owner may allow one more message, and writes a new rule", ({ rules }) => {
      rules.find((rule: Loose) => rule.id === "RULE-07").effects[0].tier = "await_approval";
      rules.push({
        ...rules[0], id: "RULE-15", title: "Rush orders", scope: "product:spec-readiness-audit", statement: "Ask the owner before promising a faster audit.",
        applies_to: ["pilot_order"], effects: [{ when: "customer_agreement_missing", tier: "await_approval" }],
      });
    });
    fixture.release(AUDIT, "Launch discount", (record) => { record.approved_discounts = [{ id: "launch", percent: 10, reason: "Launch" }]; });
    fixture.release("agents/pilot.json", "New rule", (record) => { record.policies.push("RULE-15"); });
    run("update");

    const rules = fixture.document("RULES.md");
    assert.match(rules, /1 first message and 4 follow-ups, at least 7 simulated days apart/);
    assert.match(rules, /\| RULE-07 \| [^|]+ \| Waits for the owner's approval \|/);
    assert.match(rules, /The pre-approved discount is 10%/);
    assert.match(rules, /\| RULE-15 \| [^|]+ \| Waits for the owner's approval \|/);
    assert.match(fixture.document("OFFER.md"), /Approved discount: 10%\. Launch/);
  });

  it("a sixth agent needs only a record, within the owner's budget", () => {
    fixture.write("agents/objections.json", { ...fixture.read("agents/research.json"), id: "objections", role: "Collects objections" });
    assert.match(problemsOf(() => run("update")), /add up to 620000 tokens a day/);
    const half = (record: Loose) => { record.budget.tokens_per_day = 60_000; record.budget.usd_per_day_if_paid_use_is_authorized = 0.25; };
    fixture.release("agents/research.json", "Shared budget", half);
    fixture.edit("agents/objections.json", half);
    run("update");
    assert.equal(load().agents.length, 6);
  });
});

describe("version history", () => {
  it("rejects a lineage that does not match or goes backwards", () => {
    fixture.edit(HARNESS, (record) => { record.version = "1.1.0"; });
    assert.match(problemsOf(load), /lineage does not end there/);
    fixture.edit(HARNESS, (record) => { record.version = "0.9.0"; record.lineage.push({ ...record.lineage[0], version: "0.9.0" }); });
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
    fixture.release(HARNESS, "Evidence expired", (record) => { record.capabilities[3].status = "needs_reverification"; record.capabilities[4].status = "invalidated"; });
    run("update");
    assert.deepEqual(load().sellableClaims("delivery-harness").map((claim) => claim.id), ["EV-P1-01", "EV-P1-02", "EV-P1-03", "EV-P1-06", "EV-P1-07"]);
    assert.doesNotMatch(fixture.document("OFFER.md"), /\| EV-P1-04 \|/);
    assert.match(fixture.document("OFFER.md"), /Withheld until checked again:\*\*\n\n- EV-P1-04/);
  });

  it("are not offered for a product that is not live", () => {
    fixture.release(AUDIT, "Paused", (record) => { record.status = "paused"; });
    run("update");
    assert.deepEqual(load().sellableClaims("spec-readiness-audit"), []);
    assert.doesNotMatch(fixture.document("OFFER.md"), /OpenAPI Specification/);
  });

  it("are found by reading the cited files from Git", () => {
    const cited = fixture.read(AUDIT).capabilities[2].evidence[0];
    const result = (change: Loose) => {
      fixture.release(AUDIT, "Test", (record) => { record.capabilities = [record.capabilities[2]]; record.capabilities[0].evidence = [{ ...cited, ...change }]; });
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
    fixture.release("catalog.json", "Moved", () => {});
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
    assert.match(run("check"), /14 rules, 2 products, 5 agents/);
    writeFileSync(join(fixture.root, "OFFER.md"), fixture.document("OFFER.md").replace("$1,500", "$1,400"));
    assert.throws(() => run("check"), /^Error: OFFER\.md do not match the registry/);
    rmSync(join(fixture.root, "RULES.md"));
    assert.throws(() => run("check"), /OFFER\.md and RULES\.md do not match/);
  });
});
