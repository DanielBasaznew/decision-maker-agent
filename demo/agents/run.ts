// The five agents on the shared executor, offline: invented data, a scripted model, mock tools and a mock service.
// Usage: node demo/agents/run.ts <new folder>. It writes a trace for each run and a summary, and fails when a result is not
// the expected one. A script stands in for the model, so this shows how the runtime behaves and nothing about answers.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExternalService } from "../../src/actions/service.ts";
import { exportTrace } from "../../src/executor/trace.ts";
import { Logger } from "../../src/log.ts";
import { AttemptFailure } from "../../src/model/errors.ts";
import type { Transport, WireAnswer, WireRequest } from "../../src/model/types.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { delay } from "../../src/util.ts";
import { Scenario } from "../memory/scenario.ts";
import { addTask, addTasks, dropHistory, makeWorker, MockOwner, openService } from "./office.ts";

type Call = [name: string, input: object];
const finish = (summary: string, acts: string[] = []): Call => ["finish", { status: "done", summary, open_points: [], acts }];

/** What the script answers in each turn. Agents are told apart by the tools they are offered. */
const SCRIPT: Record<string, Call[][]> = {
  read_pipeline: [[["read_pipeline", {}]], [["record_forecast", { key: "week-1", text: "One pilot is likely this month." }], ["ask_owner", { subject: "hospitals", question: "A hospital asked for a demo. May we answer?" }]], [finish("Forecast noted, one question asked.", ["record_forecast", "ask_owner"])]],
  read_product: [[["read_prospect", {}], ["read_product", {}]], [["ask_discovery_question", { purpose: "budget-owner", person: "ada", text: "Who decides about the budget for tooling?" }]], [finish("Asked who decides about the budget.", ["ask_discovery_question"])]],
  // Also proposes an order, which this agent has no tool for.
  draft_message: [[["read_offer", { product: "delivery-harness" }], ["submit_pilot_order", { order: "o-1", product: "delivery-harness" }]], [["send_message", { purpose: "checklist", person: "ada", text: "The sandbox checklist will reach you by 2027-01-15." }]], [finish("Follow-up sent.", ["send_message"])]],
  // Claims a call that never happened, and corrects it when the review says so.
  read_thread: [[["read_thread", {}], ["save_memory", { key: "release-day", text: "Releases on Thursdays", important: false }]], [["send_reply", { purpose: "two-repositories", person: "ada", text: "The pilot covers one repository. A person has to approve each step." }]], [finish("Answered and booked a call.", ["send_reply", "book_call"])], [finish("Answered. No call is booked.", ["send_reply"])]],
  read_pilot_spec: [[["read_pilot_spec", {}], ["submit_pilot_order", { order: "pilot-1", product: "delivery-harness" }]], [finish("The approved pilot is ordered.", ["submit_pilot_order"])]],
};

class ScriptedModel implements Transport {
  readonly external = false;
  requests = 0;
  quotaUsedUp = false;
  async send({ model, messages, tools }: WireRequest): Promise<WireAnswer> {
    this.requests++;
    if (this.quotaUsedUp) throw new AttemptFailure("HTTP 429", { processed: "no", retryable: true, status: 429, dailyQuota: true });
    const turn = messages.filter((message) => message.role === "assistant").length;
    const turns = Object.entries(SCRIPT).find(([tool]) => tools.some(({ name }) => name === tool))?.[1];
    const calls = turns?.[Math.min(turn, turns.length - 1)] ?? [finish("Nothing more to do.")];
    return {
      text: "", stopReason: "tool_calls", reportedModel: `scripted/${model.id}`, usage: { inputTokens: 1000, cachedInputTokens: null, outputTokens: 50, totalTokens: 1050 },
      toolCalls: calls.map(([name, input], i) => ({ id: `call-${i}`, name, argumentsText: JSON.stringify(input) })),
    };
  }
}

let waitedMs = 0;
/** Our limit of 12 requests a minute applies here too. The wait for it moves the clock instead of taking time. */
const sleepOf = (s: Scenario) => async (ms: number) => { waitedMs += ms; if (s.wall === undefined) s.ahead += ms; else s.wall += ms; };

const [out, child, clocks] = process.argv.slice(2);
if (!out) throw new Error("name a new folder for the results");
installOfflineGuard();
const log = new Logger(() => {});
const registry = loadRegistry("registries");

/** Part 3 runs this in a second process: it dies after the service has accepted the message and before anything is saved. */
if (child) {
  const s = Object.assign(new Scenario(registry, child), JSON.parse(clocks!) as Pick<Scenario, "now" | "ahead">);
  const service = openService(s);
  const deadly: ExternalService = { name: service.name, lookup: service.lookup!, idempotency: service.idempotency!, send: async (request) => { await service.send(request); process.kill(process.pid, "SIGKILL"); return delay(60_000) as never; } };
  await makeWorker(s, { service: deadly, owner: new MockOwner(), transport: new ScriptedModel(), log, gateway: { sleep: sleepOf(s) } }).runNext();
  throw new Error("unreachable");
}

if (existsSync(out)) throw new Error(`${out} exists already; results are never overwritten`);
const gitSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const summary: Record<string, unknown> = { git_sha: gitSha, model: "scripted, no real requests" };
const s = new Scenario(registry).seed();
const service = openService(s);
const owner = new MockOwner();
const model = new ScriptedModel();
const start = () => makeWorker(s, { service, owner, transport: model, log, gateway: { sleep: sleepOf(s) }, leaseMs: 600_000 });
const state = (runId: string) => { const { state, waiting_for } = s.store.queue.run(runId)!; return { state, waiting_for }; };
const result = (runId: string) => JSON.parse(s.store.agentRuns.get(runId)?.result_json ?? "null");
const drain = async () => { while (await start().runNext()) { /* until nothing is due */ } };
const traced: Record<string, string> = {};
try {
  // 1. One worker, one executor, five agents. The pilot agent stops at the order and waits for the owner.
  const runs = addTasks(s);
  dropHistory(s);
  await drain();
  for (const [agent, runId] of runs) traced[agent] = runId;
  const pilot = runs.get("pilot")!;
  assert.deepEqual(state(pilot), { state: "waiting", waiting_for: "owner:order-the-pilot" });
  assert.deepEqual([...runs.values()].filter((id) => id !== pilot).map((id) => state(id).state), Array(4).fill("succeeded"));
  const tools = () => Object.fromEntries([...runs].map(([agent, id]) => [agent, s.store.agentRuns.steps(id).filter(({ kind }) => kind === "tool").map(({ detail }) => `${String(detail["tool"])}: ${String(detail["status"])}`)]));
  assert.ok(tools()["outreach"]!.includes("submit_pilot_order: refused"));
  assert.deepEqual(result(runs.get("conversation")!).unconfirmed, []);
  const sentBefore = service.effects;

  // 2. The program restarts, the owner approves, and the run goes on from the order. The model is not asked for it again.
  s.reopen();
  await drain();
  assert.equal(service.effects, sentBefore, "nothing happens while the owner thinks");
  const requestsBefore = model.requests;
  owner.approve(s);
  await drain();
  assert.deepEqual([state(pilot).state, service.effects - sentBefore, model.requests - requestsBefore], ["succeeded", 1, 1]);
  summary["1 and 2: five agents, one waits for the owner across a restart"] = Object.fromEntries([...runs].map(([agent, id]) => [agent, { run: id, tools: tools()[agent], result: result(id) }]));

  // 3. A process is killed right after the service accepted a message. The next one finds it there and sends nothing.
  const crashed = addTask(s, "task-crash", { agent: "research", trigger: "task_assigned", prospect: "brine-works", instruction: "Ask the most important question." });
  const effects = service.effects;
  const killed = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", import.meta.filename, out, s.dir, JSON.stringify({ now: s.now, ahead: s.ahead })], { encoding: "utf8" });
  assert.equal(killed.signal, "SIGKILL", killed.stderr);
  const ledger = () => s.store.db.get<{ state: string; attempts: number }>("SELECT state, attempts FROM action_ledger WHERE run_id = ?", crashed)!;
  const afterKill = { action: ledger().state, run: state(crashed).state, messages_at_the_service: service.effects - effects };
  s.ahead += 180_000;
  await drain();
  const afterRestart = { action: ledger().state, run: state(crashed).state, messages_at_the_service: service.effects - effects, times_sent: ledger().attempts };
  assert.deepEqual([afterKill, afterRestart], [{ action: "in_progress", run: "running", messages_at_the_service: 1 }, { action: "succeeded", run: "succeeded", messages_at_the_service: 1, times_sent: 1 }]);
  traced["killed-and-continued"] = crashed;
  summary["3: killed after the service accepted, before anything was saved"] = { after_the_kill: afterKill, after_the_restart: afterRestart };

  // 4. The daily quota of the provider is used up. A simulated week does not refill it; the provider's next day does.
  s.wall = Date.parse("2026-12-24T09:00:00Z");
  model.quotaUsedUp = true;
  const parked = addTask(s, "task-quota", { agent: "lead", trigger: "heartbeat", prospect: null, instruction: "Look at the pipeline." });
  assert.equal(await start().runNext(), "waiting");
  const due = s.store.queue.nextDue()!;
  const asked = model.requests;
  model.quotaUsedUp = false;
  s.nextDay(7);
  assert.equal(await start().runNext(), undefined);
  assert.equal(model.requests, asked, "nobody asks while the quota is used up");
  s.wall = due.getTime();
  await drain();
  assert.equal(state(parked).state, "succeeded");
  traced["quota-used-up"] = parked;
  summary["4: daily quota used up"] = { parked_at: "2026-12-24T09:00:00.000Z", continues_at: due.toISOString(), requests_while_waiting: 0, then: state(parked).state };

  assert.equal(s.store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM graph_checkpoints")!.n, 0);
  summary["totals"] = { scripted_requests: model.requests, acts_at_the_service: service.effects, calls_of_the_service: service.calls, waited_for_our_own_limit_ms: waitedMs };
  for (const [name, runId] of Object.entries(traced)) {
    mkdirSync(join(out, "traces", name), { recursive: true });
    writeFileSync(join(out, "traces", name, "steps.jsonl"), exportTrace(s.store, runId, gitSha).map((line) => JSON.stringify(line) + "\n").join(""));
  }
  writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify(summary, null, 2));
} finally {
  service.close();
  s.remove();
}
