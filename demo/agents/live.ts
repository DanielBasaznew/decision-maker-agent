// Some of the five tasks with the real model: invented data, mock tools and a mock service. No prospect is contacted.
// Usage: npm run demo:agents:live -- <most requests ever> <agent>... It needs the owner's approval in registries/models.json
// and a key, and can reach no other address. The limit counts every request this state folder has ever sent, so starting it
// again does not raise it.
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../../src/config.ts";
import { exportTrace } from "../../src/executor/trace.ts";
import { Logger } from "../../src/log.ts";
import { OpenAiTransport } from "../../src/model/http.ts";
import type { Transport } from "../../src/model/types.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { Scenario } from "../memory/scenario.ts";
import { MockOwner } from "./mock-owner.ts";
import { addTasks, dropHistory, openOperator, openService } from "./office.ts";

/** Approved for the Step 10 corrections and Step 11 together, repeats included. The 20 requests of Step 10 itself are used up. */
const APPROVED = 12;
const [limit, ...agents] = process.argv.slice(2);
const REQUESTS = Math.min(Number(limit), APPROVED);
if (!Number.isInteger(REQUESTS) || REQUESTS < 1 || agents.length === 0) throw new Error("say how many requests this folder may ever send, and which agents work");

const log = new Logger();
const config = loadConfig(process.env);
const registry = loadRegistry(config.registryDir);
const { provider, approved } = registry.models;
installOfflineGuard(approved ? [new URL(provider.base_url).hostname] : []);
const key = process.env["DMA_MODEL_API_KEY"] ?? "";
log.registerSecret(key);
if (!approved) throw new Error("the owner has not approved access to the model provider (registries/models.json); nothing was sent");
const provided = new OpenAiTransport(provider.base_url, key);
/** Everything sent is invented. The owner's name is the only real one in the registries, so a request with it stops here. */
const transport: Transport = {
  external: provided.external,
  send: (request, signal) => {
    if (registry.owner.name.split(" ").some((name) => JSON.stringify(request).toLowerCase().includes(name.toLowerCase()))) throw new Error("the request names the owner; nothing was sent");
    return provided.send(request, signal);
  },
};

const dir = join(config.stateDir, "step-11-live");
const first = !existsSync(join(dir, "agent.db"));
mkdirSync(dir, { recursive: true, mode: 0o700 });
const s = new Scenario(registry, dir);
if (first) s.seed();
// This team has no earlier order, unlike the other one, where an agent rightly finds nothing left to do.
const runs = addTasks(s, agents, `live-${REQUESTS}-`, ["brine-works", "bo"]);
dropHistory(s);
const service = openService(s);
const owner = new MockOwner(registry.owner.id);
const operator = () => openOperator(s, { service, owner, transport, log, gateway: { maxAttempts: 2, totalRequests: REQUESTS } });
const work = async () => { while (await operator().runNext()) { /* until nothing is due */ } };
const answers: unknown[] = [];
try {
  // Earlier pilots of the invented history are over, so that a place is free.
  for (const { action_id } of s.store.actions.inState("succeeded").filter(({ kind }) => kind === "pilot_order")) answers.push(owner.send(operator().desk, "close_pilot", { action: action_id, reason: "history" }));
  await work();
  // The database is opened again and the stand-in for the owner says yes to everything, so waiting runs continue from their saved state.
  s.reopen();
  for (const { desk } = operator(); desk.requests().length > 0; await work()) {
    for (const request of desk.requests()) answers.push({ request, answer: owner.approve(desk, request) });
  }
  const rows = s.store.db.all<{ run_id: string; agent_id: string; result_json: string | null; state: string; last_error: string | null }>(
    "SELECT a.run_id, a.agent_id, a.result_json, r.state, r.last_error FROM agent_runs a JOIN runs r USING (run_id) ORDER BY a.rowid").filter((run) => [...runs.values()].includes(run.run_id));
  const report = {
    runs: rows.map(({ run_id, agent_id, result_json, state, last_error }) => ({ agent: agent_id, state, last_error, result: JSON.parse(result_json ?? "null") as unknown, trace: exportTrace(s.store, run_id, "").map(({ step, turn, stop, action, result, reason, occasion, evidence, policy, detail, tokens_out, tokens_total }) => ({ step, turn, stop, action, result, reason, occasion, evidence, policy, ...(step === "waiting" || step === "authorized" ? { detail } : {}), tokens_out, tokens_total })) })),
    owner: answers,
    sent_to_the_mock_service: s.store.db.all<{ kind: string; business_key: string; payload_json: string; state: string }>("SELECT kind, business_key, payload_json, state FROM action_ledger WHERE service = 'delivery' AND run_id IN (SELECT run_id FROM agent_runs) ORDER BY rowid").map((row) => ({ ...row, payload_json: JSON.parse(row.payload_json) as unknown })),
    requests: s.store.db.all("SELECT agent_id, purpose, attempt, model, reported_model, state, http_status, error, input_tokens, output_tokens, total_tokens, duration_ms, billing, cost_usd, list_price_usd FROM model_calls ORDER BY id"),
    totals: s.store.modelCalls.totals(), request_limit: REQUESTS, paid_usd: 0,
  };
  console.log(log.scrub(JSON.stringify(report, null, 2)));
} finally {
  service.close();
  s.store.close();
}
