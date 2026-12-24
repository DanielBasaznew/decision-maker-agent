// Both ways to deliver, offline: from the first message to the delivered order, with a rejected order, a full house, repeats, a lost answer and
// a killed process. The market and the owner are invented, a script stands in for the model, and a stand-in on this machine for the Week 2
// harness. Usage: npm run demo:delivery -- <new folder>. It writes a summary and the pilot agent's traces, and fails when a result is not the
// expected one.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { byName } from "../../src/delivery/channel.ts";
import { FactoryChannel } from "../../src/delivery/factory.ts";
import { OwnerReviewChannel } from "../../src/delivery/owner-review.ts";
import { wakeLead } from "../../src/discovery/intake.ts";
import { exportTrace } from "../../src/executor/trace.ts";
import { Logger } from "../../src/log.ts";
import type { OpenRequest } from "../../src/owner/desk.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { Sales } from "../../src/sales/sales.ts";
import type { ActionRow } from "../../src/store/actions.ts";
import { coreTools } from "../../src/tools/core.ts";
import { pilotTools } from "../../src/tools/pilot.ts";
import { salesTools } from "../../src/tools/sales.ts";
import { House } from "../discovery/setup.ts";
import type { Line } from "../sales/story.ts";
import type { Interrupted } from "./interrupted.ts";
import { StandInHarness } from "./stand-in-harness.ts";
import { AUDIT, FIRST_ORDER, NEXT_IN_LINE, P1, P2, ScriptedDeliveryModel, TURNED_DOWN } from "./story.ts";

const [out] = process.argv.slice(2);
if (!out) throw new Error("name a new folder for the results");
if (existsSync(out)) throw new Error(`${out} exists already; results are never overwritten`);
installOfflineGuard();
const gitSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const model = new ScriptedDeliveryModel();

class DeliveryHouse extends House {
  readonly harness = new StandInHarness(() => this.s.store.wall());
  override operator() {
    const { s: { store }, service } = this;
    const services = { mail: service, calendar: service, approvals: service };
    const channels = byName(new FactoryChannel({ access: () => this.harness.access, clock: store.clock, wall: store.wall }), new OwnerReviewChannel(store));
    return super.operator({ tools: [...coreTools(services), ...salesTools(services), ...pilotTools(services, channels)], sandbox: [service.name, ...Object.keys(channels)], channels });
  }
}
const house: DeliveryHouse = new DeliveryHouse(loadRegistry("registries"), { transport: model, log: new Logger(() => {}), gateway: { sleep: async (ms) => { house.s.ahead += ms; } } });
const { s, owner, harness } = house;
const summary: Record<string, unknown> = {};

const desk = () => house.operator().desk;
/** The stand-in owner says yes to every message and leaves the orders for the story. */
async function messagesGoOut(): Promise<void> {
  for (let open = desk().requests(); (open = open.filter(({ proposal }) => proposal.kind !== "pilot_order")).length > 0; open = desk().requests()) {
    for (const request of open) assert.equal(owner.approve(desk(), request).result, "done");
    await house.work();
  }
}
async function hears({ id, prospect, person, text }: Line): Promise<void> {
  s.now += 600_000;
  house.message(id, { prospect, person, text });
  await house.work();
  await messagesGoOut();
}
const days = async (n: number) => { s.nextDay(n); await house.work(); await messagesGoOut(); };
const minutes = async (n: number) => { s.ahead += n * 60_000; await house.work(); await messagesGoOut(); };
const orders = (prospect: string) => s.store.db.all<ActionRow>("SELECT * FROM action_ledger WHERE kind = 'pilot_order' AND scope = ?", prospect);
const order = (prospect: string) => orders(prospect)[0]!;
const asked = (prospect: string): OpenRequest => desk().requests().find(({ proposal }) => proposal.kind === "pilot_order" && proposal.scope === prospect)!;
const accepted = (prospect: string) => new Sales(s.memory).accepted().find((entry) => entry.prospect === prospect)!;
const history = (prospect: string) => s.store.deliveries.history(order(prospect).action_id).map(({ state, stage }) => (stage === null || stage === state ? state : `${state} (${stage})`));
const lastWords = (prospect: string) => s.memory.thread(prospect).filter(({ direction }) => direction !== "received").at(-1)!.text;
const FIRST_TEAM = "kestrel-works";

try {
  await harness.start();
  house.optOut();
  house.receive();
  await house.work();
  for (const round of ["round-2", "round-3", "round-4"]) { wakeLead(s.store, s.registry, "heartbeat", round); await house.work(); }
  await messagesGoOut();
  await days(1);

  // 1. The first product: a yes becomes an order that the owner sees with the customer's own words.
  for (const message of FIRST_ORDER) await hears(message);
  const first = asked(FIRST_TEAM);
  assert.deepEqual([first.proposal.service, orders(FIRST_TEAM), harness.submissions], ["factory-contract-v1", [], 0]);
  summary["1: what the owner is asked"] = { order: first.proposal.payload, their_message: first.their_message, reasons: first.reasons };

  // 2. The owner approves, and the process that places the order is killed when the harness has it.
  const yes = owner.command("approve", { approval: first.approval, proposal: first.proposal_sha256, reason: "Go ahead." });
  assert.equal(desk().receive(yes).result, "done");
  const settings: Interrupted = { path: s.path, now: s.now, ahead: s.ahead, ownerKey: owner.key, access: harness.access };
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "interrupted.ts"), JSON.stringify(settings)], { stdio: ["ignore", "inherit", "inherit"] });
  harness.onOrder = () => { child.kill("SIGKILL"); };
  const [, signal] = await once(child, "exit") as [number | null, string | null];
  harness.onOrder = () => {};
  const afterKill = { signal, our_record: order(FIRST_TEAM).state, orders_at_the_harness: harness.orders.size };
  assert.deepEqual(afterKill, { signal: "SIGKILL", our_record: "in_progress", orders_at_the_harness: 1 });
  await minutes(2);
  const afterRestart = { our_record: order(FIRST_TEAM).state, orders_at_the_harness: harness.orders.size, times_sent: harness.submissions };
  assert.deepEqual(afterRestart, { our_record: "succeeded", orders_at_the_harness: 1, times_sent: 1 });
  summary["2: killed while ordering"] = { after_the_kill: afterKill, after_the_restart: afterRestart };

  // 3. Everything again: the approval, the customer's message, another yes, a restart. Nothing is ordered twice.
  assert.equal(desk().receive(yes).result, "repeated");
  const last = FIRST_ORDER.at(-1)!;
  house.message(last.id, last);
  await hears({ ...last, id: "k4" });
  s.reopen();
  await house.work();
  await messagesGoOut();
  const repeated = { orders_on_record: orders(FIRST_TEAM).length, times_sent: harness.submissions, open_requests: desk().requests().length };
  assert.deepEqual(repeated, { orders_on_record: 1, times_sent: 1, open_requests: 0 });
  summary["3: after every repeat"] = repeated;

  // 4. The next team accepts while the only place is taken. The owner is told, and is not asked for something that cannot happen.
  for (const message of NEXT_IN_LINE) await hears(message);
  assert.equal(accepted("juniper-grid").ready, true);
  const waiting = desk().status().waiting_for;
  assert.deepEqual([asked("juniper-grid"), waiting[`capacity:${P1}`], orders("juniper-grid")], [undefined, 1, []]);
  summary["4: no free place"] = { waiting_for: waiting, orders: 0 };

  // 5. The second product. The yes is complete only when the customer has answered what we need to know.
  await hears(AUDIT[0]!);
  await hears(AUDIT[1]!);
  const { missing } = accepted("marlow-freight");
  assert.ok(missing.length === 2 && asked("marlow-freight") === undefined && /advisory report/.test(lastWords("marlow-freight")));
  await hears(AUDIT[2]!);
  assert.deepEqual([asked("marlow-freight").proposal.service, accepted("marlow-freight").missing], ["manual-owner-review", []]);
  owner.approve(desk(), asked("marlow-freight"));
  await house.work();
  await messagesGoOut();
  assert.equal(history("marlow-freight").at(-1), "needs_documents");
  const audit = order("marlow-freight").action_id;
  await hears(AUDIT[3]!);
  const document = JSON.parse(readFileSync(new URL("../openapi-audit/sample-openapi.json", import.meta.url), "utf8")) as unknown;
  assert.equal(owner.send(desk(), "add_document", { order: audit, name: "carrier-api.json", document }).result, "done");
  await house.work();
  assert.equal(history("marlow-freight").at(-1), "owner_review");
  const review = desk().deliveries().reviews[0]!;
  assert.equal(owner.send(desk(), "release_report", { order: audit, report: "0".repeat(64), reason: "Not read." }).result, "refused");
  assert.equal(owner.send(desk(), "release_report", { order: audit, report: review.report_sha256!, reason: "Read, and correct." }).result, "done");
  await days(4);
  assert.deepEqual([history("marlow-freight").at(-1), /delivered/.test(lastWords("marlow-freight"))], ["delivered", true]);
  summary["5: the audit"] = { missing_at_the_yes: missing, history: history("marlow-freight"), report_sha256: review.report_sha256, last_message: lastWords("marlow-freight") };

  // 6 and 7. The first order is built and delivered. The owner closes the pilot, and the place goes to the team that waited. This time the answer is lost.
  for (const state of ["building", "live"] as const) { harness.move(order(FIRST_TEAM).action_id, state); await days(1); }
  await days(4);
  assert.deepEqual([history(FIRST_TEAM).at(-1), /delivered/.test(lastWords(FIRST_TEAM))], ["delivered (live)", true]);
  summary["6: the first order"] = { history: history(FIRST_TEAM), last_message: lastWords(FIRST_TEAM) };
  assert.equal(owner.send(desk(), "close_pilot", { action: order(FIRST_TEAM).action_id, reason: "Delivered and accepted." }).result, "done");
  await house.work();
  harness.troubles = ["after"];
  assert.equal(owner.approve(desk(), asked("juniper-grid")).result, "done");
  await house.work();
  const unclear = order("juniper-grid").state;
  await minutes(1);
  const cleared = { when_the_answer_was_lost: unclear, after_asking_the_harness: order("juniper-grid").state, times_sent: harness.submissions, built_twice: harness.retired.length };
  assert.deepEqual(cleared, { when_the_answer_was_lost: "uncertain", after_asking_the_harness: "succeeded", times_sent: 2, built_twice: 0 });
  summary["7: the team that waited, with a lost answer"] = cleared;
  assert.equal(owner.send(desk(), "close_pilot", { action: order("juniper-grid").action_id, reason: "Stopped for the demonstration." }).result, "done");

  // 8. The owner says no. Nothing is ordered, and they are not asked again.
  for (const message of TURNED_DOWN) await hears(message);
  assert.equal(owner.reject(desk(), asked("larkspur-dock"), "We do not take this customer.").result, "done");
  await house.work();
  await days(2);
  assert.deepEqual([orders("larkspur-dock"), asked("larkspur-dock"), harness.submissions], [[], undefined, 2]);
  summary["8: rejected by the owner"] = { orders: 0, asked_again: false };

  const effects = { orders_at_the_harness: harness.orders.size, times_sent: harness.submissions, audits: s.store.reviews.all().length, orders_on_record: house.count("action_ledger WHERE kind = 'pilot_order'"), scripted_requests: model.requests };
  assert.deepEqual([effects.orders_at_the_harness, effects.audits, effects.orders_on_record], [2, 1, 3]);
  const channels = Object.fromEntries([P1, P2].map((id) => [id, s.registry.product(id).delivery_channel]));
  const report = { git_sha: gitSha, model: "scripted, no real requests", harness: "a stand-in on this machine, no real build", channels, ...summary, totals: effects };
  mkdirSync(join(out, "traces"), { recursive: true });
  const runs = s.store.db.all<{ run_id: string; prospect_id: string }>("SELECT run_id, prospect_id FROM agent_runs WHERE agent_id = 'pilot' ORDER BY rowid");
  for (const [i, { run_id, prospect_id }] of runs.entries()) writeFileSync(join(out, "traces", `${String(i + 1).padStart(2, "0")}-pilot-${prospect_id}.jsonl`), exportTrace(s.store, run_id, gitSha).map((entry) => JSON.stringify(entry) + "\n").join(""));
  writeFileSync(join(out, "audit-report.md"), review.report!);
  writeFileSync(join(out, "summary.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  await harness.stop();
  house.close();
}
