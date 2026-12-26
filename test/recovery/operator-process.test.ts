import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { evidenceDir, writeJson } from "../../src/ops/evidence.ts";
import { Store } from "../../src/store/store.ts";
import { delay } from "../../src/util.ts";
import { event, start, stop, TOKEN } from "../support/endpoint-bench.ts";
import { FakeRelay, relayItem } from "../support/fake-relay.ts";

// The real program (npm run operator) and the real command line of the owner, as processes, with a relay on this machine.

let dir: string;
let relay: FakeRelay;
let children: { process: ChildProcess; lines: string[] }[];
beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), "dma-operator-")); relay = new FakeRelay({ reofferMs: 1_000 }); children = []; await relay.start(); });
afterEach(async () => {
  for (const child of children) child.process.kill("SIGKILL");
  await relay.stop();
  rmSync(dir, { recursive: true, force: true });
});

const env = (change: Record<string, string> = {}) => ({ PATH: process.env["PATH"], DMA_STATE_DIR: dir, SIMHOURS_RELAY_KEY: relay.key, SIMHOURS_RELAY_URL: relay.url, ...change });
const until = async (done: () => boolean, what: string) => { for (const end = Date.now() + 60_000; !done() && Date.now() < end;) await delay(20); assert.ok(done(), `${what}: ${children.flatMap(({ lines }) => lines).join("")}`); };

async function operator(change: Record<string, string> = {}): Promise<{ process: ChildProcess; lines: string[] }> {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/serve.ts"], { env: env(change), stdio: ["ignore", "pipe", "pipe"] });
  const lines: string[] = [];
  child.stderr.on("data", (chunk: Buffer) => lines.push(chunk.toString()));
  child.stdout.on("data", (chunk: Buffer) => lines.push(chunk.toString()));
  const entry = { process: child, lines };
  children.push(entry);
  await until(() => lines.join("").includes("operator endpoint started") || child.exitCode !== null, "start");
  return entry;
}
function owner(...args: string[]): { status: number | null; answer: any; error: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "src/owner/cli.ts", ...args], { env: env(), encoding: "utf8" });
  return { status, answer: stdout.startsWith("{") || stdout.startsWith("[") ? JSON.parse(stdout) : stdout, error: stderr };
}
async function ask(kind: string, tool: string, args: Record<string, unknown> = {}) {
  const item = relayItem(kind, tool, args);
  relay.enqueue(item);
  await until(() => relay.repliesFor(item.message_id).length > 0, tool);
  return relay.repliesFor(item.message_id)[0]!.output!;
}

describe("the operator program", () => {
  it("passes a contract check over the relay, stops, and works again only after the owner has resumed it", async () => {
    const program = await operator();
    assert.equal((await ask("health", "describe"))["contract"], "operator");
    assert.deepEqual(await ask("call", "start_session", start()), { accepted: true });
    assert.equal((await ask("call", "deliver", event()))["status"], "deferred", "the program has no reader for real events yet");
    assert.deepEqual(await ask("call", "status"), { state: "idle" });
    assert.deepEqual(await ask("call", "stop", stop()), { stopped: true, open_actions: 0 });
    const { answer: status } = owner("status");
    assert.deepEqual([status.session.run, status.session.state, status.stop.reason, status.waiting_for], ["run-1", "stopped", "end of the exercise", { "reader:mail.received": 1 }]);
    assert.equal(owner("resume", "check", "done").answer.result, "done");
    assert.deepEqual(await ask("call", "status"), { state: "stopped" }, "the stopped session stays stopped");
    assert.deepEqual(await ask("call", "start_session", start("run-2")), { accepted: true });
    assert.deepEqual(await ask("call", "status"), { state: "idle" });

    program.process.kill("SIGTERM");
    await until(() => program.process.exitCode !== null, "orderly end");
    assert.equal(program.process.exitCode, 0);
    const log = program.lines.join("");
    for (const secret of [relay.key, TOKEN, ...["owner", "state"].map((name) => readFileSync(join(dir, `${name}.key`), "utf8"))]) assert.ok(!log.includes(secret), "a secret was logged");
    for (const name of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) continue;
      assert.equal(statSync(path).mode & 0o077, 0, `${name} can be read by others`);
      assert.ok(!readFileSync(path).includes(TOKEN), `${name} holds the token`);
    }
  });

  it("says whether it works, what it has used and what it could not read, and gives its evidence away", async () => {
    const down = owner("health");
    assert.deepEqual([down.status, down.answer.program.running, down.answer.ready_to_work], [1, false, false]);
    await operator();
    await until(() => owner("health").answer.relay?.connected === true || relay.polls > 0, "relay");
    assert.deepEqual(await ask("call", "start_session", start()), { accepted: true });
    await ask("call", "deliver", event("evt-1", { payload: { subject: "secret words", lines: [{ n: 1 }] } }));
    const { answer } = owner("health");
    assert.deepEqual([answer.program.running, answer.program.model, answer.kill_switch.on, answer.database.integrity, answer.database.schema], [true, "off", false, "ok", answer.database.newest_schema]);
    assert.match(answer.problems.join(), /may not ask the model/);
    await until(() => owner("events").answer.kinds[0]?.cannot_be_read === 1, "event waits");
    const events = owner("events").answer;
    assert.deepEqual(events.kinds.map(({ kind, n, cannot_be_read, forms }: any) => [kind, n, cannot_be_read, forms]), [["mail.received", 1, 1, [{ subject: "string", lines: [{ n: "number" }] }]]]);
    assert.ok(!children[0]!.lines.join("").includes("secret words"), "the log shows the form of an event and not its words");
    assert.deepEqual(owner("notices").answer.reported.filter(({ kind }: any) => kind === "unknown_event").length, 1);
    await until(() => owner("jobs").answer.some((job: any) => job.waiting_for === "reader:mail.received"), "waits for a reader");
    await until(() => /could not be listed/.test(children[0]!.lines.join("")), "the world of a test is not reached");
    assert.match(children[0]!.lines.join(""), /blocked a network connection to simhours|could not be listed[^\n]*fetch failed/);
    assert.equal(owner("usage").answer.provider.requests_today.sent, 0);
    assert.match(owner("activity").answer, /no agent has worked yet/);

    const target = join(dir, "..", `${basename(dir)}-export`);
    const cli = (...args: string[]) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "src/ops/export-cli.ts", ...args], { env: env(), encoding: "utf8" });
    try {
      assert.equal(cli(target).status, 0);
      const manifest = JSON.parse(readFileSync(join(target, "manifest.json"), "utf8"));
      for (const file of ["summary.json", "steps.jsonl", "conversations.jsonl", "events.jsonl", "event-forms.json", "owner.json", "deliveries.json", "memory/at-export/business/general.md"]) assert.ok(file in manifest.files, file);
      assert.equal(JSON.parse(readFileSync(join(target, "events.jsonl"), "utf8")).payload.subject, "secret words");
      assert.equal(JSON.parse(readFileSync(join(target, "summary.json"), "utf8")).session.run_id, "run-1");
      for (const file of Object.keys(manifest.files)) assert.ok(!readFileSync(join(target, file), "utf8").includes(TOKEN), file);
      assert.match(cli(target).stderr, /never overwritten/);
      // The next session empties the business. What was kept of this one can still be exported.
      await ask("call", "start_session", start("run-2"));
      const [kept] = readdirSync(join(dir, "sessions"));
      assert.equal(cli(join(target, "earlier"), kept!).status, 0);
      assert.equal(JSON.parse(readFileSync(join(target, "earlier", "summary.json"), "utf8")).session.run_id, "run-1");
    } finally { rmSync(target, { recursive: true, force: true }); }
  });

  it("only records in capture mode: every call as it came, and no agent, plan, act or model request, although nothing is stopped", async () => {
    const days = async () => {
      await ask("call", "start_session", start("run-1", { world: { ...start().world, extra_field: "kept" }, products: [{ sku: "p-1" }] }));
      for (const day of ["04", "05", "11"]) await ask("call", "deliver", event(`tick-${day}`, { kind: "tick", virtual_now: `2027-01-${day}T12:00:00Z`, payload: { note: "a new day" } }));
      await ask("call", "deliver", event("evt-1", { virtual_now: "2027-01-11T12:00:00Z", payload: { subject: "invented words", api_token: "inner-secret-0001" } }));
      await delay(1_500);
    };
    const work = () => { const store = new Store(join(dir, "operator.db")); try { return ["agent_runs", "action_ledger", "approvals", "model_calls", "schedule_state"].map((table) => store.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n); } finally { store.close(); } };
    const program = await operator({ DMA_OPERATOR_CAPTURE: "on" });
    await days();
    assert.deepEqual(work(), [0, 0, 0, 0, 0]);
    assert.deepEqual(await ask("call", "status"), { state: "idle" }, "Sim Hours would wait for work that nobody does");
    // The sign of life is written every ten seconds, and the first one before the relay is reached.
    let seen = owner("health");
    assert.deepEqual(seen.answer.problems.filter((problem: string) => !problem.startsWith("no connection to the relay")), []);
    for (const end = Date.now() + 15_000; seen.status !== 0 && Date.now() < end; seen = owner("health")) await delay(500);
    const { status, answer } = seen;
    assert.deepEqual([status, answer.ready_to_work, answer.only_records, answer.program.model], [0, false, { ready: true, tells_sim_hours: "idle" }, "off"]);
    const events = owner("events").answer;
    assert.deepEqual(events.kinds.map(({ kind, n, cannot_be_read, not_looked_at_yet }: any) => [kind, n, cannot_be_read, not_looked_at_yet]), [["mail.received", 1, 0, 1]]);
    const text = readFileSync(events.every_call, "utf8");
    const calls = text.trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(calls.map(({ tool }) => tool), ["start_session", "deliver", "deliver", "deliver", "deliver", "status"]);
    assert.deepEqual([calls[0].arguments.world.extra_field, calls[0].arguments.products, calls[1].arguments.payload, calls[4].arguments.payload], ["kept", [{ sku: "p-1" }], { note: "a new day" }, { subject: "invented words", api_token: "[REDACTED]" }]);
    assert.equal(calls[4].answer.status, "deferred");
    for (const secret of [TOKEN, "inner-secret-0001", relay.key]) assert.ok(!text.includes(secret), "a secret stands in the record");
    assert.ok(!program.lines.join("").includes("invented words"));
    await ask("call", "stop", stop("stop-1", { virtual_now: "2027-01-12T12:00:00Z" }));
    assert.equal(owner("health").answer.only_records.tells_sim_hours, "stopped, because the kill switch is on");
    program.process.kill("SIGTERM");
    await until(() => program.process.exitCode !== null, "orderly end, also while the tools of the world are still asked for");
  });

  it("reads nothing for a tool that changes something, and nothing once the session is over", async () => {
    const read = (...args: string[]) => { const { status, stderr } = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "src/world/read-cli.ts", ...args], { env: env(), encoding: "utf8" }); return [status, /"message":"([^"]*)"/.exec(stderr)?.[1]]; };
    await operator({ DMA_OPERATOR_CAPTURE: "on" });
    for (const args of [["world_channel_send"], ["--wait", "policy_list", "ask_person"]]) assert.deepEqual(read(...args), [1, `${args.at(-1)} is not on the list of tools that only read`]);
    // It waits for the session and for the list of its tools. The list is empty here, so nothing is asked of Sim Hours.
    const waiting = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/world/read-cli.ts", "--wait", "policy_list"], { env: env(), stdio: ["ignore", "ignore", "pipe"] });
    const lines: string[] = [];
    waiting.stderr.on("data", (chunk: Buffer) => lines.push(chunk.toString()));
    children.push({ process: waiting, lines });
    await until(() => lines.join("").includes("waiting for the next session"), "it waits");
    await ask("call", "start_session", start());
    assert.deepEqual(read("policy_list"), [1, "the tools of this world have not been recorded yet"]);
    assert.equal(waiting.exitCode, null);
    writeJson(join(evidenceDir(dir, "run-1"), "world-tools.json"), { tools: [] });
    await until(() => waiting.exitCode !== null, "it goes on");
    assert.match(lines.join(""), /the world of this session has no tool policy_list/);
    await ask("call", "stop", stop());
    assert.equal(read("policy_list")[0], 1);
  });

  it("would plan and work in the same session without capture mode", async () => {
    await operator();
    await ask("call", "start_session", start());
    await ask("call", "deliver", event("tick-1", { kind: "tick", virtual_now: "2027-01-11T12:00:00Z", payload: {} }));
    const planned = () => { const store = new Store(join(dir, "operator.db")); try { return store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM agent_runs")!.n; } finally { store.close(); } };
    await until(() => planned() > 0, "an agent starts");
  });

  it("asks a model only when the owner has switched it on and there is a key", () => {
    const serve = (change: Record<string, string>) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "src/serve.ts"], { env: env(change), encoding: "utf8" });
    assert.match(serve({ DMA_OPERATOR_MODEL: "on" }).stderr, /DMA_MODEL_API_KEY must hold/);
    assert.match(serve({ DMA_OPERATOR_MODEL: "on", DMA_MODEL_API_KEY: "invented-key-0001", DMA_OPERATOR_CAPTURE: "on" }).stderr, /asks no model/);
    assert.match(serve({ DMA_OPERATOR_CAPTURE: "true" }).stderr, /must be \\"on\\" or \\"off\\"/);
    assert.match(serve({ DMA_OPERATOR_MODEL: "yes", DMA_MODEL_API_KEY: "invented-key-0001" }).stderr, /must be \\"on\\" or \\"off\\"/);
  });

  it("killed right after it acknowledged an event, answers it after the restart and stores it once", async () => {
    const first = await operator();
    await ask("call", "start_session", start());
    const item = relayItem("call", "deliver", event());
    relay.onAck = () => { first.process.kill("SIGKILL"); };
    relay.enqueue(item);
    await until(() => first.process.signalCode === "SIGKILL", "kill");
    relay.onAck = undefined;
    assert.equal(relay.repliesFor(item.message_id).length, 0);
    await operator();
    await until(() => relay.repliesFor(item.message_id).length > 0, "answer after the restart");
    assert.equal(relay.repliesFor(item.message_id)[0]!.output!["event_id"], "evt-1");
    assert.equal((await ask("call", "deliver", event()))["status"], "deferred");
    const store = new Store(join(dir, "operator.db"));
    assert.equal(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM inbound_events WHERE source = 'simhours'")!.n, 1);
    store.close();
  });

  it("runs once for each state folder, and does not start without a key", async () => {
    const first = await operator();
    const second = await operator();
    await until(() => second.process.exitCode !== null, "second");
    assert.equal(second.process.exitCode, 1);
    assert.match(second.lines.join(""), /already running/);
    assert.equal(first.process.exitCode, null);
    const { status, stderr } = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "src/serve.ts"], { env: env({ SIMHOURS_RELAY_KEY: "" }), encoding: "utf8" });
    assert.equal(status, 1);
    assert.match(stderr, /SIMHOURS_RELAY_KEY must hold/);
  });
});

describe("the owner's command line", () => {
  it("says what it can do and refuses what it does not understand", () => {
    assert.match(owner().answer, /approve <approval>/);
    for (const [args, message] of [[["dance"], /unknown command/], [["resume"], /no stop is in force/], [["approve", "x"], /no request x/], [["look-up", "x"], /no service here knows/], [["lift-opt-out", "x"], /name the person/]] as const) {
      const { status, error } = owner(...args);
      assert.equal(status, 1);
      assert.match(error, message);
    }
    const settle = owner("settle", "x", "perhaps");
    assert.deepEqual([settle.status, settle.answer.result], [1, "refused"]);
  });

  it("stops and resumes, also while no session is open", () => {
    assert.equal(owner("stop", "lunch").answer.result, "done");
    const { answer } = owner("status");
    assert.deepEqual([answer.session, answer.stop.reason, answer.stop.set_by], [null, "lunch", JSON.parse(readFileSync("registries/owner.json", "utf8")).id]);
    assert.equal(owner("resume").answer.result, "done");
    assert.equal(owner("status").answer.stop, null);
  });

  it("completes an order of the review queue: the document, the report, the release", () => {
    const store = new Store(join(dir, "operator.db"));
    store.db.tx(() => store.reviews.add("act_1", "invented-team", { customer: "invented-team", product: "spec-readiness-audit", version: "1.0.0", price: { currency: "USD", amount: 1 }, work: "the invented API", agreed_on: "2027-01-04", requirements: [] }));
    store.close();
    const file = join(dir, "api.json");
    writeFileSync(file, readFileSync("demo/openapi-audit/sample-openapi.json"));
    assert.equal(owner("deliveries").answer.reviews[0].state, "needs_documents");
    assert.match(owner("release", "act_1").error, /there is no report/);
    assert.match(owner("document", "act_1").error, /name the file/);
    assert.equal(owner("document", "act_1", file).answer.result, "done");
    assert.match(owner("report", "act_1").answer, /^# OpenAPI specification readiness audit for invented-team/);
    assert.equal(owner("release", "act_1", "read").answer.result, "done");
    assert.equal(owner("deliveries").answer.reviews[0].state, "delivered");
    assert.deepEqual([owner("decline", "act_1").answer.result, owner("continue", "nothing").answer.result], ["refused", "refused"]);
  });
});
