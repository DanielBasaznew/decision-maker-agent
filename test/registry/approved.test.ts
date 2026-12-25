import { marketTools } from "../../src/market/tools.ts";
import type { MarketParts } from "../../src/market/work.ts";
import { catalogTool } from "../../src/policy/market.ts";
import { READERS } from "../../src/context/sources.ts";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { renderDocuments } from "../../src/registry/documents.ts";
import { loadRegistry, RegistryError } from "../../src/registry/load.ts";
import { isLooser, MANDATORY_POLICIES } from "../../src/registry/validate.ts";
import { CONDITIONS } from "../../src/policy/conditions.ts";
import type { ExternalService } from "../../src/actions/service.ts";
import { coreTools } from "../../src/tools/core.ts";
import { salesTools } from "../../src/tools/sales.ts";
import { pilotTools } from "../../src/tools/pilot.ts";
import { FactoryChannel } from "../../src/delivery/factory.ts";
import { OwnerReviewChannel } from "../../src/delivery/owner-review.ts";
import type { Store } from "../../src/store/store.ts";

// The registry as committed, compared with the values Daniel approved (planning/BUSINESS_DESIGN.md, DEC-02, DEC-03, DEC-07).
const registry = loadRegistry("registries");

/** Tools of a market that send nothing: an agent says what a text means, which rules a case meets, and whom to write to. */
const JUDGING = ["market_report_reading", "market_check_rules", "market_plan_outreach"];

describe("approved configuration", () => {
  it("holds the owner's goal and limits", () => {
    const { owner } = registry;
    assert.equal(owner.name, "Daniel Basaznew");
    assert.equal(owner.goal.cycle_weeks, 4);
    assert.deepEqual(owner.goal.measures.map((m) => [m.id, m.target]), [["qualified_calls", 6], ["signed_pilots", 2]]);
    assert.equal(owner.limits.pre_approved_discount_percent, 0);
    assert.deepEqual(owner.limits.contact, { first_messages: 1, follow_ups: 2, minimum_days_between: 3 });
    assert.deepEqual([owner.limits.model.paid_usd_per_day, owner.limits.model.paid_usd_per_cycle, owner.limits.model.tokens_per_day], [0, 0, 660_000]);
  });

  it("holds at least ten numbered rules, each with an owner and a scope, that cover every mandatory policy", () => {
    assert.deepEqual(registry.rules.map((rule) => rule.id), Array.from({ length: 14 }, (_, i) => `RULE-${String(i + 1).padStart(2, "0")}`));
    assert.ok(registry.rules.every((rule) => rule.owner === registry.owner.id));
    assert.deepEqual([...new Set(registry.rules.map((rule) => rule.scope))], ["business", "product:delivery-harness"]);
    const effects = new Map(registry.rules.flatMap((rule) => rule.effects.map((effect) => [effect.when, effect.tier])));
    for (const [condition, { loosest }] of Object.entries(MANDATORY_POLICIES)) assert.ok(!isLooser(effects.get(condition)!, loosest), condition);
    assert.equal(effects.get("contact_limit_reached"), "never");
    assert.match(registry.ruleText("RULE-03"), /pre-approved discount is 0%/);
    assert.match(registry.ruleText("RULE-07"), /at most 1 first message and 2 follow-ups, at least 3 simulated days apart\. The first genuine reply to a message of theirs is exempt/);
    assert.deepEqual([registry.owner.limits.approval_valid_hours, registry.owner.limits.offer_valid_days], [72, 7], "DEC-11 and DEC-13");
  });

  it("gives all five agents one free model and one free stand-in, which Daniel approved, and no other", () => {
    const { approved, models, limits } = registry.models;
    assert.deepEqual([approved?.by, approved?.reference], [registry.owner.id, "DEC-23"]);
    assert.deepEqual(models.map((model) => [model.id, model.billing, model.price, model.fallbacks]), [["gemini-3.5-flash-lite", "free_tier", null, ["gemini-3.1-flash-lite"]], ["gemini-3.1-flash-lite", "free_tier", null, []]]);
    const profiles = new Map(registry.catalog.model_profiles.map((profile) => [profile.id, profile.model]));
    assert.deepEqual(registry.agents.map((agent) => profiles.get(agent.model.profile)), Array(5).fill("gemini-3.5-flash-lite"));
    // The dashboard of the project showed 15, 250,000 and 500 on 2026-12-24.
    assert.ok(limits.requests_per_minute < 15 && limits.input_tokens_per_minute < 250_000 && limits.requests_per_day < 500);
    // Nobody has read the quota of the second model yet, so its own ceiling is lower.
    assert.ok(models[1]!.limits!.requests_per_day < limits.requests_per_day);
  });

  it("holds both products at the approved prices, capacity and channel", () => {
    const terms = registry.liveProducts().map((p) => [p.id, p.pricing.pilot.amount, p.pricing.after_pilot.amount, p.capacity.concurrent_pilots, p.delivery_channel, p.approved_discounts.length]);
    assert.deepEqual(terms, [["delivery-harness", 1500, 400, 1, "factory-contract-v1", 0], ["spec-readiness-audit", 350, 250, 1, "manual-owner-review", 0]]);
  });

  it("holds five distinct agents in one schema", () => {
    const { agents } = registry;
    assert.deepEqual(agents.map((agent) => agent.id), ["conversation", "lead", "outreach", "pilot", "research"]);
    for (const field of ["role", "instructions", "tools", "context", "budget"] as const) {
      assert.equal(new Set(agents.map((agent) => JSON.stringify(agent[field]))).size, 5, `${field} should differ between agents`);
    }
    const holders = (tool: string) => agents.filter((agent) => agent.tools.some((entry) => entry.tool === tool)).map((agent) => agent.id);
    assert.deepEqual(holders("submit_pilot_order"), ["pilot"]);
    assert.deepEqual(holders("send_message"), ["outreach"]);
    assert.deepEqual(holders("delegate_task"), ["lead"]);
  });

  it("marks a runtime name as implemented only when code implements it", () => {
    const approvals = {} as ExternalService;
    const channels = [new FactoryChannel({ access: () => null, clock: () => new Date(), wall: () => new Date() }).name, new OwnerReviewChannel({} as Store).name];
    const { tools, conditions, context_sources, triggers, delivery_channels, model_profiles, evaluations } = registry.catalog;
    const names = [tools, conditions, context_sources, triggers, delivery_channels, model_profiles, evaluations].flat();
    assert.deepEqual(names.filter((entry) => entry.status === "implemented" && !tools.some((tool) => tool === entry && tool.session_market)).map((entry) => entry.id).sort(), [...Object.keys(READERS), ...Object.keys(CONDITIONS), ...[...coreTools({ approvals }), ...salesTools({ approvals, mail: approvals, calendar: approvals }), ...pilotTools({ mail: approvals }, {})].map((tool) => tool.id), ...channels, ...triggers.map(({ id }) => id), ...model_profiles.map((profile) => profile.id), ...evaluations.map(({ id }) => id).filter((id) => existsSync(`evals/cases/${id}.json`))].sort());
    assert.ok(names.filter((entry) => entry.status === "planned").every((entry) => entry.step > 16));
    // Each act in the market has one tool, each tool one agent, and no other tool of the catalog claims to be for the market.
    const market = [["ask_person"], ["ask_person", { question: "accept" }], ["world_channel_send"], ["world_channel_send", { as: "first" }], ["calendar_book_call"], ["crm_upsert_lead"], ["crm_apply_owner_policy"], ["crm_create_quote"], ["teamchat_request_approval"], ["crm_submit_delivery_order"]] as const;
    assert.deepEqual(tools.filter(({ session_market }) => session_market).map(({ id }) => id).sort(), [...market.map(([tool, about = {}]) => catalogTool(tool, { as: "record", ...about })!), ...JUDGING].sort());
    // Every one of them is a tool of the shared executor, apart from the owner's policy, which code passes on to the CRM.
    assert.deepEqual(marketTools({} as MarketParts).map(({ id }) => id).sort(), tools.filter(({ id, session_market }) => session_market && id !== "market_set_policy").map(({ id }) => id).sort());
    for (const { id } of tools.filter(({ session_market }) => session_market)) assert.equal(registry.agents.filter((agent) => agent.tools.some((entry) => entry.tool === id)).length, 1, id);
    const code = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts")).map((file) => readFileSync(`src/${file}`, "utf8")).join("\n");
    // The answer to a request starts no task of its own: the run that asked goes on (test/policy/approvals.test.ts).
    assert.deepEqual(triggers.filter(({ id }) => !code.includes(`"${id}"`)).map(({ id }) => id), ["approval_decided"]);
  });

  it("cannot be changed by a consumer, and refuses unknown names", () => {
    assert.throws(() => { registry.product("delivery-harness").pricing.pilot.amount = 1; }, TypeError);
    assert.throws(() => registry.product("unknown"), RegistryError);
    assert.throws(() => registry.agent("unknown"), RegistryError);
  });

  it("matches the committed OFFER.md and RULES.md, and every local link in them resolves", () => {
    for (const [name, content] of Object.entries(renderDocuments(registry))) {
      assert.equal(readFileSync(name, "utf8"), content, `${name} is out of date`);
      for (const [, link] of content.matchAll(/\]\((?!https?:)([^)]+)\)/g)) assert.ok(existsSync(link!), `${name}: ${link}`);
    }
  });

  it("keeps business values out of the code", () => {
    const code = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts")).map((name) => readFileSync(`src/${name}`, "utf8")).join("\n");
    const values = [...registry.products.flatMap((p) => [p.id, p.name]), ...registry.agents.filter((agent) => agent.kind === "specialist").map((agent) => agent.id)];
    for (const value of values) assert.doesNotMatch(code, new RegExp(`["'\`]${value}["'\`]`), value);
  });
});
