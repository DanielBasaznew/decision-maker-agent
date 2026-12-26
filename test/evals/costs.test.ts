import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allRuns, count, priced } from "../../demo/market/costs.ts";

const row = { sim_day: "2027-01-04", agent_id: "lead", model: "gemini-3.5-flash-lite", tokens_in: 1000, tokens_out: 100, tokens_total: 1300, cost_usd: 0 };
const about = { id: "one", usage: "measured", source: "none", customers: 1, pilots: 0 } as const;

describe("what the model would cost on the paid tier", () => {
  it("counts what the total has more as thinking, once, at the price of output", () => {
    const sum = priced(row);
    assert.equal(sum.thinking, 200);
    assert.ok(sum.usd > priced({ ...row, tokens_total: 1100 }).usd);
    assert.equal(sum.usd, priced({ ...row, tokens_out: 300 }).usd);
  });

  it("shows a request without usage as such, and never as one that used nothing", () => {
    const run = count([row, { ...row, tokens_in: null, tokens_out: null, tokens_total: null }], about);
    assert.equal(run.all.requests, 2);
    assert.equal(run.all.without_usage, 1);
    assert.equal(run.all.usd, priced(row).usd);
  });

  it("stops at a model without a price, parts above the total, and a request without its recorded cost", () => {
    assert.throws(() => priced({ ...row, model: "unknown" }), /no list price/);
    assert.throws(() => priced({ ...row, tokens_total: 900 }), /more than the total/);
    assert.throws(() => count([{ ...row, cost_usd: null }], about), /without its recorded cost/);
  });

  it("adds up in every recorded run by agent, day and model, and nothing was paid", () => {
    for (const run of allRuns()) assert.equal(run.actual_usd, 0, run.id);
  });
});
