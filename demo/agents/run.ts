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
import { readRegistry, Registry } from "../../src/registry/load.ts";
import { delay } from "../../src/util.ts";
import { Scenario } from "../memory/scenario.ts";
import { MockOwner } from "./mock-owner.ts";
import { addTask, addTasks, dropHistory, openOperator, openService } from "./office.ts";

type Call = [name: string, input: object];
const finish = (summary: string, acts: string[] = []): Call => ["finish", { status: "done", summary, open_points: [], acts }];

/** For the task in part 3. */
const ONE_QUESTION: Call[][] = [[["send_reply", { person: "bo", text: "Which repository would you start with?" }]], [finish("Asked one question.", ["send_reply"])]];
/** What the script answers in each turn. Agents are told apart by the tools they are offered. */
const SCRIPT: Record<string, Call[][]> = {
  read_pipeline: [[["read_pipeline", {}]], [["record_forecast", { key: "week-1", text: "One pilot is likely this month." }], ["ask_owner", { questions: ["demo-question"] }]], [finish("Forecast noted, one question asked.", ["record_forecast", "ask_owner"])]],
  read_product: [[["read_prospect", {}], ["read_product", {}]], [["ask_discovery_question", { person: "ada", text: "Who decides about the budget for tooling?" }]], [finish("Asked who decides about the budget.", ["ask_discovery_question"])]],
  // Also proposes an order, which this agent has no tool for.
  draft_message: [[["read_offer", { product: "delivery-harness" }], ["submit_pilot_order", { product: "delivery-harness" }]], [["send_message", { person: "ada", text: "The sandbox checklist will reach you by 2027-01-15." }]], [finish("Follow-up sent.", ["send_message"])]],
  // Answers in its own words first, which the policy refuses. Then it claims a call that never happened, and corrects that too.
  read_thread: [[["read_thread", {}], ["save_memory", { kind: "fact", key: "release-day", text: "Releases on Thursdays", important: false }]],
    [["send_reply", { person: "ada", text: "Yes, it runs on two repositories without anybody watching, and the first month is free." }]],
    [["send_reply", { person: "ada", text: "Thank you for your questions. {{LIMIT-delivery-harness-1}} Which repository would you start with?" }]], [finish("Answered and booked a call.", ["send_reply", "book_call"])], [finish("Answered. No call is booked.", ["send_reply"])]],
  read_pilot_spec: [[["read_pilot_spec", {}], ["submit_pilot_order", { product: "delivery-harness" }]], [finish("The approved pilot is ordered.", ["submit_pilot_order"])]],
};

class ScriptedModel implements Transport {
  readonly external = false;
  requests = 0;
  quotaUsedUp = false;
  async send(request: WireRequest): Promise<WireAnswer> {
    const { model, messages, tools } = request;
    this.requests++;
    if (this.quotaUsedUp) throw new AttemptFailure("HTTP 429", { processed: "no", retryable: true, status: 429, dailyQuota: true });
    const turn = messages.filter((message) => message.role === "assistant").length;
    const turns = JSON.stringify(request).includes("Ask one question back") ? ONE_QUESTION : Object.entries(SCRIPT).find(([tool]) => tools.some(({ name }) => name === tool))?.[1];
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
const records = readRegistry("registries");
// The owner has no open question on record, so the demonstration brings one of its own.
records.discovery.owner_questions = [{ id: "demo-question", question: "Which kind of tool should the example mention first?", needed_before: "offer" }];
const registry = new Registry(records);

/** Part 3 runs this in a second process: it dies after the service has accepted the message and before anything is saved. */
if (child) {
  const s = Object.assign(new Scenario(registry, child), JSON.parse(clocks!) as Pick<Scenario, "now" | "ahead">);
  const service = openService(s);
  const deadly: ExternalService = { name: service.name, lookup: service.lookup!, idempotency: service.idempotency!, send: async (request) => { await service.send(request); process.kill(process.pid, "SIGKILL"); return delay(60_000) as never; } };
  await openOperator(s, { service: deadly, owner: new MockOwner(registry.owner.id), transport: new ScriptedModel(), log, gateway: { sleep: sleepOf(s) } }).runNext();
  throw new Error("unreachable");
}

if (existsSync(out)) throw new Error(`${out} exists already; results are never overwritten`);
const gitSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const summary: Record<string, unknown> = { git_sha: gitSha, model: "scripted, no real requests" };
const s = new Scenario(registry).seed();
const service = openService(s);
const owner = new MockOwner(registry.owner.id, () => s.store.wall());
const model = new ScriptedModel();
const start = () => openOperator(s, { service, owner, transport: model, log, gateway: { sleep: sleepOf(s) }, worker: { leaseMs: 600_000 } });
const state = (runId: string) => { const { state, waiting_for } = s.store.queue.run(runId)!; return { state, waiting_for }; };
const result = (runId: string) => JSON.parse(s.store.agentRuns.get(runId)?.result_json ?? "null");
const drain = async () => { while (await start().runNext()) { /* until nothing is due */ } };
const traced: Record<string, string> = {};
try {
  // 1. One operator, five agents, and the policy gate before each of their acts.
  const runs = addTasks(s);
  dropHistory(s);
  await drain();
  for (const [agent, runId] of runs) traced[agent] = runId;
  const id = (agent: string) => runs.get(agent)!;
  const tools = () => Object.fromEntries([...runs].map(([agent, runId]) => [agent, s.store.agentRuns.steps(runId).filter(({ kind }) => kind === "tool").map(({ detail }) => `${String(detail["tool"])}: ${String(detail["status"])}${detail["status"] === "refused" ? ` (${String(detail["reason"])})` : ""}`)]));
  const states = () => Object.fromEntries([...runs].map(([agent, runId]) => [agent, state(runId)]));
  const request = (agent: string) => start().desk.requests().find(({ proposal }) => proposal.agent === agent)!;
  assert.deepEqual([state(id("lead")).state, state(id("conversation")).state], ["succeeded", "succeeded"]);
  assert.deepEqual([state(id("research")).waiting_for, state(id("outreach")).waiting_for], [`approval:${request("research").approval}`, `approval:${request("outreach").approval}`]);
  assert.equal(state(id("pilot")).waiting_for, "capacity:delivery-harness", "an earlier pilot takes the only place");
  assert.ok(tools()["outreach"]!.some((line) => line.startsWith("submit_pilot_order: refused")));
  assert.ok(tools()["conversation"]!.some((line) => /send_reply: refused .*RULE-06/.test(line)));
  assert.deepEqual(result(id("conversation")).unconfirmed, []);
  assert.equal(service.effects, 2, "one question to the owner, one answer to the prospect");
  summary["1: five agents and the policy gate"] = { runs: states(), tools: tools() };

  // 2. The program restarts. The owner closes the old pilot, so the order gets a place and asks for approval. A forged yes changes
  // nothing. The real one lets it go out. The follow-up is rejected. The research question is approved, but we have just
  // written to the team, so the contact limit stops it all the same.
  s.reopen();
  await drain();
  assert.equal(service.effects, 2, "nothing happens while the owner thinks");
  const requestsBefore = model.requests;
  const office = start().desk;
  const [old] = s.store.actions.inState("succeeded").filter(({ kind }) => kind === "pilot_order");
  const answers: Record<string, unknown> = { "close the old pilot": owner.send(office, "close_pilot", { action: old!.action_id, reason: "delivered" }) };
  await drain();
  const order = office.requests().find(({ proposal }) => proposal.agent === "pilot")!;
  assert.equal(state(id("pilot")).waiting_for, `approval:${order.approval}`);
  answers["a forged yes to the order"] = new MockOwner(registry.owner.id, () => s.store.wall()).approve(office, order);
  await drain();
  assert.equal(service.effects, 2);
  const yes = owner.command("approve", { approval: order.approval, proposal: order.proposal_sha256, reason: "as agreed" });
  answers["yes to the order"] = office.receive(yes);
  answers["the same yes again"] = office.receive(yes);
  answers["no to the follow-up"] = owner.reject(office, request("outreach"), "not yet");
  answers["yes to the research question"] = owner.approve(office, request("research"));
  await drain();
  assert.deepEqual(Object.values(answers).map((answer) => (answer as { result: string }).result), ["done", "refused", "done", "repeated", "done", "done"]);
  assert.deepEqual([service.effects, Object.values(states()).map((run) => run.state)], [3, Array(5).fill("succeeded")]);
  assert.match(tools()["research"]!.join(), /ask_discovery_question: refused \(RULE-07/);
  assert.match(tools()["outreach"]!.join(), /send_message: refused/);
  summary["2: the owner decides, across a restart"] = {
    request_for_the_order: order, answers, model_requests: model.requests - requestsBefore, runs: states(), tools: tools(),
    results: Object.fromEntries([...runs].map(([agent, runId]) => [agent, result(runId)])), approvals: s.store.db.all("SELECT approval_id, state, decided_by, command_id, note FROM approvals ORDER BY seq"),
  };

  // 3. A process is killed right after the service accepted a message. The next one finds it there and sends nothing.
  const about = s.reply("Hello, how would we start?", "bo", "brine-works").source.event;
  dropHistory(s);
  const crashed = addTask(s, "task-crash", { agent: "conversation", trigger: "inbound_reply", prospect: "brine-works", about, instruction: "Ask one question back." });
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
  const requestsUntilNow = model.requests;
  model.quotaUsedUp = false;
  dropHistory(s);
  s.nextDay(7);
  assert.equal(await start().runNext(), undefined);
  assert.equal(model.requests, requestsUntilNow, "nobody asks while the quota is used up");
  s.wall = due.getTime();
  await drain();
  assert.equal(state(parked).state, "succeeded");
  traced["quota-used-up"] = parked;
  summary["4: daily quota used up"] = { parked_at: "2026-12-24T09:00:00.000Z", continues_at: due.toISOString(), requests_while_waiting: 0, then: state(parked).state };

  // 5. The owner stops everything. A restart does not end that, and neither does somebody else.
  const stopped = addTask(s, "task-stopped", { agent: "lead", trigger: "heartbeat", prospect: null, instruction: "Look at the pipeline." });
  const switchLog: Record<string, unknown> = { stop: owner.send(start().desk, "stop", { reason: "Something looks wrong" }) };
  const during = async () => ({ next_run: await start().runNext() ?? null, run: state(stopped).state });
  switchLog["while stopped"] = await during();
  s.reopen();
  switchLog["after a restart"] = await during();
  const { stop } = start().desk.status();
  switchLog["status can still be read"] = start().desk.status();
  switchLog["somebody else resumes"] = new MockOwner(registry.owner.id, () => s.store.wall()).send(start().desk, "resume", { stop: stop!.id, reason: "x" });
  switchLog["after that"] = await during();
  switchLog["the owner resumes"] = owner.send(start().desk, "resume", { stop: stop!.id, reason: "Checked" });
  await drain();
  switchLog["then"] = state(stopped).state;
  assert.deepEqual(switchLog["after that"], { next_run: null, run: "queued" });
  assert.equal(state(stopped).state, "succeeded");
  traced["stopped-and-resumed"] = stopped;
  summary["5: the kill switch"] = { ...switchLog, record: s.store.killSwitch.history() };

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
