// From a directory to teams that may be written to, offline: an invented market, a scripted model and a local mock service.
// Usage: npm run demo:discovery -- <new folder>. It writes a summary and the traces, and fails when a result is not the expected
// one. It sends no message and places no order.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { wakeLead } from "../../src/discovery/intake.ts";
import { exportTrace } from "../../src/executor/trace.ts";
import { Logger } from "../../src/log.ts";
import { loadRegistry, type Registry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { EXPECTED, EXPECTED_LATER, NEWS, score } from "./market.ts";
import { ScriptedMarketModel } from "./script.ts";
import { House, singleAgentRegistry } from "./setup.ts";

const [out] = process.argv.slice(2);
if (!out) throw new Error("name a new folder for the results");
if (existsSync(out)) throw new Error(`${out} exists already; results are never overwritten`);
installOfflineGuard();
const gitSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();

async function discover(registry: Registry): Promise<{ summary: Record<string, unknown>; scores: ReturnType<typeof score>[]; traces: Map<string, unknown[]> }> {
  const model = new ScriptedMarketModel();
  const house: House = new House(registry, { transport: model, log: new Logger(() => {}), gateway: { sleep: async (ms) => { house.s.ahead += ms; } } });
  const summary: Record<string, unknown> = {};
  const stages = () => Object.fromEntries(house.s.store.pipeline.all().map(({ prospect_id: id }) => { const { stage, products, sameAs } = house.discovery.view(id); return [id, [stage, ...products, ...(sameAs ? [`like ${sameAs}`] : [])].join(" ")]; }));
  const plan = async (round: string) => { wakeLead(house.s.store, registry, "heartbeat", round); await house.work(); };
  try {
    // 1. The records of two directories arrive, one of them about a team that opted out.
    house.optOut();
    summary["1: listings received"] = house.receive();

    // 2. The lead gives away as many as the limit allows, and research reads them. Restarted in between. Then the next round.
    await house.work();
    summary["2: after the first round"] = { stages: stages(), plan: house.discovery.plan() };
    house.s.reopen();
    await plan("round-2");
    const scores = [score(house.s.memory, EXPECTED)];
    assert.deepEqual(scores[0]!.decisions, { right: Object.keys(EXPECTED).length, of: Object.keys(EXPECTED).length }, JSON.stringify(scores[0], null, 2));
    summary["2: after the second round"] = { stages: stages(), score: scores[0] };
    summary["2: findings that the runtime refused"] = [...model.refused];
    summary["2: why the others are not ready"] = house.discovery.notReady();
    assert.equal(model.refused.length, 4, "one invented quote, one number that is not in its quote, one range, and one text that gives instructions");

    // 3. A team that nobody could judge writes to us. The agent that answers it records what it states.
    house.s.nextDay();
    house.message("news-1", NEWS);
    await house.work();
    await plan("round-3");
    scores.push(score(house.s.memory, EXPECTED_LATER));
    assert.deepEqual(scores[1]!.decisions, { right: 1, of: 1 });
    summary["3: after a message of its own"] = { [NEWS.prospect]: house.s.store.pipeline.history(NEWS.prospect).map(({ stage, product, at }) => ({ stage, product, at })) };

    // 4. The same directory again, the same plan again, after a restart: nothing is done twice.
    const counts = () => ({ teams: house.count("pipeline"), research_tasks: house.count("inbound_events WHERE kind = 'research_task'"), entries: house.count("memory_entries"), history: house.count("pipeline_history"), questions_to_the_owner: house.service.effects });
    const before = counts();
    house.s.reopen();
    house.receive();
    await house.work();
    await plan("round-4");
    assert.deepEqual(counts(), before);
    summary["4: everything again changes nothing"] = counts();

    // 5. What Step 14 gets. Nobody has been written to.
    const ready = house.discovery.readyForOutreach();
    assert.deepEqual(ready.map(({ prospect }) => prospect).sort(), [...Object.entries(EXPECTED).filter(([, { stage }]) => stage === "qualified").map(([id]) => id), NEWS.prospect].sort());
    const sent = { messages: house.count("action_ledger WHERE kind = 'message'"), orders: house.count("action_ledger WHERE kind = 'pilot_order'") };
    assert.deepEqual(sent, { messages: 0, orders: 0 });
    summary["5: ready for the first message"] = ready;
    summary["5: sent so far"] = { ...sent, questions_to_the_owner: house.service.effects };
    summary["5: the plan now"] = house.discovery.plan();
    summary["totals"] = { scripted_requests: model.requests };
    const runs = house.s.store.db.all<{ run_id: string; agent_id: string; prospect_id: string | null }>("SELECT run_id, agent_id, prospect_id FROM agent_runs ORDER BY rowid");
    return { summary, scores, traces: new Map(runs.map(({ run_id, agent_id, prospect_id }, i) => [`${String(i + 1).padStart(2, "0")}-${agent_id}${prospect_id ? `-${prospect_id}` : ""}`, exportTrace(house.s.store, run_id, gitSha)])) };
  } finally {
    house.close();
  }
}

const { summary, scores, traces } = await discover(loadRegistry("registries"));
// The other side of the comparison runs too, so it is known to work before Step 18 spends requests on it. With a script in place of
// the model both sides give the same answers, which says nothing about which one is better.
const single = await discover(singleAgentRegistry());
assert.deepEqual(single.scores, scores);
const report = { git_sha: gitSha, model: "scripted, no real requests", ...summary, "6: one agent for both roles, same script": { score: single.scores[0]!.decisions, ...(single.summary["totals"] as object) } };
mkdirSync(join(out, "traces"), { recursive: true });
for (const [name, lines] of traces) writeFileSync(join(out, "traces", `${name}.jsonl`), lines.map((line) => JSON.stringify(line) + "\n").join(""));
writeFileSync(join(out, "summary.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
