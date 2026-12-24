// Four simulated weeks in which the operator works by itself, offline: its scheduler starts the five agents, and this file only plays the
// others, who are the simulation, the owner, the customers and the harness. It has an approval and offers that expire, a used-up quota, a killed process, the
// kill switch and a changed price. A script stands in for the model. Usage: npm run demo:operation -- <new folder>. It writes a summary, the
// four reports to the owner and the traces, and fails when a result is not the expected one.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exportTrace } from "../../src/executor/trace.ts";
import type { OpenRequest } from "../../src/owner/desk.ts";
import { readRegistry, Registry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { reportText, type OwnerReport } from "../../src/schedule/report.ts";
import { LISTINGS } from "../discovery/market.ts";
import type { Line } from "../sales/story.ts";
import type { Killed } from "./killed.ts";
import { NOON, Office } from "./office.ts";
import { COBALT, CORRECTION, JUNIPER, KESTREL, LARKSPUR, MARLOW, REASON, ScriptedOperationModel, THISTLE } from "./story.ts";

const [out] = process.argv.slice(2);
if (!out) throw new Error("name a new folder for the results");
if (existsSync(out)) throw new Error(`${out} exists already; results are never overwritten`);
installOfflineGuard();
const gitSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const model = new ScriptedOperationModel();
const office = new Office(model);
const { owner, harness } = office;
const summary: Record<string, unknown> = {};

// ---- The simulation, the customers and the owner ---------------------------------------------------

/** Day 1 is Monday, 2027-01-04. */
const at = (day: number, hour = 9) => new Date(Date.UTC(2027, 0, 3 + day, hour)).toISOString();
const sent: [id: string, kind: string, at: string, payload: Record<string, unknown>][] = [];
async function event(...[id, kind, time, payload]: (typeof sent)[number]) {
  sent.push([id, kind, time, payload]);
  const answer = await office.event(id, kind, time, payload);
  await office.work();
  assert.equal(office.store.clock().toISOString(), time, "business time is what the last event says");
  return answer;
}
const tick = (day: number, hour = 9) => event(`tick-${day}-${hour}`, "tick", at(day, hour), {});
const mail = ({ id, prospect, person, text }: Line, day: number, hour = 9) => event(`mail-${id}`, "mail.received", at(day, hour), { invented_team: prospect, invented_person: person, invented_text: text });
/** Real time passes. Business time must not follow it. */
async function realTime(hours: number): Promise<void> {
  const before = office.store.clock().toISOString();
  office.ahead += hours * 3_600_000;
  await office.work();
  assert.equal(office.store.clock().toISOString(), before);
}
const asked = (team: string): OpenRequest => { const request = office.desk.requests().find(({ proposal }) => proposal.scope === team); assert.ok(request, `nothing is asked about ${team}`); return request; };
async function approve(team: string): Promise<void> { assert.equal(owner.approve(office.desk, asked(team)).result, "done"); await office.work(); }
const does = (answer: { result: string; note: string }) => { assert.equal(answer.result, "done", answer.note); return office.work(); };

// ---- What is on record -----------------------------------------------------------------------------

const told = (kind: string) => office.store.notices.all().filter((notice) => notice.kind === kind).map(({ text }) => text);
const ours = (team: string) => office.memory.thread(team).filter(({ direction }) => direction !== "received").map(({ at: day, text }) => ({ day: day.slice(0, 10), text }));
const last = (team: string) => ours(team).at(-1)!.text;
const waiting = () => office.store.queue.runsIn("waiting").map(({ waiting_for }) => waiting_for!);
const report = (week: number) => office.desk.weekly(week)!;
const effects = () => ({ messages: office.count("action_ledger WHERE kind = 'message'"), orders: harness.submissions, services: office.service.effects, requests_to_the_model: model.requests });
/** Everything that the operator did, decided, planned or told. Incoming events are not in it: they are kept while it is stopped. */
const done = () => JSON.stringify(["action_ledger", "approvals", "agent_runs", "model_calls", "heartbeats", "forecasts", "owner_reports", "owner_notices", "schedule_state", "trace_steps", "memory_entries"].map((table) => office.store.db.all(`SELECT * FROM ${table}`)));

try {
  await harness.start();
  const first = LISTINGS.filter(({ record }) => ["a-01", "a-02", "a-03", "a-04", "b-31", "b-32"].includes(record));

  // 1. Directories name teams. The lead, the research agent and the outreach agent do the rest, and the forecast comes before the first message.
  await office.begin(at(1, 8));
  office.list(first);
  await office.work();
  const written = office.store.db.all<{ scope: string; last_dispatched_at: string }>("SELECT scope, last_dispatched_at FROM action_ledger WHERE state = 'succeeded' ORDER BY rowid");
  assert.deepEqual([written.length, office.desk.requests()], [3, []]);
  assert.equal(office.store.db.get<{ ok: number }>("SELECT (SELECT MIN(t.id) FROM trace_steps t WHERE detail_json ->> '$.tool' = 'record_forecast') < (SELECT MIN(t.id) FROM trace_steps t WHERE detail_json ->> '$.tool' = 'send_message') AS ok")!.ok, 1);
  const quiet = effects();
  for (let i = 0; i < 50; i++) await office.work();
  assert.deepEqual(effects(), quiet, "looking again and again starts nothing and asks no model");
  summary["1: started by nobody"] = { first_messages_to: written.map(({ scope }) => scope), forecast: model.forecasts[0], heartbeats: office.store.schedule.heartbeats() };

  // 2. Two teams ask for the price. The owner answers one of the two requests.
  await mail(KESTREL[0]!, 2);
  await mail(COBALT, 2, 10);
  await approve("kestrel-works");
  assert.match(last("kestrel-works"), /USD 1,500/);

  // 3. A customer answers, and the process is killed while it waits for the model. Another one goes on when the lease is over.
  await office.event("mail-k2", "mail.received", at(3), { invented_team: "kestrel-works", invented_person: "ada", invented_text: KESTREL[1]!.text });
  const settings: Killed = { dir: office.dir, ahead: office.ahead, ownerKey: owner.key, access: harness.access };
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "killed.ts"), JSON.stringify(settings)], { stdio: ["ignore", "pipe", "inherit"] });
  const [line] = await once(child.stdout, "data") as [Buffer];
  assert.equal(line.toString(), "asked\n");
  child.kill("SIGKILL");
  const [, signal] = await once(child, "exit") as [number | null, string | null];
  const left = office.store.queue.runsIn("running").length;
  office.restart();
  await office.work();
  const calls = () => office.count("action_ledger WHERE state = 'succeeded' AND basis_json ->> '$.tool' = 'book_call'");
  const held = { signal, runs_left_behind: left, calls_booked_before_the_lease_ends: calls() };
  await realTime(0.05);
  assert.deepEqual([held, calls()], [{ signal: "SIGKILL", runs_left_behind: 1, calls_booked_before_the_lease_ends: 0 }, 1]);
  summary["3: killed while it waited for the model"] = { ...held, calls_booked_afterwards: calls() };

  // 4. Nobody answers the other request. The owner is reminded, then it ends, and nothing is sent. A silent team gets its reminder meanwhile.
  await tick(4, 12);
  assert.deepEqual([told("waits_for_you").length, ours("marlow-freight").length], [1, 2]);
  await tick(5, 12);
  assert.deepEqual([told("request_expired").length, office.desk.requests(), ours("cobalt-orchard").length], [1, [], 1]);
  const open = told("look_at").find((text) => text.startsWith("cobalt-orchard"))!;
  assert.match(open, /has no answer, and nobody works on it/);
  summary["4: an approval that nobody gave"] = { reminder: told("waits_for_you")[0], end: told("request_expired")[0], what_is_left: open, scheduled_follow_up: ours("marlow-freight").at(-1) };

  // 5. A clear yes, the owner's approval, and the order.
  await mail(KESTREL[2]!, 6);
  assert.deepEqual([asked("kestrel-works").proposal.kind, harness.submissions], ["pilot_order", 0]);
  await approve("kestrel-works");
  await approve("kestrel-works");
  assert.equal(harness.submissions, 1);

  // 6. The week ends. The owner starts the forgotten answer again, and more teams are found. One first message is refused, and that is told.
  await tick(8, 8);
  assert.equal(report(1).week, 1);
  await does(owner.send(office.desk, "start_again", { prospect: "cobalt-orchard", reason: "I was away." }));
  await approve("cobalt-orchard");
  office.list(LISTINGS.filter((entry) => !first.includes(entry)));
  await office.work();
  assert.ok(told("look_at").some((text) => /^larkspur-dock: the task to write to them ended without a message/.test(text)));
  await does(owner.send(office.desk, "start_again", { prospect: "larkspur-dock", reason: "Offer the audit." }));
  assert.equal(ours("larkspur-dock").length, 1);
  summary["6: started again by the owner"] = { "cobalt-orchard": last("cobalt-orchard"), "larkspur-dock": last("larkspur-dock") };

  // 7. The owner rejects an answer and says why. Then they correct the agent for good, and raise a price while an answer with it waits for them.
  harness.move(office.store.deliveries.all()[0]!.action_id, "building");
  await mail(LARKSPUR, 9);
  await does(owner.reject(office.desk, asked("larkspur-dock"), REASON));
  assert.match(JSON.stringify(asked("larkspur-dock").proposal.payload), /Thank you/);
  await approve("larkspur-dock");
  assert.doesNotMatch(last("larkspur-dock"), /accept the offer as stated/);
  await does(owner.send(office.desk, "correct", { agent: "conversation", topic: "prices", text: CORRECTION }));
  await mail(JUNIPER, 9, 12);
  const old = asked("juniper-grid");
  assert.match(JSON.stringify(old.proposal.payload), /USD 1,500.*accept the offer as stated/);
  const data = readRegistry("registries");
  const product = data.products.find(({ id }) => id === "delivery-harness")!;
  Object.assign(product, { version: "1.1.0" });
  product.pricing.pilot.amount = 1_800;
  product.lineage.push({ version: "1.1.0", date: "2027-01-12", by: "daniel-basaznew", reason: "Invented for the demonstration." });
  office.registry = new Registry(data);
  await office.work();
  assert.equal(owner.approve(office.desk, old).result, "refused");
  await approve("juniper-grid");
  assert.match(last("juniper-grid"), /USD 1,800.*accept the offer as stated/);
  summary["7: what the owner changed"] = { rejected_because: REASON, then_sent: last("larkspur-dock"), correction: CORRECTION, next_answer: last("juniper-grid"), new_price: told("owner_change")[0] };

  // 8. The provider's daily quota is used up. The work waits for real time, whatever the simulated date is, and nothing else is asked.
  model.outOfQuota = true;
  await mail(THISTLE, 10);
  const parked = { waits_for: waiting(), requests: model.requests, told: told("quota_used") };
  assert.deepEqual([parked.waits_for, parked.told.length, model.refusedByProvider], [["model:gemini-3.5-flash-lite"], 1, 1]);
  await tick(10, 18);
  await realTime(3);
  assert.deepEqual([waiting(), model.requests], [parked.waits_for, parked.requests]);
  await realTime(24);
  await approve("thistle-lane");
  summary["8: quota used up"] = { ...parked, answered_after_the_reset: last("thistle-lane") };

  // 9. The order is delivered, and the customer hears it once.
  harness.move(office.store.deliveries.all()[0]!.action_id, "live");
  for (let day = 11; day <= 12; day++) await tick(day);
  assert.match(last("kestrel-works"), /Your order is delivered/);
  summary["9: the order"] = { history: office.store.deliveries.history(office.store.deliveries.all()[0]!.action_id).map(({ state, stage }) => stage ?? state), last_message: last("kestrel-works") };

  // 10. The owner stops everything. A message arrives, a week ends, reminders fall due and the program starts again, and nothing happens. Afterwards all of it happens once.
  await does(owner.send(office.desk, "stop", { reason: "Let me look at this." }));
  const stopped = [done(), effects()] as const;
  const kept = await mail(MARLOW, 13);
  await tick(14);
  office.restart();
  await tick(16);
  await realTime(48);
  assert.deepEqual([done(), effects()], stopped);
  assert.equal(kept["status"], "deferred");
  await does(owner.send(office.desk, "resume", { stop: office.store.killSwitch.current()!.id, reason: "It is fine." }));
  const [caught, plans] = [effects(), office.store.db.all<{ event_id: string }>("SELECT event_id FROM inbound_events WHERE event_id LIKE 'report_due:%' ORDER BY id")];
  assert.deepEqual([last("marlow-freight"), plans.length, report(2).week], ["Thank you for telling us. We will not write about this again unless you ask.", 2, 2]);
  await office.work();
  assert.deepEqual(effects(), caught);
  summary["10: the kill switch"] = { the_message_that_arrived: kept, changed_while_stopped: "nothing, also after a restart", before: stopped[1], after_the_resume: caught };

  // 11. The rest of the cycle. The offers that nobody accepted end, silent teams are left alone, and each week has its report.
  for (let day = 17; day <= 30; day++) await tick(day);
  assert.equal(office.count("runs WHERE state NOT IN ('succeeded', 'cancelled')"), 0);
  assert.deepEqual(told("offer_expired").map((text) => /to ([a-z-]+) ended/.exec(text)![1]).sort(), ["cobalt-orchard", "juniper-grid", "larkspur-dock", "thistle-lane"]);
  const reports = [1, 2, 3, 4].map(report);
  const forecasts = reports.at(-1)!.forecasts;
  assert.ok(new Set(forecasts.map(({ week }) => week)).size >= 2);
  assert.ok(reports[1]!.goal[0]!.at_risk && told("goal_at_risk").length === 2);
  summary["11: forecasts and what came"] = { scores: forecasts, reasons: model.forecasts };
  summary["11: offers that ended"] = told("offer_expired");

  // 12. Everything again after a restart: the same events, with the same answers and no second effect.
  const end = [done(), effects()] as const;
  office.restart();
  for (const [id, kind, time, payload] of sent) await office.event(id, kind, time, payload);
  await office.work();
  assert.deepEqual([done(), effects()], end);
  assert.equal(harness.orders.size, 1);

  // Who did what, and what it cost.
  const runs = office.store.db.all<{ agent_id: string; trigger: string; n: number }>("SELECT agent_id, payload_json ->> '$.trigger' AS trigger, COUNT(*) AS n FROM agent_runs JOIN runs USING (run_id) JOIN inbound_events ON id = event GROUP BY 1, 2 ORDER BY 1, 2");
  assert.deepEqual([...new Set(runs.map(({ agent_id }) => agent_id))], ["conversation", "lead", "outreach", "pilot", "research"]);
  const beats = office.store.schedule.heartbeats();
  const steps = office.store.db.get<{ n: number; first: string; last: string }>("SELECT COUNT(DISTINCT business_at) AS n, MIN(business_at) AS first, MAX(business_at) AS last FROM trace_steps")!;
  const times = new Set(office.told.map(({ virtual_now }) => virtual_now));
  assert.ok(office.store.db.all<{ at: string }>("SELECT DISTINCT business_at AS at FROM trace_steps").every((row) => times.has(row.at)), "no step has a business time that the simulation did not tell");
  summary["totals"] = {
    ...end[1], orders_at_the_harness: harness.orders.size, tasks: runs, heartbeats: beats.length, heartbeats_without_a_model: beats.filter(({ run_id }) => run_id === null).length,
    real_hours_that_passed: Math.round((office.wall().getTime() - NOON) / 3_600_000), business_times_told: times.size, business_times_used: steps.n, notices: Object.fromEntries([...new Set(office.store.notices.all().map(({ kind }) => kind))].map((kind) => [kind, told(kind).length])),
  };
  write(reports);
} finally {
  await office.close();
}

function write(reports: OwnerReport[]): void {
  const result = { git_sha: gitSha, model: "scripted, no real requests", harness: "a stand-in on this machine, no real build", market: "invented messages; the real form is not known", ...summary };
  mkdirSync(join(out!, "traces"), { recursive: true });
  for (const each of reports) writeFileSync(join(out!, `week-${each.week}.md`), reportText(each));
  const runs = office.store.db.all<{ run_id: string; agent_id: string; prospect_id: string | null }>("SELECT run_id, agent_id, prospect_id FROM agent_runs ORDER BY rowid");
  for (const [i, { run_id, agent_id, prospect_id }] of runs.entries()) writeFileSync(join(out!, "traces", `${String(i + 1).padStart(2, "0")}-${agent_id}${prospect_id ? `-${prospect_id}` : ""}.jsonl`), exportTrace(office.store, run_id, gitSha).map((entry) => JSON.stringify(entry) + "\n").join(""));
  writeFileSync(join(out!, "summary.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
}
