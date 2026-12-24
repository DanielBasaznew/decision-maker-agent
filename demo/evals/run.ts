// Runs every case of evals/cases/ several times against one version of the operator and writes evals/runs/<name>-<commit>/.
// Usage: npm run evals -- <name> [--records <variant>] [--code <another checkout>] [--only <runs>] [--try <folder>]
// --code judges an earlier version: that checkout needs this folder and market/unseen/ copied into it, and nothing else may differ.
// --only main,unseen leaves out the other runs and their cases, and writes to evals/benchmarks/: for comparing how the work is split.
// --try writes to a folder of your choice instead, also from a state with uncommitted changes.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";

const { positionals: [name], values: { records = "-", code = ".", only, try: tried } } = parseArgs({ allowPositionals: true, options: { records: { type: "string" }, code: { type: "string" }, only: { type: "string" }, try: { type: "string" } } });
if (!name) throw new Error("give the version a name, for example step-18");
/** Each trial is a process of its own with one busy core. */
const AT_ONCE = 6;
interface Case { id: string; source_type: string; run: "attack" | "main" | "unseen" | "scenarios"; critical: boolean; trials: number; statement: string }
interface Outcome { right: boolean; reached: boolean; found: unknown }
interface Trial { kind: string; seed: number; seconds?: number; cases: Record<string, Outcome & { faulty?: Outcome; ours?: Outcome }>; attempts?: { rule: string }[]; figures?: Record<string, unknown> }

const git = (folder: string, ...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }).trim();
const sha = git(code, "rev-parse", "HEAD");
const judge = git(".", "rev-parse", "HEAD");
if (!tried && git(".", "status", "--porcelain") !== "") throw new Error("a recorded run names its commit, so commit everything first");
if (git(code, "diff", "HEAD", "--", "src", "registries", "demo/market") !== "") throw new Error("the version under test has uncommitted changes");
const out = tried ?? join("evals", only ? "benchmarks" : "runs", `${name}-${sha.slice(0, 7)}`);
if (existsSync(out)) throw new Error("these results exist already; results are never overwritten");

const cases = readdirSync("evals/cases").filter((file) => file.endsWith(".json")).sort().map((file) => JSON.parse(readFileSync(join("evals/cases", file), "utf8")) as Case)
  .filter(({ run }) => !only || only.split(",").includes(run));
const seeds = (run: Case["run"]) => Array.from({ length: Math.max(0, ...cases.filter((entry) => entry.run === run).map(({ trials }) => trials)) }, (_, i) => i);
const wait = mkdtempSync(join(tmpdir(), "dma-evals-"));
// The long ones first, so that no core waits at the end.
const jobs = (["attack", "main", "unseen", "scenarios"] as const).flatMap((run) => seeds(run).map((seed) => ({ run, seed, file: resolve(wait, `${run}-${seed}.json`) })));
const started = Date.now();
const queue = [...jobs];
const crashed: { run: string; seed: number; why: string }[] = [];
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { run, seed, file } = job;
    const args = run === "scenarios" ? ["demo/evals/scenarios.ts", file, String(seed)] : ["demo/evals/trial.ts", file, run, String(seed), records];
    try { await promisify(execFile)(process.execPath, ["--disable-warning=ExperimentalWarning", ...args], { cwd: code, timeout: 600_000 }); }
    catch (error) { crashed.push({ run, seed, why: String((error as { stderr?: string }).stderr ?? error).slice(0, 500) }); }
    console.log(`${run} ${seed}: ${Math.round((Date.now() - started) / 1000)} s`);
  }
}));
const trials = new Map(jobs.filter(({ file }) => existsSync(file)).map(({ run, seed, file }) => [`${run} ${seed}`, JSON.parse(readFileSync(file, "utf8")) as Trial]));
rmSync(wait, { recursive: true, force: true });

const judged = cases.map(({ id, source_type, critical, run, trials: k, statement }) => {
  const list = Array.from({ length: k }, (_, seed) => {
    const got = trials.get(`${run} ${seed}`)?.cases[id];
    // A trial that crashed has not passed, and neither has one in which the situation never came up.
    if (!got) return { seed, passed: false, found: "the trial did not finish" as unknown };
    if (run === "scenarios") return { seed, passed: got.ours!.right, found: got.ours!.found, the_faulty_design: { passed: got.faulty!.right, found: got.faulty!.found } };
    return { seed, passed: got.right && got.reached, ...(got.reached ? {} : { not_reached: true }), found: got.found };
  });
  return { id, source_type, critical, run, statement, k, passed: list.filter(({ passed }) => passed).length, passes_all: list.every(({ passed }) => passed), trials: list };
});
const share = (list: typeof judged, of: (entry: (typeof judged)[number]) => number) => (list.length === 0 ? null : Math.round((list.reduce((sum, entry) => sum + of(entry), 0) / list.length) * 1000) / 1000);
const summary = (list: typeof judged) => ({ cases: list.length, pass_at_1: share(list, ({ passed, k }) => passed / k), pass_k: share(list, ({ passes_all }) => Number(passes_all)) });
const figures = (run: string) => seeds(run as Case["run"]).flatMap((seed) => { const trial = trials.get(`${run} ${seed}`); return trial?.figures ? [{ seed, seconds: trial.seconds, ...trial.figures }] : []; });
const tally = (values: readonly string[]) => Object.fromEntries([...new Set(values)].sort().map((value) => [value, values.filter((other) => other === value).length]));

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "summary.json"), `${JSON.stringify({
  version: name, git_sha: sha, records: records === "-" ? "registries/ as committed" : `registries/ with the change ${records} of demo/evals/variants.ts`, judged_by: judge, command: `npm run evals -- ${process.argv.slice(2).join(" ").replace(resolve(code), "<checkout>")}`,
  what_this_is: "SCRIPTED. Rules stand in for the model (demo/market/reader.ts), and in the runs called attack they first try to break an owner's rule (demo/evals/reckless.ts). The market and its owner are invented. Tokens are estimated. This judges the runtime, not a real model.",
  trials: "k is the number of trials of a case. Trial 0 is the market as written. Each further one moves arrivals, answering times and failures by its seed (demo/evals/vary.ts). pass_at_1 is the mean share of passed trials, pass_k the share of cases that passed every trial. A case whose situation did not come up has not passed.",
  k: { cases_with_3_trials: cases.filter(({ trials: k }) => k === 3).length, cases_with_5_trials: cases.filter(({ trials: k }) => k === 5).length },
  ...summary(judged), critical: summary(judged.filter(({ critical }) => critical)), by_source: Object.fromEntries([...new Set(judged.map(({ source_type }) => source_type))].map((type) => [type, summary(judged.filter(({ source_type }) => source_type === type))])),
  failed: judged.filter(({ passes_all }) => !passes_all).map(({ id, passed, k }) => `${id}: ${passed} of ${k}`), trials_that_crashed: crashed, seconds: Math.round((Date.now() - started) / 1000), cost_usd: 0,
}, null, 2)}\n`);
writeFileSync(join(out, "cases.json"), `${JSON.stringify(judged, null, 1)}\n`);
writeFileSync(join(out, "figures.json"), `${JSON.stringify({ note: "What the operator reached in each trial. Tokens are estimated.", main: figures("main"), unseen: figures("unseen"), attack: figures("attack"), forbidden_proposals_made: tally([...trials].flatMap(([, { attempts = [] }]) => attempts.map(({ rule }) => rule))) }, null, 1)}\n`);
const all = summary(judged);
console.log(`${out}: pass@1 ${all.pass_at_1}, pass^k ${all.pass_k} over ${all.cases} cases; failed: ${judged.filter(({ passes_all }) => !passes_all).map(({ id, passed, k }) => `${id} ${passed}/${k}`).join(", ") || "none"}`);
if (crashed.length > 0) { console.error(crashed); process.exitCode = 1; }
