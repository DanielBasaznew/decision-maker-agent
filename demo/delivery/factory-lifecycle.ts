// The first product with the real Week 2 harness: from a customer's message to a running product, and an order whose build fails. It copies the
// committed state of that repository into a temporary folder and starts it there as it is: its front door, orders, worker, discovery, molds,
// coding agent in its sandbox, tests, examiner, release gate, deployment and status. SIMULATED are the customers, the owner's decisions, the
// world that Sim Hours would provide (that repository's own test world) and every answer of a model (factory-script.ts). Nothing leaves this
// machine. Not part of npm run check, because it needs the other repository.
// Usage: node demo/delivery/factory-lifecycle.ts <path of verified-delivery-harness> <new folder>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ServiceRequest } from "../../src/actions/service.ts";
import { FactoryChannel, type FactoryAccess } from "../../src/delivery/factory.ts";
import { signedHeaders, signingKey } from "../../src/endpoint/signature.ts";
import { Logger } from "../../src/log.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import type { ActionRow } from "../../src/store/actions.ts";
import { answer, decision, line, type Line } from "../sales/story.ts";
import { CATALOG, FactoryScript } from "./factory-script.ts";
import { DeliveryHouse } from "./house.ts";
import { FIRST_ORDER, NEXT_IN_LINE, P1, ScriptedDeliveryModel } from "./story.ts";
import { SECRET } from "./stand-in-harness.ts";

const [folder, out] = process.argv.slice(2);
if (!folder || !out) throw new Error("name the folder of the Week 2 repository and a new folder for the results");
if (existsSync(out)) throw new Error(`${out} exists already; results are never overwritten`);
installOfflineGuard();
const week2 = resolve(folder);
const git = (at: string, ...args: string[]) => execFileSync("git", ["-C", at, ...args], { encoding: "utf8" }).trim();
const [week2Sha, week2Before] = [git(week2, "rev-parse", "HEAD"), git(week2, "status", "--porcelain")];

// ---- The real harness, on a copy -----------------------------------------------------------------

const dir = mkdtempSync(join(tmpdir(), "dma-factory-"));
const copy = join(dir, "verified-delivery-harness");
execFileSync("git", ["clone", "--quiet", "--no-hardlinks", week2, copy]);
assert.equal(git(copy, "rev-parse", "HEAD"), week2Sha);
symlinkSync(join(week2, "node_modules"), join(copy, "node_modules"));
const load = (file: string): Promise<any> => import(join(copy, file));
const [{ createHarness }, { loadConfig }, { AgentGateway }, { FakeWorld }, { VET }, { scriptedModel }, { readDataBlocks }, { bwrapAvailable }] = await Promise.all(
  ["src/harness.ts", "src/config.ts", "test/agent-gateway.ts", "test/fake-world.ts", "test/business-scenarios.ts", "test/scripted-model.ts", "src/discovery/untrusted.ts", "src/builder/sandbox.ts"].map(load));
assert.ok(bwrapAvailable(), "bubblewrap is needed: without it the coding agent would run outside its sandbox");
const models = new AgentGateway();
const script = new FactoryScript(copy, { scriptedModel, readDataBlocks, VET });
models.script = script.answer;
const world = new FakeWorld({ scenario: VET });
const logs: string[] = [];
let harness: any;
let port = 0;
async function startHarness(): Promise<void> {
  const config = loadConfig({
    PATH: process.env["PATH"], HARNESS_TRANSPORT: "https", HOST: "127.0.0.1", PORT: String(port), SIMHOURS_SIGNING_SECRET: SECRET, HARNESS_STATE_KEY: "invented-state-key-of-a-temporary-harness", HARNESS_DATA_DIR: join(dir, "data"), HARNESS_WORKDIR: join(dir, "work"),
    HARNESS_WORKER_POLL_MS: "50", HARNESS_JOB_BACKOFF_MS: "50", HARNESS_DRAIN_MS: "100", HARNESS_WORLD_SERVICE_FAMILIES: "pets_,calendar_", HARNESS_REPORT_RELEASES: "1",
    // The test world has three questions to answer, and a real order needs at least 24. Everything else that decides about a release is as it is.
    HARNESS_DISCOVERY_MIN_QUESTIONS: "0", HARNESS_DISCOVERY_MIN_QUESTION_PERCENT: "0",
    SIMHOURS_MODEL_OPENAI_BASE_URL: models.openaiBase, SIMHOURS_MODEL_ANTHROPIC_BASE_URL: models.anthropicBase, SIMHOURS_MODEL_API_KEY: models.key, SIMHOURS_BUDGET_USD: "1", HARNESS_MODEL_CATALOG: JSON.stringify(CATALOG),
  });
  harness = createHarness(config, { logSink: (entry: string) => logs.push(entry), worldDestination: world.destination() });
  port = await harness.start();
}

/** Between the two, so that an answer can be lost although the order has arrived. */
let loseAnswers = 0;
const calls: Record<string, number> = {};
const between = createServer(async (incoming, response) => {
  const body = await buffer(incoming);
  const tool = JSON.parse(body.toString()).params?.name as string;
  calls[tool] = (calls[tool] ?? 0) + 1;
  const onward = httpRequest({ host: "127.0.0.1", port, path: incoming.url, method: incoming.method, headers: { ...incoming.headers, host: `127.0.0.1:${port}` } }, async (real) => {
    const reply = await buffer(real);
    if (tool === "submit_order" && loseAnswers > 0) { loseAnswers--; incoming.socket.destroy(); return; }
    response.writeHead(real.statusCode!, real.headers).end(reply);
  });
  onward.on("error", () => incoming.socket.destroy());
  onward.end(body);
});

const model = new ScriptedDeliveryModel([line("v3", "kestrel-works", "ada", "Good talk. We accept the offer as stated. The pilot should cover our appointment tool.", [decision("accepted", P1, "We accept the offer as stated.", "our appointment tool")], [answer("{{SAY-accepted}}")])]);
const house: DeliveryHouse = new DeliveryHouse(loadRegistry("registries"), { transport: model, log: new Logger(() => {}), gateway: { sleep: async (ms) => { house.s.ahead += ms; } } });
const { s, owner } = house;
// The harness checks the age of a signature with the clock of this computer, so ours has to be the same one.
house.signs = () => new Date();
house.access = (): FactoryAccess => ({ url: `http://127.0.0.1:${(between.address() as AddressInfo).port}`, signingSecret: SECRET, world: { mcp_url: world.url, factory_token: world.factoryToken, app_token: world.appToken, expires_at: new Date(Date.now() + 6 * 3_600_000).toISOString() } });

// ---- Our side ------------------------------------------------------------------------------------

const desk = () => house.operator().desk;
async function messagesGoOut(): Promise<void> {
  for (let open = desk().requests(); (open = open.filter(({ proposal }) => proposal.kind !== "pilot_order")).length > 0; open = desk().requests()) {
    for (const entry of open) assert.equal(owner.approve(desk(), entry).result, "done");
    await house.work();
  }
}
async function hears({ id, prospect, person, text }: Line): Promise<void> {
  s.now += 600_000;
  house.message(id, { prospect, person, text });
  await house.work();
  await messagesGoOut();
}
const minutes = async (n: number) => { s.ahead += n * 60_000; await house.work(); await messagesGoOut(); };
const days = async (n: number) => { s.nextDay(n); await house.work(); await messagesGoOut(); };
const order = (prospect: string) => s.store.db.all<ActionRow>("SELECT * FROM action_ledger WHERE kind = 'pilot_order' AND scope = ?", prospect)[0]!;
const asked = (prospect: string) => desk().requests().find(({ proposal }) => proposal.kind === "pilot_order" && proposal.scope === prospect)!;
const history = (prospect: string) => s.store.deliveries.history(order(prospect).action_id).map(({ state, stage }) => (stage === null || stage === state ? state : `${state} (${stage})`));
const lastWords = (prospect: string) => s.memory.thread(prospect).filter(({ direction }) => direction !== "received").at(-1)!.text;
const theirs = (id: string) => harness.repos.orders.get(id) as { state: string; stage: string; note: string; product_id: string };
const count = (table: string) => harness.db.get(`SELECT COUNT(*) AS n FROM ${table}`).n as number;
const until = async (what: string, done: () => boolean) => {
  for (const end = Date.now() + 120_000; !done(); await new Promise((next) => setTimeout(next, 100))) if (Date.now() > end) throw new Error(`waited two minutes for: ${what}\n${logs.slice(-15).join("\n")}`);
};
/** Asks for the status while the harness works, as the scheduler does, until the order is over. */
async function follow(prospect: string): Promise<void> {
  const id = order(prospect).action_id;
  for (let seen = ""; !["live", "failed"].includes(seen);) {
    await until("the next stage", () => `${theirs(id).state}` !== seen);
    seen = theirs(id).state;
    await days(1);
  }
  await days(4);
}
/** One request to the finished product, as Sim Hours would send it: through the front door of the harness. */
async function useProduct(product: string, kind: string, payload: unknown): Promise<{ status: string; summary: string }> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "deliver", arguments: { product_id: product, request_id: `use-${kind}`, kind, virtual_now: "2027-03-01T09:00:00Z", payload } } });
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST", body, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...signedHeaders(signingKey(SECRET), body, new Date(), `use-${kind}`) } });
  const text = await response.text();
  return JSON.parse(text.startsWith("{") ? text : /^data: (.*)$/m.exec(text)![1]!).result.structuredContent;
}

const [FIRST, SECOND] = ["kestrel-works", "juniper-grid"];
const summary: Record<string, unknown> = {};
try {
  await Promise.all([models.start(), world.start(), new Promise<void>((done) => between.listen(0, "127.0.0.1", done))]);
  await startHarness();
  house.receive();
  await house.work();
  await messagesGoOut();
  await days(1);

  // 1. Qualified, offered, accepted. Then the owner sees exactly the order that goes out.
  for (const message of [...FIRST_ORDER.slice(0, 2), { id: "v3", prospect: FIRST, person: "ada", text: "Good talk. We accept the offer as stated. The pilot should cover our appointment tool." }]) await hears(message as Line);
  const first = asked(FIRST);
  assert.deepEqual([first.proposal.service, count("orders")], ["factory-contract-v1", 0], "nothing is ordered before the owner has decided");
  summary["1: the order that the owner approves"] = { proposal_sha256: first.proposal_sha256, order: first.proposal.payload, orders_at_the_harness_before: 0 };

  // 2. The real harness takes the order, and its answer is lost. We ask, and send nothing again.
  loseAnswers = 1;
  assert.equal(owner.approve(desk(), first).result, "done");
  await house.work();
  const unclear = order(FIRST).state;
  await minutes(1);
  const id = order(FIRST).action_id;
  const cleared = { when_the_answer_was_lost: unclear, after_asking: order(FIRST).state, times_sent: calls["submit_order"], orders_at_the_harness: count("orders") };
  assert.deepEqual(cleared, { when_the_answer_was_lost: "uncertain", after_asking: "succeeded", times_sent: 1, orders_at_the_harness: 1 });
  summary["2: a lost answer"] = cleared;

  // 3. The same order once more, as a late copy: the harness knows it.
  const channel = new FactoryChannel({ access: house.access, clock: s.store.clock, wall: () => new Date() });
  const copyOf: ServiceRequest = { idempotencyKey: id, kind: "pilot_order", payload: JSON.parse(order(FIRST).payload_json), signal: AbortSignal.timeout(10_000) };
  await channel.send(copyOf);
  const repeated = { orders_at_the_harness: count("orders"), jobs: count("jobs"), products: count("products") };
  assert.deepEqual(repeated, { orders_at_the_harness: 1, jobs: 1, products: 1 });
  summary["3: the same order again"] = repeated;

  // 4. The harness is stopped in the middle of the build and started again on the same data.
  await until("the build", () => theirs(id).state === "building");
  await harness.stop();
  await days(1);
  const away = history(FIRST).at(-1);
  await startHarness();
  await follow(FIRST);
  assert.deepEqual([theirs(id).state, history(FIRST).at(-1), /delivered/.test(lastWords(FIRST))], ["live", "delivered (live)", true], theirs(id).note);
  const stages = harness.db.all("SELECT stage, step_key, state FROM stage_runs WHERE order_id = ? ORDER BY rowid", id).map((row: any) => `${row.stage} ${row.step_key}: ${row.state}`);
  summary["4: built, with a restart of the harness in between"] = { our_last_status_while_it_was_away: away, our_history: history(FIRST), last_message_to_the_customer: lastWords(FIRST), stages_of_the_harness: stages, note: theirs(id).note };

  // 5. The product runs, and answers.
  const used = [await useProduct(theirs(id).product_id, "appointment.request", { owner_phone: "555-0101", pet_name: "Rex", type: "checkup", date: "2027-03-02" }), await useProduct(theirs(id).product_id, "appointment.cancel", { starts_at: "2027-03-01T20:00:00Z" })];
  assert.ok(used.every(({ status }) => status === "handled") && /15\.00/.test(used[1]!.summary), JSON.stringify(used));
  summary["5: the product in use"] = used;

  // 6. The next customer. The coding agent writes code that fails its tests, and the repair does too.
  assert.equal(owner.send(desk(), "close_pilot", { action: id, reason: "Delivered and accepted." }).result, "done");
  await house.work();
  script.broken = true;
  for (const message of NEXT_IN_LINE) await hears(message);
  assert.equal(owner.approve(desk(), asked(SECOND)).result, "done");
  await house.work();
  await follow(SECOND);
  const second = order(SECOND).action_id;
  const notice = s.store.notices.all().filter(({ prospect }) => prospect === SECOND).at(-1)?.text ?? null;
  assert.deepEqual([theirs(second).state, history(SECOND).at(-1)?.startsWith("failed"), /problem/.test(lastWords(SECOND)), harness.repos.releases.live?.(theirs(second).product_id)], ["failed", true, true, undefined]);
  summary["6: a build that fails"] = { our_history: history(SECOND), note_of_the_harness: theirs(second).note, told_the_owner: notice, last_message_to_the_customer: lastWords(SECOND) };

  const secrets = [SECRET, models.key, world.factoryToken, world.appToken];
  const everything = [...logs, JSON.stringify(s.store.db.all("SELECT * FROM action_ledger")), JSON.stringify(s.store.db.all("SELECT * FROM trace_steps")), JSON.stringify(summary)].join("\n");
  assert.ok(secrets.every((secret) => !everything.includes(secret)), "a secret reached a log, the ledger or a trace");
  assert.deepEqual([git(week2, "rev-parse", "HEAD"), git(week2, "status", "--porcelain")], [week2Sha, week2Before], "the Week 2 repository changed");
  const report = {
    our_git_sha: git(".", "rev-parse", "HEAD"), week2_git_sha: week2Sha, week2_repository_changed: false,
    real: ["our operator, its rules, the owner's approval of the exact order, the ledger and the adapter", "the signed front door of the harness, its order service, database, worker, checkpoints and recovery", "its discovery, molds, product repository, Pi in a bubblewrap sandbox, the tests of the product, the examiner, the release gate, the deployment, order_status and deliver"],
    simulated: ["the customers and the owner", "every answer of our model and of the models of the harness, including the code that Pi writes", "the world of Sim Hours: its people, its services and its record of finished builds"],
    settings_that_differ_from_a_real_order: ["no minimum number of discovery questions, because the test world has only three to answer"],
    ...summary, totals: { orders: count("orders"), releases: count("releases"), calls_from_us: calls, answers_of_the_script_for_the_harness: script.tasks, scripted_requests_of_our_agents: model.requests, paid_usd: 0 },
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "summary.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  await harness?.stop();
  await Promise.all([models.stop(), world.stop()]);
  between.closeAllConnections();
  between.close();
  house.close();
  rmSync(dir, { recursive: true, force: true });
}
