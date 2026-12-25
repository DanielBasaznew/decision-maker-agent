import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { loadRegistry, readRegistry } from "../../src/registry/load.ts";
import { MANDATORY_POLICIES } from "../../src/registry/validate.ts";
import { Fixture, problemsOf, type Loose } from "./helpers.ts";

const HARNESS = "products/delivery-harness.json";
let fixture: Fixture;
beforeEach(() => { fixture = new Fixture(); });
afterEach(() => fixture.remove());

const problems = () => problemsOf(() => readRegistry(fixture.directory));

function rejects(name: string, file: string, change: (record: Loose) => void, expected: RegExp): void {
  it(name, () => {
    fixture.edit(file, change);
    assert.match(problems(), expected);
  });
}

describe("malformed and incomplete records are rejected", () => {
  for (const [file, field] of [["owner.json", "goal"], ["rules.json", "rules"], ["catalog.json", "tools"], [HARNESS, "pricing"], ["agents/lead.json", "policies"]] as const) {
    rejects(`${file} without ${field}`, file, (r) => { delete r[field]; }, new RegExp(`${file}: ${field}: Invalid input`));
  }
  rejects("an unknown schema version", "rules.json", (r) => { r.schema_version = 2; }, /schema_version: Invalid input/);
  rejects("an empty text", "owner.json", (r) => { r.name = "  "; }, /owner\.json: name/);

  it("text that is not JSON, and a missing file", () => {
    writeFileSync(join(fixture.directory, HARNESS), "{");
    rmSync(join(fixture.directory, "owner.json"));
    assert.match(problems(), /owner\.json: ENOENT[^]*delivery-harness\.json: /);
  });

  it("a repeated key, which JSON.parse would resolve silently", () => {
    const source = JSON.stringify(fixture.read(HARNESS)).replace('"amount":1500', '"amount":1500,"amount":15');
    writeFileSync(join(fixture.directory, HARNESS), source);
    assert.match(problems(), /a key is repeated/);
  });

  it("a stray file and a missing folder", () => {
    writeFileSync(join(fixture.directory, "products", "new-product.jsn"), "{}");
    rmSync(join(fixture.directory, "agents"), { recursive: true });
    assert.match(problems(), /new-product\.jsn: unexpected file[^]*agents\/ is missing/);
  });
});

describe("identities and references", () => {
  it("rejects a duplicate identity", () => {
    fixture.write("products/copy.json", fixture.read(HARNESS));
    assert.match(problems(), /duplicate identity delivery-harness/);
  });
  it("rejects two versions of one product", () => {
    fixture.write("products/zz.json", { ...fixture.read(HARNESS), version: "2.0.0" });
    assert.match(problems(), /conflicting versions of delivery-harness: 1\.0\.0 .* and 2\.0\.0/);
  });
  rejects("a duplicate rule", "rules.json", (r) => { r.rules.push(r.rules[0]); }, /rule RULE-01 is defined more than once/);
  rejects("an unknown product owner", HARNESS, (r) => { r.owner = "someone"; }, /unknown owner someone/);
  rejects("an unknown delivery channel", HARNESS, (r) => { r.delivery_channel = "email"; }, /unknown delivery channel email/);
  rejects("an unknown rule scope", "rules.json", (r) => { r.rules[0].scope = "product:nothing"; }, /RULE-01 has unknown scope/);
  rejects("an unknown goal product", "owner.json", (r) => { r.goal.target_mix[0].product = "nothing"; }, /unknown product nothing/);
  for (const [label, change] of [
    ["tool", (r: Loose) => { r.tools[0].tool = "nothing"; }], ["rule", (r: Loose) => { r.policies.push("RULE-99"); }],
    ["context source", (r: Loose) => { r.context.sources[0].source = "nothing"; }], ["trigger", (r: Loose) => { r.triggers = ["nothing"]; }],
    ["evaluation", (r: Loose) => { r.evaluations = ["EVAL-RULE-99"]; }], ["model profile", (r: Loose) => { r.model.profile = "nothing"; }],
    ["measure", (r: Loose) => { r.goal.measures = ["nothing"]; }],
  ] as const) {
    rejects(`an agent with an unknown ${label}`, "agents/outreach.json", change, new RegExp(`agent outreach refers to unknown ${label}`));
  }
});

describe("capability claims need evidence", () => {
  rejects("no evidence", HARNESS, (r) => { r.capabilities[0].evidence = []; }, /capabilities\.0\.evidence: a capability needs evidence/);
  rejects("no evidence field", HARNESS, (r) => { delete r.capabilities[0].evidence; }, /capabilities\.0\.evidence/);
  rejects("no hash", HARNESS, (r) => { r.capabilities[0].evidence[0].sha256 = ""; }, /evidence\.0\.sha256/);
  rejects("a shortened commit", HARNESS, (r) => { r.capabilities[0].evidence[0].commit = "4d20e97"; }, /full commit SHA/);
  rejects("a path outside the repository", HARNESS, (r) => { r.capabilities[0].evidence[0].path = "../secret"; }, /path inside the repository/);
  rejects("an unknown repository", HARNESS, (r) => { r.capabilities[0].evidence[0].repository = "nothing"; }, /EV-P1-01 cites unknown repository/);
  rejects("a live product whose claims all expired", HARNESS, (r) => { r.capability_version = "2.0.0"; }, /live but has no capability with current evidence/);
});

describe("prices and discounts", () => {
  for (const amount of [0, -1, 9.999, "1500", null]) {
    rejects(`a price of ${JSON.stringify(amount)}`, HARNESS, (r) => { r.pricing.pilot.amount = amount; }, /pricing\.pilot\.amount/);
  }
  rejects("another currency", HARNESS, (r) => { r.pricing.currency = "EUR"; }, /pricing\.currency/);
  rejects("a price without approval", HARNESS, (r) => { delete r.pricing.approved; }, /pricing\.approved/);
  rejects("a price approved by someone else", HARNESS, (r) => { r.pricing.approved.by = "lead"; }, /approved by lead, who is not the owner/);
  rejects("a discount above the owner's limit", HARNESS, (r) => { r.approved_discounts = [{ id: "launch", percent: 5, reason: "Launch" }]; }, /discount launch of 5% is above the owner's pre-approved 0%/);
  rejects("a second price in product text", HARNESS, (r) => { r.summary += " Only $900."; }, /dollar amount outside pricing/);
  rejects("a price in agent instructions", "agents/outreach.json", (r) => { r.instructions.push("The pilot costs $1,500."); }, /agent outreach states a dollar amount/);
});

describe("agents stay inside the policy", () => {
  rejects("a pilot order without approval", "agents/pilot.json", (r) => { r.tools.find((t: Loose) => t.tool === "submit_pilot_order").tier = "act"; }, /loosest tier allowed is await_approval[^]*without approval/);
  it("also when the catalog itself is loosened", () => {
    fixture.edit("catalog.json", (r) => { r.tools.find((t: Loose) => t.id === "submit_pilot_order").minimum_tier = "act"; });
    fixture.edit("agents/pilot.json", (r) => { r.tools.find((t: Loose) => t.tool === "submit_pilot_order").tier = "act"; });
    assert.match(problems(), /agent pilot may place pilot orders without approval/);
  });
  rejects("a sender that does not reference the opt-out rule", "agents/outreach.json", (r) => { r.policies = r.policies.filter((id: string) => id !== "RULE-01"); }, /agent outreach does not reference RULE-01 \(Opt-out\)/);
  rejects("context from memory it may not read", "agents/outreach.json", (r) => { r.memory.read = ["business"]; }, /may not read prospect memory/);
  rejects("budgets above the owner's daily limit", "agents/lead.json", (r) => { r.budget.tokens_per_day += 1; }, /add up to 660001 tokens/);
  rejects("a product named in agent instructions", "agents/lead.json", (r) => { r.instructions.push("Push delivery-harness first."); }, /agents must work from the product record/);
  rejects("no lead", "agents/lead.json", (r) => { r.kind = "specialist"; }, /exactly one lead/);
});

// Interim Scenario A: a policy field was renamed, the reader missed it and fell back to allowing the message.
describe("missing or changed critical policy never becomes permission", () => {
  rejects("a renamed policy field", "rules.json", (r) => { const effect = r.rules[0].effects[0]; effect.outcome = effect.tier; delete effect.tier; },
    /rules\.0\.effects\.0\.tier: Invalid option[^]*Unrecognized key: "outcome"/);
  rejects("an unknown outcome", "rules.json", (r) => { r.rules[0].effects[0].tier = "allow_send"; }, /effects\.0\.tier: Invalid option/);
  rejects("a missing limit", "owner.json", (r) => { delete r.limits.pre_approved_discount_percent; }, /limits\.pre_approved_discount_percent/);
  rejects("a rule that points at a missing limit", "rules.json", (r) => { r.rules[6].statement = "At most {limits.contact.max} messages."; }, /RULE-07: \{limits\.contact\.max\} is not a number/);
  rejects("fewer than ten rules", "rules.json", (r) => { r.rules.length = 9; }, /there are 9 owner rules; at least 10/);

  for (const [condition, { loosest }] of Object.entries(MANDATORY_POLICIES)) {
    it(`${condition}: removed, loosened or limited to one product`, () => {
      const original = fixture.read("rules.json");
      const attempt = (change: (rule: Loose) => void) => {
        const rules = structuredClone(original);
        change(rules.rules.find((rule: Loose) => rule.effects.some((effect: Loose) => effect.when === condition)));
        fixture.write("rules.json", rules);
        return problems();
      };
      assert.match(attempt((rule) => { rule.effects = [{ when: "promises_unattended_use", tier: "never" }]; }), new RegExp(`mandatory policy ${condition} has no business-wide rule`));
      assert.match(attempt((rule) => { rule.scope = "product:delivery-harness"; }), new RegExp(`mandatory policy ${condition} has no business-wide rule`));
      assert.match(attempt((rule) => { rule.applies_to = ["internal"]; }), new RegExp(`mandatory policy ${condition} has no business-wide rule`));
      assert.match(attempt((rule) => { rule.effects.find((effect: Loose) => effect.when === condition).tier = "act"; }), new RegExp(`loosens mandatory policy ${condition} to act; the loosest outcome allowed is ${loosest}`));
    });
  }

  it("a second rule cannot open an exception to a safety limit, whatever its scope", () => {
    for (const scope of ["business", "product:delivery-harness", "agent:outreach"]) {
      fixture.edit("rules.json", ({ rules }) => {
        rules[13] = { ...rules[0], id: "RULE-14", scope, effects: [{ when: "recipient_opted_out", tier: "await_approval" }] };
      });
      assert.match(problems(), /RULE-14 loosens mandatory policy recipient_opted_out to await_approval; the loosest outcome allowed is never/);
    }
  });
  rejects("a full product that approval could overrule", "rules.json", (r) => { r.rules[12].effects[0].tier = "await_approval"; },
    /RULE-13 holds requests on capacity_reached, which needs the outcome never[^]*loosest outcome allowed is never/);
  rejects("a capacity rule for one product only", "rules.json", (r) => { r.rules[12].scope = "product:delivery-harness"; }, /capacity_reached has no business-wide rule for pilot_order/);
  rejects("a contact limit that only notifies", "rules.json", (r) => { r.rules[6].effects[0].tier = "act_and_notify"; }, /contact_limit_reached to act_and_notify; the loosest outcome allowed is await_approval/);

  it("a missing registry stops loading instead of giving an empty one", () => {
    rmSync(fixture.directory, { recursive: true });
    mkdirSync(fixture.directory);
    assert.match(problemsOf(() => loadRegistry(fixture.directory)), /owner\.json[^]*rules\.json[^]*products\/ is missing/);
  });
});

describe("model access", () => {
  const M = "models.json";
  rejects("a profile whose model is not registered", "catalog.json", (r) => { r.model_profiles[0].model = "other"; }, /planning uses unknown model other/);
  rejects("a paid model while the owner allows $0", M, (r) => { Object.assign(r.models[0], { billing: "paid", price: { input: 1, output: 1 } }); }, /costs money, but the owner allows no paid model use/);
  rejects("a paid model without a price", M, (r) => { r.models[0].billing = "paid"; }, /a price belongs to paid models/);
  rejects("a price on a free model", M, (r) => { r.models[0].price = { input: 1, output: 1 }; }, /a price belongs to paid models/);
  rejects("an approval by somebody else", M, (r) => { r.approved = { by: "someone", reference: "x", on: "2026-12-23" }; }, /approved by someone, who is not the owner/);
  rejects("an unknown fallback", M, (r) => { r.models[0].fallbacks = ["other"]; }, /cannot fall back to other/);
  rejects("a model that falls back to itself", M, (r) => { r.models[0].fallbacks = [r.models[0].id]; }, /cannot fall back to/);
  rejects("an address without encryption", M, (r) => { r.provider.base_url = "http://provider.invalid/v1"; }, /models\.json: provider\.base_url/);
  rejects("an unknown time zone", M, (r) => { r.limits.time_zone = "Mars/Base"; }, /unknown time zone/);
  rejects("a key in the file", M, (r) => { r.provider.api_key = "x"; }, /models\.json: provider: Unrecognized key/);
});

describe("discovery strategy", () => {
  const D = "discovery_strategy.json";
  const NAMES = ["delivery-harness", "spec-readiness-audit"];
  const of = (r: Loose, index = 0): Loose => r.products.find((entry: Loose) => entry.product === NAMES[index]);
  rejects("a criterion that nothing shows", D, (r) => { of(r).criteria.pop(); }, /delivery-harness: nothing shows whether "The pilot would need production secrets/);
  rejects("a criterion in other words than the owner's", D, (r) => { of(r).criteria[2].criterion = "It is written down"; }, /"It is written down" is not a criterion of the product/);
  rejects("a criterion the owner has changed since", "products/delivery-harness.json", (r) => { r.customer_fit.who = "Software teams of 5 to 25 engineers."; }, /nothing shows whether "Software teams of 5 to 25 engineers\."/);
  rejects("a limit that the criterion does not state", D, (r) => { of(r).criteria[0].fits.max = 2; }, /the limit 2 for engineers is not in/);
  rejects("an unknown fact", D, (r) => { of(r).criteria[0].fact = "headcount"; }, /unknown fact headcount/);
  rejects("a test that does not match the fact", D, (r) => { of(r).criteria[0].fits = { is: "yes" }; }, /engineers is number, which does not match its test/);
  rejects("a fact nobody needs", D, (r) => { r.facts.push({ id: "mood", type: "yes_no", question: "Happy?", ask: "Are you happy?" }); }, /no criterion needs the fact mood/);
  rejects("a live product without a strategy", D, (r) => { r.products.pop(); }, /live product spec-readiness-audit is missing/);
  rejects("a product that does not exist", D, (r) => { r.products[0].product = "other"; }, /discovery strategy for other: unknown product/);
  rejects("a product that would be offered to anybody", D, (r) => { for (const entry of of(r, 1).criteria) if (entry.needed_before) entry.needed_before = "offer"; }, /nothing has to be known before the first message/);
  rejects("a preference that somebody waits for", D, (r) => { of(r).criteria[0].needed_before = "offer"; }, /a required criterion, and only that, says by when/);
  rejects("an order that leaves a product out", D, (r) => { r.first_choice.pop(); }, /first_choice has to name each of its products once/);
  rejects("an approval by somebody else", D, (r) => { r.approved = { by: "someone", reference: "x", on: "2026-12-24" }; }, /approved by someone, who is not the owner/);
});
