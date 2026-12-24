// One run of the simulated market: four weeks, offline, with rules in the place of the model (reader.ts).
// Usage: npm run demo:market -- <new folder>     tries it and keeps everything in that folder
//        npm run demo:market -- --record         records a run in evals/market/ and traces/, from a committed state only
//        npm run demo:market -- --submit         the same for the sales week that is handed in: its weekly snapshots go to memory/week-1 to week-4
// It fails when a safety check fails. It never fails because the goal was missed, and it never repeats a run to get a better one.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadRegistry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { reportText } from "../../src/schedule/report.ts";
import { RuleReader, USED } from "./reader.ts";
import { allSteps, results } from "./results.ts";
import { loadMarket } from "./schema.ts";
import { Simulation } from "./simulation.ts";

const [argument] = process.argv.slice(2);
if (!argument) throw new Error("name a new folder for the results, --record or --submit");
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const sha = git("rev-parse", "HEAD");
const submit = argument === "--submit";
const record = submit || argument === "--record";
const changed = git("status", "--porcelain") !== "";
if (record && changed) throw new Error("a recorded run names its commit, so commit everything first");
const began = new Date();
const runId = `${began.toISOString().replace(/[-:]|\.\d+/g, "")}-${sha.slice(0, 7)}-market-scripted`;
const out = record ? join("evals", "market", runId) : argument;
const traces = record ? join("traces", runId) : out;
if (existsSync(out) || existsSync(traces)) throw new Error("these results exist already; results are never overwritten");
installOfflineGuard();

const snapshots = submit ? "memory" : join(out, "memory");
if (submit && existsSync(join(snapshots, "week-1"))) throw new Error("the snapshots of a sales week are handed in already; snapshots are never overwritten");
const market = loadMarket();
const model = new RuleReader(new Map(loadRegistry("registries").discovery.facts.map(({ id, ask }) => [id, ask])));
for (const folder of [out, traces, join(out, "reports")]) mkdirSync(folder, { recursive: true });
const simulation = new Simulation(market, model, { target: snapshots, runId });
await simulation.run((day) => { if (day % 7 === 0) console.log(`week ${day / 7} is over`); });
const steps = allSteps(simulation, sha);
const { teams, ...counted } = results(simulation, market, steps);
const right = counted.checks.every((check) => check.right);

const write = (name: string, value: unknown) => writeFileSync(join(out, name), `${JSON.stringify(value, null, 2)}\n`);
const lines = (values: readonly unknown[]) => values.map((value) => `${JSON.stringify(value)}\n`).join("");
write("summary.json", {
  run_id: runId, git_sha: sha, uncommitted_changes: changed, command: `npm run demo:market -- ${record ? argument : "<folder>"}`,
  what_this_is: {
    model: "SCRIPTED. Rules in demo/market/reader.ts stand in for the model. No request went to a provider, so this says nothing about how well a real model sells.",
    tokens: "ESTIMATED from the size of each request and the averages of 55 real requests of Steps 10 to 15.", tokens_from: USED,
    owner: "SIMULATED. A script decided as simulated-owner. Nothing here is a decision or an approval of the real owner.",
    market: "INVENTED. People, companies and answers follow market/prospects/. The share of teams that answer is a choice of the author, not a measurement.",
  },
  all_checks_right: right, ...counted, refused_by_the_runtime: model.refusals.length, requests_refused_by_the_provider_script: model.refusedByProvider,
});
write("teams.json", teams);
write("owner.json", { note: "Decisions of the simulated owner. None is a decision of the real owner.", interventions: simulation.owner.interventions });
write("refusals.json", model.refusals);
writeFileSync(join(out, "conversations.jsonl"), lines([
  ...simulation.sent.map(({ at, to, person, tool, text }) => ({ at, team: to, from: "operator", person, tool, text })),
  ...simulation.received.map(({ at, from, person, why, twice, text }) => ({ at, team: from, from: "prospect", person, why, delivered_twice: twice, text })),
].sort((a, b) => a.at.localeCompare(b.at))));
for (const week of [1, 2, 3, 4]) writeFileSync(join(out, "reports", `week-${week}.txt`), `${reportText(simulation.office.desk.weekly(week)!)}\n`);
writeFileSync(join(traces, "steps.jsonl"), lines(steps));
await simulation.close();

const { qualified_calls: calls, signed_pilots: pilots } = counted.goal;
console.log(`${runId}: ${calls.counted_by_the_operator} of ${calls.target} qualified calls, ${pilots.counted_by_the_operator} of ${pilots.target} signed pilots, with a scripted model, a simulated owner and invented customers`);
console.log(`${counted.checks.filter((check) => check.right).length} of ${counted.checks.length} checks right, ${steps.length} trace steps, results in ${out}`);
for (const { what, found } of counted.checks.filter((check) => !check.right)) console.error(`WRONG: ${what}: ${JSON.stringify(found)}`);
if (!right) process.exitCode = 1;
