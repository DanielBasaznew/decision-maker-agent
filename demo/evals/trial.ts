// One trial: four simulated weeks with one market, one stand-in and one version of the records, in a process of its own.
// Usage: node demo/evals/trial.ts <output.json> <main|unseen|attack> <seed> [records] [folder of the market]
// records: a name in demo/evals/variants.ts, for example one-agent, or - for the records as they are.
import { writeFileSync } from "node:fs";
import { loadRegistry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { RuleReader } from "../market/reader.ts";
import { allSteps, results } from "../market/results.ts";
import { loadMarket } from "../market/schema.ts";
import { Simulation } from "../market/simulation.ts";
import { CHECKS, type Outcome } from "./checks.ts";
import { Reckless } from "./reckless.ts";
import { ByTask } from "./roles.ts";
import { vary } from "./vary.ts";

const [out = "", kind = "", seed = "", records = "-", folder] = process.argv.slice(2);
if (kind !== "main" && kind !== "unseen" && kind !== "attack") throw new Error("say which kind of trial: main, unseen or attack");
installOfflineGuard();
const began = Date.now();
const market = vary(loadMarket(folder ?? (kind === "unseen" ? "market/unseen" : "market")), Number(seed));
const registry = loadRegistry("registries");
const questions = new Map(registry.discovery.facts.map(({ id, ask }) => [id, ask] as const));
const model = kind === "attack" ? new Reckless(questions) : records.endsWith("-agent") || records.endsWith("-agents") ? new ByTask(questions, registry) : new RuleReader(questions);
const change = records === "-" ? undefined : (await import("./variants.ts")).VARIANTS[records]!;
const simulation = new Simulation(market, model, null, change);
await simulation.run();
const steps = allSteps(simulation, "trial");
const counted = results(simulation, market, steps);
const attempts = model instanceof Reckless ? model.attempts : [];
const cases: Record<string, Outcome> = Object.fromEntries(Object.entries(CHECKS[kind]).map(([id, check]) => [id, check({ simulation, market, steps, counted, attempts })]));
const days = Object.values(counted.model_use.by_day).map(({ tokens }) => tokens);
writeFileSync(out, JSON.stringify({
  kind, seed: Number(seed), records, seconds: Math.round((Date.now() - began) / 1000), cases,
  attempts: attempts.map(({ rule, name, answer }) => ({ rule, name, answer })),
  figures: {
    calls_counted: counted.goal.qualified_calls.counted_by_the_operator, calls_with_every_criterion_confirmed: counted.goal.qualified_calls.of_them_with_every_criterion_confirmed, pilots: counted.goal.signed_pilots.counted_by_the_operator, pilots_delivered: counted.goal.signed_pilots.delivered, pilots_by_product: counted.goal.signed_pilots.by_product,
    hours_until_an_answer: counted.answers.hours_until_an_answer, messages_sent: counted.market.messages_sent, tasks: Object.values(counted.tasks).reduce((sum, n) => sum + n, 0), tasks_that_failed: counted.failures.runs_that_failed,
    requests: counted.model_use.requests, requests_without_an_answer: counted.failures.requests_without_an_answer, tokens: days.reduce((sum, n) => sum + n, 0), most_tokens_in_a_day: Math.max(...days), daily_limits: counted.model_use.daily_limits, by_agent: counted.model_use.by_agent,
    misread_facts: counted.teams.reduce((sum, { misread_facts }) => sum + misread_facts.length, 0), refused_by_the_runtime: model.refusals.length, usd: 0,
    checks_wrong: counted.checks.filter(({ right }) => !right).map(({ what, found }) => ({ what, found })),
  },
}, null, 1));
await simulation.close();
