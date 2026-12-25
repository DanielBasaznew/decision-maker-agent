import { loadRegistry } from "../../src/registry/load.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { PermanentError } from "../../src/errors.ts";
import { ModelBudgetError, ModelCancelledError, ModelInvalidRequestError, ModelNotConfiguredError, ModelPausedError, ModelRateLimitError, ModelRefusedError, ModelUnavailableError } from "../../src/model/errors.ts";
import { ModelGateway } from "../../src/model/gateway.ts";
import { OpenAiTransport } from "../../src/model/http.ts";
import type { RegistryData } from "../../src/registry/schema.ts";
import { ask, FALLBACK, KEY, ModelBench, PRIMARY, oneModel, TOOL } from "../support/mock-provider.ts";
import { claimOne, silent } from "../support/state.ts";

let bench: ModelBench;
beforeEach(async () => { bench = new ModelBench(); await bench.provider.start(); });
afterEach(() => bench.close());

/** A second model that differs from the first in nothing but its name. */
const withFallback = (data: RegistryData) => {
  const [model] = data.models.models;
  data.models.models.push({ ...model!, id: FALLBACK });
  model!.fallbacks = [FALLBACK];
};
const agentOf = (data: RegistryData, id: string) => data.agents.find((agent) => agent.id === id)!;

/** The output limit of the agent these tests ask for. */
const LIMIT = loadRegistry("registries").agent("research").model.max_output_tokens;

describe("a model call", () => {
  it("uses the agent's model and output limit, and records what the provider reported", async () => {
    const { run } = claimOne(bench.store);
    const answer = await bench.gateway().complete(ask({ runId: run.run_id }));
    const [{ headers, body }] = bench.provider.requests as [any];
    assert.deepEqual([body.model, body.max_tokens, body.reasoning_effort, body.tools], [PRIMARY, LIMIT, "low", undefined]);
    assert.equal(headers.authorization, `Bearer ${KEY}`);
    assert.deepEqual([answer.text, answer.model, answer.attempts, answer.costUsd], ["ok", PRIMARY, 1, null]);
    assert.deepEqual(answer.usage, { inputTokens: 100, cachedInputTokens: null, outputTokens: 20, totalTokens: 130 });
    const [row] = bench.rows();
    assert.deepEqual([row.agent_id, row.run_id, row.simulated_day, row.purpose, row.state, row.model, row.reported_model, row.input_tokens, row.output_tokens, row.total_tokens, row.http_status],
      ["research", run.run_id, "2026-12-23", "test", "ok", PRIMARY, `served/${PRIMARY}`, 100, 20, 130, 200]);
    assert.equal(row.request_id, answer.requestId);
  });

  it("can lower the agent's output limit but not raise it", async () => {
    const gateway = bench.gateway();
    await gateway.complete(ask({ maxOutputTokens: 50 }));
    await gateway.complete(ask({ maxOutputTokens: 9999 }));
    assert.deepEqual(bench.provider.requests.map((r) => r.body.max_tokens), [50, LIMIT]);
  });

  it("never invents usage or cost that was not reported", async () => {
    bench.provider.script = () => ({ text: "ok", usage: null });
    const answer = await bench.gateway().complete(ask());
    assert.deepEqual([answer.usage, answer.costUsd], [null, null]);
    const [row] = bench.rows();
    assert.deepEqual([row.state, row.input_tokens, row.total_tokens, row.cost_usd, row.list_price_usd], ["ok", null, null, null, null]);
    const totals = bench.store.modelCalls.totals();
    assert.deepEqual([totals.tokens, totals.usageUnknown, totals.reservedTokens], [0, 1, row.reserved_input + row.reserved_output]);
  });

  it("keeps the key, the prompt and the provider's words out of the log and the database", async () => {
    bench.provider.script = () => ({ status: 400, body: JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: `bad input: Qualify larch-labs with ${KEY}` } }) });
    const error = await bench.gateway().complete(ask()).catch((e: unknown) => e) as ModelRefusedError;
    assert.match(error.message, /HTTP 400 INVALID_ARGUMENT/);
    const kept = [error.message, ...bench.lines, JSON.stringify(bench.rows())].join("\n");
    assert.doesNotMatch(kept, /larch-labs/);
    assert.doesNotMatch(kept + error.detail, new RegExp(KEY));
  });
});

describe("access", () => {
  it("is refused outside this machine until the owner approves it", async () => {
    const external = new OpenAiTransport("https://provider.invalid/v1", KEY);
    const gateway = (approve: boolean) => new ModelGateway({
      registry: oneModel((data) => { data.models.approved = approve ? { by: "daniel", reference: "test", on: "2026-12-23" } : null; }), store: bench.store, transport: external, log: silent,
    }, { maxAttempts: 1 });
    await assert.rejects(gateway(false).complete(ask()), ModelNotConfiguredError);
    assert.equal(bench.rows().length, 0);
    // With an approval the request leaves the gateway, and the offline guard of the tests stops it.
    await assert.rejects(gateway(true).complete(ask()), ModelUnavailableError);
    assert.equal(bench.rows().length, 1);
  });

  it("goes to the one approved model and to no other, however it fails", async () => {
    for (const answer of [{ status: 503 }, { status: 404 }, { status: 402 }, { status: 429, body: '{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}' }]) {
      bench.provider.script = () => answer;
      await assert.rejects(bench.gateway({ maxAttempts: 2 }).complete(ask()));
    }
    // Two attempts while busy, and one for each of the others: gone, payment required, and out of quota.
    assert.deepEqual(bench.provider.requests.map((r) => r.body.model), Array(5).fill(PRIMARY));
  });

  it("needs an active agent and a chosen model", async () => {
    await assert.rejects(bench.gateway({ registry: oneModel((data) => { agentOf(data, "research").status = "paused"; }) }).complete(ask()), /research is paused/);
    await assert.rejects(bench.gateway({ registry: oneModel((data) => { for (const p of data.catalog.model_profiles) p.model = null; }) }).complete(ask()), /no model is chosen/);
    assert.equal(bench.provider.requests.length, 0);
  });

  it("needs https and a key", () => {
    assert.throws(() => new OpenAiTransport("http://provider.invalid/v1", KEY), /https/);
    assert.throws(() => new OpenAiTransport("https://provider.invalid/v1", " "), /key/);
  });
});

describe("failures", () => {
  it("retries a busy provider with growing pauses, then answers", async () => {
    bench.provider.script = (_, i) => (i < 2 ? { status: 503 } : { text: "ok" });
    const answer = await bench.gateway().complete(ask());
    assert.equal(answer.attempts, 3);
    assert.deepEqual(bench.slept, [1000, 2000]);
    assert.deepEqual(bench.rows().map((r) => [r.attempt, r.state, r.http_status]), [[1, "failed", 503], [2, "failed", 503], [3, "ok", 200]]);
  });

  it("stops after the allowed attempts", async () => {
    bench.provider.script = () => ({ status: 500 });
    await assert.rejects(bench.gateway({ maxAttempts: 3 }).complete(ask()), (e: unknown) => e instanceof ModelUnavailableError && e.attempts === 3 && !(e instanceof PermanentError));
    assert.deepEqual(bench.rows().map((r) => r.state), ["unknown", "unknown", "unknown"]);
  });

  for (const status of [400, 401, 403, 422]) {
    it(`does not retry HTTP ${status} or try another model`, async () => {
      bench.provider.script = () => ({ status });
      await assert.rejects(bench.gateway().complete(ask()), (e: unknown) => e instanceof ModelRefusedError && e.status === status && e instanceof PermanentError);
      assert.equal(bench.provider.requests.length, 1);
    });
  }

  it("does not follow a redirect with the key", async () => {
    bench.provider.script = () => ({ status: 307, headers: { location: "/elsewhere" } });
    await assert.rejects(bench.gateway({ maxAttempts: 1 }).complete(ask()), ModelUnavailableError);
    assert.equal(bench.provider.requests.length, 1);
  });

  it("counts a lost connection, a broken answer and an empty answer as perhaps used", async () => {
    const replies = [{ fault: "hang_up" as const }, { body: "<html>" }, { text: "", usage: { prompt_tokens: 7, completion_tokens: 0, total_tokens: 7 } }, { text: "ok" }];
    bench.provider.script = (_, i) => replies[i]!;
    assert.equal((await bench.gateway().complete(ask())).attempts, 4);
    assert.deepEqual(bench.rows().map((r) => [r.state, r.total_tokens]), [["unknown", null], ["unknown", null], ["ok", 7], ["ok", 130]]);
  });

  it("returns an answer that was cut off or withheld instead of asking again", async () => {
    bench.provider.script = () => ({ text: "", finish: "length" });
    assert.equal((await bench.gateway().complete(ask())).stopReason, "length");
    assert.equal(bench.provider.requests.length, 1);
  });

  it("passes on no proposal of an answer that did not end normally, although its JSON is valid", async () => {
    const save = { toolCalls: [{ name: "save_fact", arguments: '{"team":"larch-labs","size":4}' }] };
    for (const [finish, why] of [["length", /cut off/], ["MAX_TOKENS", /cut off/], ["content_filter", /withheld/], ["SAFETY", /withheld/]] as const) {
      bench.provider.script = () => ({ ...save, finish });
      const answer = await bench.gateway().complete(ask({ tools: [TOOL] }));
      assert.deepEqual([answer.toolCalls, answer.rejectedCalls.length], [[], 1]);
      assert.match(answer.rejectedCalls[0]!.reason, why);
      assert.match(bench.rows().at(-1).error, why);
    }
    // An ending that nobody knows, or none at all, is an attempt that failed.
    const whole = JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] });
    const before = bench.provider.requests.length;
    bench.provider.script = (_, i) => (i === before ? { ...save, finish: "malformed_function_call" } : i === before + 1 ? { body: whole } : save);
    const answer = await bench.gateway().complete(ask({ tools: [TOOL] }));
    assert.deepEqual([answer.attempts, answer.toolCalls.length], [3, 1]);
    assert.deepEqual(bench.rows().slice(-3).map(({ state, error }) => [state, error]), [["unknown", "the answer ended abnormally (malformed_function_call)"], ["unknown", "the answer ended abnormally (no reason given)"], ["ok", null]]);
  });

  it("rejects a call without arguments, which is not the same as empty ones", async () => {
    bench.provider.script = () => ({ body: JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: { tool_calls: [{ id: "a", function: { name: "ping" } }, { id: "b", function: { name: "ping", arguments: "{}" } }] } }] }) });
    const ping = { name: "ping", description: "Needs nothing", inputSchema: { type: "object", properties: {}, additionalProperties: false } };
    const { toolCalls, rejectedCalls } = await bench.gateway().complete(ask({ tools: [ping] }));
    assert.deepEqual([toolCalls.map(({ id }) => id), rejectedCalls.map(({ id }) => id)], [["b"], ["a"]]);
  });

  it("ends an attempt at its time limit", async () => {
    bench.provider.script = (_, i) => (i === 0 ? { fault: "never" } : { text: "ok" });
    assert.equal((await bench.gateway({ timeoutMs: 100 }).complete(ask())).attempts, 2);
    assert.match(bench.rows()[0].error, /no answer within 100 ms/);
    assert.equal(bench.rows()[0].state, "unknown");
  });

  it("stops at once when the caller cancels, before or during a request", async () => {
    await assert.rejects(bench.gateway().complete(ask({ signal: AbortSignal.abort() })), ModelCancelledError);
    assert.equal(bench.rows().length, 0);
    const stop = new AbortController();
    bench.provider.script = () => { setTimeout(() => stop.abort(), 10); return { fault: "never" }; };
    await assert.rejects(bench.gateway().complete(ask({ signal: stop.signal })), ModelCancelledError);
    assert.deepEqual(bench.rows().map((r) => [r.state, r.error]), [["unknown", "cancelled"]]);
  });

  it("stops when the caller cancels during a pause", async () => {
    const stop = new AbortController();
    bench.provider.script = () => ({ status: 503 });
    await assert.rejects(bench.gateway({ sleep: async () => stop.abort() }).complete(ask({ signal: stop.signal })), ModelCancelledError);
    assert.equal(bench.provider.requests.length, 1);
  });
});

describe("the provider's limits", () => {
  it("waits as long as the provider asks after a 429", async () => {
    bench.provider.script = (_, i) => (i === 0 ? { status: 429, headers: { "retry-after": "20" } } : { text: "ok" });
    await bench.gateway().complete(ask());
    assert.deepEqual(bench.slept, [20_000]);
  });

  it("reads the pause from a Google error, and gives up when it is too long", async () => {
    bench.provider.script = () => ({ status: 429, body: JSON.stringify([{ error: { code: 429, status: "RESOURCE_EXHAUSTED", details: [{ retryDelay: "200s" }] } }]) });
    await assert.rejects(bench.gateway().complete(ask()), (e: unknown) => e instanceof ModelRateLimitError && e.scope === "minute");
    assert.equal(bench.provider.requests.length, 1);
  });

  it("does not ask a model again on a day when its quota is used up, also after a restart", async () => {
    bench.provider.script = () => ({ status: 429, body: '{"error":{"status":"RESOURCE_EXHAUSTED","quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}}' });
    const registry = oneModel();
    await assert.rejects(bench.gateway({ registry, maxAttempts: 1 }).complete(ask()), (e: unknown) => e instanceof ModelRateLimitError && e.scope === "day" && e.until.toISOString() === "2026-12-24T08:01:00.000Z");
    bench.store.close();
    const again = bench.state.open();
    const gateway = new ModelGateway({ registry, store: again, transport: new OpenAiTransport(bench.provider.url, KEY), log: silent });
    await assert.rejects(gateway.complete(ask()), ModelRateLimitError);
    assert.equal(bench.provider.requests.length, 1);
    bench.state.now = Date.parse("2026-12-24T08:01:01Z");
    bench.provider.script = () => ({ text: "ok" });
    assert.equal((await gateway.complete(ask())).text, "ok");
  });

  it("counts the provider's limits in real time, however far the simulation has moved", async () => {
    bench.state.wall = Date.parse("2026-12-23T08:00:00Z");
    const gateway = bench.gateway({ registry: oneModel((data) => { data.models.limits.requests_per_day = 2; }) });
    for (const day of ["2027-01-04", "2027-01-05"]) { bench.state.now = Date.parse(`${day}T08:00:00Z`); await gateway.complete(ask({ simulatedDay: day })); }
    bench.state.now += 30 * 86_400_000;
    await assert.rejects(gateway.complete(ask({ simulatedDay: "2027-02-04" })), (e: unknown) => e instanceof ModelRateLimitError && e.scope === "day" && e.until.toISOString() === "2026-12-24T08:00:00.000Z");
    assert.deepEqual(bench.rows().map((row) => [row.simulated_day, row.provider_day]), [["2027-01-04", "2026-12-23"], ["2027-01-05", "2026-12-23"]]);
  });

  it("keeps our own ceilings for requests and tokens a minute", async () => {
    const gateway = bench.gateway({ registry: oneModel((data) => { data.models.limits.requests_per_minute = 2; }) });
    for (let i = 0; i < 3; i++) await gateway.complete(ask());
    assert.equal(bench.slept.length, 1);
    assert.ok(bench.slept[0]! > 59_000 && bench.slept[0]! <= 60_001);

    const tight = bench.gateway({ registry: oneModel((data) => { data.models.limits.input_tokens_per_minute = 150; }) });
    await tight.complete(ask());
    assert.equal(bench.slept.length, 2, "100 reported tokens and the next request do not fit in 150");
    const tiny = bench.gateway({ registry: oneModel((data) => { data.models.limits.input_tokens_per_minute = 10; }) });
    await assert.rejects(tiny.complete(ask()), ModelInvalidRequestError);
  });

  it("falls back when a model is unavailable or out of quota, and says so", async () => {
    bench.provider.script = (body) => (body.model === PRIMARY ? { status: 503 } : { text: "from the fallback" });
    const answer = await bench.gateway({ maxAttempts: 2, registry: oneModel(withFallback) }).complete(ask());
    assert.deepEqual([answer.model, answer.attempts], [FALLBACK, 3]);
    assert.ok(bench.lines.some((line) => line.includes("model fallback")));

    const limited = bench.gateway({ registry: oneModel((data) => { withFallback(data); data.models.limits.requests_per_day = 2; }) });
    assert.equal((await limited.complete(ask())).model, FALLBACK);
    assert.equal(bench.provider.requests.length, 4, "the used-up model was not asked");
  });
});

describe("a second model", () => {
  const two = (change: (data: RegistryData) => void = () => {}) => oneModel((data) => { withFallback(data); change(data); });
  const quota = (id: string, value: number, retry = "") => ({ status: 429, body: JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", details: [{ violations: [{ quotaMetric: "generate_content_free_tier", quotaId: id, quotaDimensions: { model: PRIMARY }, quotaValue: String(value) }] }, ...(retry ? [{ retryDelay: retry }] : [])] } }) });
  const models = () => bench.provider.requests.map(({ body }) => body.model);

  for (const [what, reply, why] of [["503", { status: 503 }, "no answer: HTTP 503"], ["500", { status: 500 }, "no answer: HTTP 500"], ["silence", { fault: "never" as const }, "no answer in time"], ["404", { status: 404 }, "not offered any more"]] as const) it(`answers after ${what}, and the answer says why`, async () => {
    bench.provider.script = (body) => (body.model === PRIMARY ? reply : { text: "ok" });
    const answer = await bench.gateway({ timeoutMs: 100, registry: two() }).complete(ask());
    assert.deepEqual([answer.model, answer.insteadOf], [FALLBACK, { model: PRIMARY, why }]);
    assert.deepEqual(models(), what === "404" ? [PRIMARY, FALLBACK] : [PRIMARY, PRIMARY, FALLBACK]);
    assert.equal(bench.rows().length, bench.provider.requests.length, "every attempt is counted");
  });

  it("does not take a 503 for a used-up quota", async () => {
    bench.provider.script = (body, i) => (body.model === PRIMARY && i < 2 ? { status: 503 } : { text: "ok" });
    const gateway = bench.gateway({ registry: two() });
    assert.equal((await gateway.complete(ask())).model, FALLBACK);
    assert.equal((await gateway.complete(ask())).model, PRIMARY, "the first model is asked again at once");
    assert.equal(bench.store.db.all("SELECT * FROM model_blocks").length, 0);
  });

  it("takes over for the rest of the day when the quota is used up, also after a restart, and then gives back", async () => {
    bench.provider.script = (body) => (body.model === PRIMARY ? quota("GenerateRequestsPerDayPerProjectPerModel-FreeTier", 500) : { text: "ok" });
    const registry = two();
    const first = await bench.gateway({ registry }).complete(ask());
    assert.deepEqual(first.insteadOf, { model: PRIMARY, why: "no request left today" });
    assert.match(bench.rows()[0].error, /limit: 500 requests a day/);
    bench.store.close();
    const store = bench.state.open();
    const gateway = new ModelGateway({ registry, store, transport: new OpenAiTransport(bench.provider.url, KEY), log: silent });
    assert.equal((await gateway.complete(ask())).model, FALLBACK);
    assert.deepEqual(models(), [PRIMARY, FALLBACK, FALLBACK]);
    assert.equal(store.notices.all().filter(({ kind }) => kind === "model_fallback").length, 1);
    bench.state.now = Date.parse("2026-12-24T08:01:01Z");
    bench.provider.script = () => ({ text: "ok" });
    assert.equal((await gateway.complete(ask())).model, PRIMARY);
  });

  it("waits for a limit of one minute when that is short, and asks the second model when it is long", async () => {
    bench.provider.script = (body, i) => (body.model === PRIMARY && i === 0 ? quota("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", 15, "5s") : { text: "ok" });
    assert.equal((await bench.gateway({ registry: two() }).complete(ask())).model, PRIMARY);
    assert.deepEqual(bench.slept, [5_000]);
    assert.match(bench.rows()[0].error, /limit: 15 requests a minute/);
    bench.provider.script = (body) => (body.model === PRIMARY ? quota("GenerateContentInputTokensPerModelPerMinute-FreeTier", 250_000, "50s") : { text: "ok" });
    assert.deepEqual((await bench.gateway({ registry: two() }).complete(ask())).insteadOf, { model: PRIMARY, why: "at its limit for one minute" });
    assert.match(bench.rows().find(({ error }) => /tokens/.test(error ?? "")).error, /limit: 250000 input tokens a minute/);
    assert.equal(bench.slept.length, 1);
  });

  for (const [what, reply] of [["a key that is not accepted (401)", { status: 401 }], ["no permission (403)", { status: 403 }], ["a wrong key (400)", { status: 400, body: '{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}' }], ["a wrong request (400)", { status: 400 }]] as const) it(`is not asked after ${what}`, async () => {
    bench.provider.script = () => reply;
    await assert.rejects(bench.gateway({ registry: two() }).complete(ask()), ModelRefusedError);
    assert.deepEqual(models(), [PRIMARY]);
    assert.equal(bench.store.notices.all().some(({ kind }) => kind === "model_key"), !what.includes("wrong request"));
  });

  it("is not asked when the provider cannot be reached at all, or when an owner limit is reached", async () => {
    bench.provider.script = () => ({ fault: "hang_up" });
    await assert.rejects(bench.gateway({ registry: two() }).complete(ask()), (e: unknown) => e instanceof ModelUnavailableError && e.unreachable);
    assert.deepEqual(new Set(models()), new Set([PRIMARY]));
    await assert.rejects(bench.gateway({ registry: two((data) => { data.owner.limits.model.tokens_per_day = 1; }) }).complete(ask()), ModelBudgetError);
    assert.deepEqual(new Set(models()), new Set([PRIMARY]));
  });

  it("has limits of its own, and when both models are blocked the run waits for the first that is free", async () => {
    const registry = two((data) => { data.models.models[1]!.limits = { requests_per_minute: 5, input_tokens_per_minute: 1_000, requests_per_day: 1, source: "test" }; });
    bench.provider.script = (body) => (body.model === PRIMARY ? { status: 503 } : { text: "ok" });
    assert.equal((await bench.gateway({ registry }).complete(ask())).model, FALLBACK);
    for (let i = 0; i < 2; i++) await assert.rejects(bench.gateway({ registry }).complete(ask()));
    // The first model is paused for a minute, and the second has used up its day.
    await assert.rejects(bench.gateway({ registry }).complete(ask()), (e: unknown) => e instanceof ModelPausedError && e.model === PRIMARY);
    assert.equal(models().filter((model) => model === FALLBACK).length, 1);
  });

  it("leaves the last part of a day's requests to the calls that the work needs", async () => {
    const gateway = bench.gateway({ registry: oneModel((data) => { data.models.limits.requests_per_day = 5; }) });
    for (let i = 0; i < 4; i++) await gateway.complete(ask({ optional: true }));
    await assert.rejects(gateway.complete(ask({ optional: true })), ModelRateLimitError);
    assert.equal((await gateway.complete(ask())).text, "ok");
  });
});

describe("the owner's limits", () => {
  it("stop an agent at its tokens for the simulated day, before anything is sent", async () => {
    const gateway = bench.gateway({ registry: oneModel((data) => { agentOf(data, "research").budget.tokens_per_day = LIMIT + 150; }) });
    await gateway.complete(ask());
    await assert.rejects(gateway.complete(ask()), (e: unknown) => e instanceof ModelBudgetError && e instanceof PermanentError && e.limit.includes("research"));
    assert.equal(bench.provider.requests.length, 1);
    await gateway.complete(ask({ agentId: "outreach" }));
    await gateway.complete(ask({ simulatedDay: "2026-12-24" }));
  });

  it("stop all agents together, for the day and for the cycle", async () => {
    const day = bench.gateway({ registry: oneModel((data) => { data.owner.limits.model.tokens_per_day = LIMIT + 150; }) });
    await day.complete(ask());
    await assert.rejects(day.complete(ask({ agentId: "conversation" })), /all agents/);
    const cycle = bench.gateway({ registry: oneModel((data) => { data.owner.limits.model.tokens_per_cycle = LIMIT + 150; }) });
    await assert.rejects(cycle.complete(ask({ simulatedDay: "2027-01-19" })), /cycle/);
    await cycle.complete(ask({ simulatedDay: "2027-01-20" }));
  });

  it("count the reservation while the real usage is unknown, and nothing for a request that was not worked on", async () => {
    const registry = oneModel((data) => { agentOf(data, "research").budget.tokens_per_day = LIMIT + 1_000; });
    bench.provider.script = () => ({ status: 503 });
    await assert.rejects(bench.gateway({ registry, maxAttempts: 3 }).complete(ask()), ModelUnavailableError);
    bench.provider.script = () => ({ status: 500 });
    await assert.rejects(bench.gateway({ registry }).complete(ask()), ModelBudgetError);
    assert.deepEqual(bench.rows().map((r) => r.state), ["failed", "failed", "failed", "unknown"]);
  });

  it("hold for parallel calls", async () => {
    const gateway = bench.gateway({ registry: oneModel((data) => { agentOf(data, "research").budget.tokens_per_day = 2 * LIMIT + 500; }) });
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => gateway.complete(ask())));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 2);
    assert.equal(bench.provider.requests.length, 2);
  });

  const paid = (usdPerDay: number) => oneModel((data) => {
    const [model] = data.models.models;
    Object.assign(model!, { billing: "paid", price: { input: 1, output: 10 }, fallbacks: [] });
    data.owner.limits.model.paid_usd_per_day = usdPerDay;
    data.owner.limits.model.paid_usd_per_cycle = 1;
  });

  it("allow no paid request while the limit is $0", async () => {
    await assert.rejects(bench.gateway({ registry: paid(0) }).complete(ask()), (e: unknown) => e instanceof ModelBudgetError && e.limit.includes("US dollars"));
    assert.equal(bench.provider.requests.length, 0);
  });

  it("replace the reserved cost of a paid model by the exact one", async () => {
    const answer = await bench.gateway({ registry: paid(0.04) }).complete(ask());
    // 100 input tokens at $1 and 30 other tokens at $10 for a million. Thinking (10) is reported only in the total.
    assert.ok(Math.abs(answer.costUsd! - 0.0004) < 1e-9);
    const [row] = bench.rows();
    assert.ok(row.cost_bound_usd > row.cost_usd);
    assert.deepEqual([row.billing, bench.store.modelCalls.totals().reservedUsd], ["paid", 0]);
    await assert.rejects(bench.gateway({ registry: paid(0.01) }).complete(ask()), ModelBudgetError);
  });

  it("mark the list price of free requests as an estimate, apart from the cost", async () => {
    await bench.gateway().complete(ask());
    const totals = bench.store.modelCalls.totals({ agentId: "research", simulatedDay: "2026-12-23" });
    assert.equal(totals.costUsd, 0);
    assert.ok(Math.abs(totals.listPriceUsd - (100 * 0.3 + 30 * 2.5) / 1e6) < 1e-12);
    assert.match(bench.rows()[0].pricing_source, /^free_tier: /);
  });

  it("refuse a request that is too large, or a day that is not a date", async () => {
    await assert.rejects(bench.gateway().complete(ask({ maxInputTokens: 5 })), ModelInvalidRequestError);
    await assert.rejects(bench.gateway({ registry: oneModel((data) => { data.models.models[0]!.context_tokens = 900; }) }).complete(ask()), /do not fit/);
    await assert.rejects(bench.gateway().complete(ask({ simulatedDay: "2026-02-30" })), ModelInvalidRequestError);
    assert.equal(bench.provider.requests.length, 0);
  });
});

describe("a crash during a request", () => {
  it("leaves its reservation counted", () => {
    const { modelCalls } = bench.store;
    const call = { requestId: "r", attempt: 1, agentId: "research", runId: null, simulatedDay: "2026-12-23", purpose: "test", provider: "p", model: "m", modelsVersion: "1.0.0", reservedInput: 60, reservedOutput: 40, billing: "free_tier" as const, costBoundUsd: null, pricingSource: "test" };
    const limits = { agent: { tokensPerDay: 150, usdPerDay: 0 }, owner: { tokensPerDay: 1000, tokensPerCycle: 1000, cycleDays: 28, usdPerDay: 0, usdPerCycle: 0 }, provider: { timeZone: "UTC", requestsPerMinute: 9, inputTokensPerMinute: 999, requestsPerDay: 9 } };
    assert.ok("id" in modelCalls.reserve(call, limits));
    bench.store.close();
    const again = bench.state.open().modelCalls;
    assert.throws(() => again.reserve({ ...call, requestId: "s" }, limits), ModelBudgetError);
    assert.deepEqual([again.totals().usageUnknown, again.totals().reservedTokens], [1, 100]);
  });
});

describe("a conversation with tool calls", () => {
  it("stays on its model and returns the provider's data unchanged", async () => {
    const signature = { google: { thought_signature: "opaque==" } };
    bench.provider.script = () => ({ toolCalls: [{ id: "a", name: "save_fact", arguments: '{"team": "larch-labs",  "size": 23}', extra_content: signature }] });
    const gateway = bench.gateway({ maxAttempts: 1, registry: oneModel(withFallback) });
    const first = await gateway.complete(ask({ tools: [TOOL] }));
    const messages = [...ask().messages, first.message, { role: "tool" as const, toolCallId: "a", name: "save_fact", content: "saved" }];
    bench.provider.script = () => ({ text: "done" });
    await gateway.complete(ask({ tools: [TOOL], messages }));
    assert.deepEqual(bench.provider.requests[1]!.body.messages.slice(2), [
      { role: "assistant", content: null, tool_calls: [{ id: "a", type: "function", function: { name: "save_fact", arguments: '{"team": "larch-labs",  "size": 23}' }, extra_content: signature }] },
      { role: "tool", tool_call_id: "a", content: "saved" },
    ]);
    bench.provider.script = () => ({ status: 503 });
    await assert.rejects(gateway.complete(ask({ tools: [TOOL], messages })), ModelUnavailableError);
    assert.ok(bench.provider.requests.every((r) => r.body.model === PRIMARY), "no fallback in the middle of a tool conversation");
  });
});
