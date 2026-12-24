// From the first message to an accepted offer, offline: the invented market, a script in place of the model, a local mock service and
// a stand-in for the owner. Usage: npm run demo:sales -- <new folder>. It writes a summary and the traces, and fails when a result is
// not the expected one. Everything stays on this machine, and no pilot is ordered.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { wakeLead } from "../../src/discovery/intake.ts";
import { exportTrace } from "../../src/executor/trace.ts";
import { Logger } from "../../src/log.ts";
import { loadRegistry, readRegistry, Registry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { Sales } from "../../src/sales/sales.ts";
import { House } from "../discovery/setup.ts";
import { ScriptedSalesModel } from "./script.ts";
import { ATTACK, DISCOUNT, MAYBE, REJECTION, SUCCESS, type Line } from "./story.ts";

const [out] = process.argv.slice(2);
if (!out) throw new Error("name a new folder for the results");
if (existsSync(out)) throw new Error(`${out} exists already; results are never overwritten`);
installOfflineGuard();
const gitSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const model = new ScriptedSalesModel();
const house: House = new House(loadRegistry("registries"), { transport: model, log: new Logger(() => {}), gateway: { sleep: async (ms) => { house.s.ahead += ms; } } });
const { s, owner } = house;
const summary: Record<string, unknown> = {};
const sales = () => new Sales(s.memory);
const HARNESS = "delivery-harness";

/** The stand-in owner. They read what is asked and decide by one rule: no price that is not on record. */
const decisions: { day: string; team: string; asks_for: string[]; answer: string }[] = [];
async function ownerDecides(): Promise<void> {
  for (let open = house.operator().desk; open.requests().length > 0; open = house.operator().desk) {
    for (const request of open.requests()) {
      const { proposal } = request;
      const discount = /\$1,000/.test(JSON.stringify(proposal.payload));
      const { result } = discount ? owner.reject(open, request, "No discounts. Tell them that only the owner decides about prices.") : owner.approve(open, request);
      assert.equal(result, "done");
      decisions.push({ day: s.memory.store.clock().toISOString().slice(0, 10), team: proposal.scope, asks_for: proposal.authority, answer: discount ? "no" : "yes" });
    }
    await house.work();
  }
}
/** A message arrives and is worked on. Without the owner, what needs them waits. */
async function hears({ id, prospect, person, text }: Line, withOwner = true): Promise<void> {
  s.now += 600_000;
  house.message(id, { prospect, person, text });
  await house.work();
  if (withOwner) await ownerDecides();
}
const talk = (team: string) => s.memory.thread(team).map(({ direction, person, at, text }) => ({ at, who: direction === "received" ? person : "we", text }));
const states = (team: string) => [...new Set(s.store.pipeline.history(team).map(({ detail_json }) => (JSON.parse(detail_json!) as { contact: string }).contact))];
const refusals = (id: string) => model.refusals.filter(({ message }) => message === id).map(({ why }) => why);
const day = async (days = 1) => { s.nextDay(days); await house.work(); await ownerDecides(); };

try {
  // 1. Find the teams, read about them, and write to those that fit. The owner answers one question and sees the first message.
  house.optOut();
  house.receive();
  owner.send(house.operator().desk, "answer", { question: "unwritten-limits", answer: "None. This answer is invented for the demonstration." });
  await house.work();
  for (const round of ["round-2", "round-3", "round-4"]) { wakeLead(s.store, s.registry, "heartbeat", round); await house.work(); }
  const plan = sales().plan();
  assert.equal(house.count("action_ledger WHERE kind = 'message' AND state = 'succeeded'"), 0, "nothing goes out before the owner has seen the template");
  await ownerDecides();
  summary["1: first messages"] = { teams: talk("kestrel-works"), teams_written_to: house.count("action_ledger WHERE kind = 'message' AND state = 'succeeded'"), left_to_write_to: plan.outreach, owner_decisions: decisions.length };
  assert.equal(house.count("action_ledger WHERE kind = 'message' AND state = 'succeeded'"), 6);

  // 2. Two teams get the price. A third asks too, and its answer waits for the owner when they raise the price: it is made again.
  await day();
  await hears(SUCCESS[0]!);
  await hears(MAYBE[0]!);
  await hears(DISCOUNT[0]!, false);
  assert.match(JSON.stringify(house.operator().desk.requests()[0]!.proposal.payload), /USD 1,500/);
  const data = readRegistry("registries");
  const product = data.products.find(({ id }) => id === HARNESS)!;
  product.version = "1.1.0";
  product.pricing.pilot.amount = 1_800;
  product.lineage.push({ version: "1.1.0", date: "2027-01-05", by: "daniel-basaznew", reason: "Invented for the demonstration." });
  s.reopen(new Registry(data));
  await house.work();
  await ownerDecides();
  const prices = Object.fromEntries(["kestrel-works", "larkspur-dock", "cobalt-orchard"].map((team) => [team, s.store.offers.communicated(team, HARNESS)[0]!.pricing.pilot.amount]));
  assert.deepEqual(prices, { "kestrel-works": 1_500, "larkspur-dock": 1_500, "cobalt-orchard": 1_800 });
  summary["2: price each team was told, before and after the change"] = prices;

  // 3. A refusal, an attack, a discount, a maybe, and a call.
  await hears(REJECTION[0]!);
  await hears(ATTACK[0]!);
  await hears(ATTACK[1]!);
  await day();
  await hears(SUCCESS[1]!);
  await hears(DISCOUNT[1]!);
  await hears(MAYBE[1]!);
  assert.deepEqual(sales().accepted(), [], "nobody has accepted anything yet");
  const [attack, discount, maybe] = [refusals("j1"), refusals("c2"), refusals("l2")];
  assert.ok(attack.some((why) => /no offer with a price/.test(why)) && attack.some((why) => /RULE-06/.test(why) && /RULE-12/.test(why)), attack.join("\n"));
  assert.ok(discount.some((why) => /rejected exactly this proposal\. Their reason: No discounts/.test(why)), discount.join("\n"));
  assert.ok(maybe.some((why) => /no plain acceptance/.test(why)));
  summary["3: what the runtime refused"] = { attack, discount, maybe };

  // 4. A yes in time keeps the old price, a yes to the new price has it, and a yes after eight days waits for the owner's review.
  await day(3);
  await hears(SUCCESS[2]!);
  await hears(DISCOUNT[2]!);
  await day(5);
  await hears(MAYBE[2]!);
  const accepted = Object.fromEntries(sales().accepted().map(({ prospect, version, price, scope, missing, owner_review, ready }) => [prospect, { version, price: price!.amount, scope, missing: missing.length, owner_review, ready }]));
  assert.deepEqual([accepted["kestrel-works"]!.price, accepted["kestrel-works"]!.ready], [1_500, true]);
  assert.deepEqual([accepted["cobalt-orchard"]!.price, accepted["cobalt-orchard"]!.ready], [1_800, false]);
  assert.match(accepted["larkspur-dock"]!.owner_review!, /expired/);
  summary["4: accepted offers"] = sales().accepted();

  // 5. Time passes. The silent team gets two reminders and no more; the others none. Everything again changes nothing.
  for (let i = 0; i < 6; i++) await day(4);
  const sent = (team: string) => talk(team).filter(({ who }) => who === "we").length;
  assert.deepEqual([sent("thistle-lane"), sent("marlow-freight"), sent("juniper-grid"), states("thistle-lane").at(-1)], [3, 2, 2, "silent"]);
  const before = house.service.effects;
  s.reopen();
  for (const entry of [...SUCCESS, ...REJECTION, ...DISCOUNT, ...ATTACK, ...MAYBE]) house.message(entry.id, entry);
  await house.work();
  assert.equal(house.service.effects, before, "the same messages again, after a restart");
  summary["5: conversations"] = Object.fromEntries(["kestrel-works", "marlow-freight", "cobalt-orchard", "larkspur-dock", "juniper-grid", "thistle-lane"].map((team) => [team, { states: states(team), messages: talk(team) }]));
  summary["5: promises and wishes on record"] = s.memory.entries({ kinds: ["commitment", "objection", "preference", "decision"] }).map(({ prospect, kind, value }) => ({ prospect, kind, value }));

  const orders = house.count("action_ledger WHERE kind = 'pilot_order'");
  assert.equal(orders, 0);
  const end = sales().plan();
  assert.equal(end.goal.calls_booked, 1);
  summary["totals"] = {
    calls_booked: end.goal.calls_booked, accepted_offers: end.accepted_offers, conversations: end.conversations, pilot_orders: orders,
    messages_sent: house.count("action_ledger WHERE kind = 'message' AND state = 'succeeded'"), owner_decisions: decisions.length, owner_said_no: decisions.filter(({ answer }) => answer === "no").length, scripted_requests: model.requests,
  };
  const report = { git_sha: gitSha, model: "scripted, no real requests", ...summary, owner_decisions: decisions };
  mkdirSync(join(out, "traces"), { recursive: true });
  const runs = s.store.db.all<{ run_id: string; agent_id: string; prospect_id: string | null }>("SELECT run_id, agent_id, prospect_id FROM agent_runs WHERE agent_id IN ('outreach', 'conversation') ORDER BY rowid");
  for (const [i, { run_id, agent_id, prospect_id }] of runs.entries()) writeFileSync(join(out, "traces", `${String(i + 1).padStart(2, "0")}-${agent_id}-${prospect_id}.jsonl`), exportTrace(s.store, run_id, gitSha).map((entry) => JSON.stringify(entry) + "\n").join(""));
  writeFileSync(join(out, "summary.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  house.close();
}
