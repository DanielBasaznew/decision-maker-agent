// The research agent with the real model on a few teams of the invented market, to see how well it reads. Everything else is local,
// and nobody is written to. Usage: npm run demo:discovery:live -- <most requests ever> <team>... It needs the owner's approval
// in registries/models.json and a key, and can reach no other address. The limit counts every request this state folder has ever
// sent, repeats included, so starting it again does not raise it. EXPECTED is used only after the last request, for the score.
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../../src/config.ts";
import { nameKey } from "../../src/discovery/identity.ts";
import { exportTrace } from "../../src/executor/trace.ts";
import { Logger } from "../../src/log.ts";
import type { Entry } from "../../src/memory/schema.ts";
import { OpenAiTransport } from "../../src/model/http.ts";
import type { Transport } from "../../src/model/types.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { EXPECTED, LISTINGS, score } from "./market.ts";
import { House } from "./setup.ts";

/** Approved for Step 13, repeats included. */
const APPROVED = 6;
const [limit, ...teams] = process.argv.slice(2);
const REQUESTS = Math.min(Number(limit), APPROVED);
if (!Number.isInteger(REQUESTS) || REQUESTS < 1 || teams.length === 0 || teams.some((team) => !EXPECTED[team])) throw new Error("say how many requests this folder may ever send, and which teams of the invented market to read");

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

const dir = join(config.stateDir, "step-13-live");
if (existsSync(join(dir, "agent.db"))) throw new Error(`${dir} was used already; its requests are spent`);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const house = new House(registry, { schedule: false, transport, log, gateway: { maxAttempts: 1, totalRequests: REQUESTS } }, dir);
const { store } = house.s;
try {
  house.receive(LISTINGS.filter(({ company }) => teams.some((team) => nameKey(team) === nameKey(company))));
  // Only the listings are worked on first. The planning task of the lead is dropped, so every request goes to reading.
  const operator = house.operator();
  while (store.db.get("SELECT 1 FROM jobs JOIN runs USING (run_id) WHERE jobs.state = 'pending' AND workflow = 'listing'")) await operator.runNext();
  store.db.run("UPDATE jobs SET state = 'done' WHERE state = 'pending'");
  const lead = house.s.session("lead", null);
  for (const team of teams) log.info(lead.delegate(team));
  while (await operator.runNext()) { /* until nothing is due */ }

  const rows = store.db.all<{ run_id: string; prospect_id: string; result_json: string | null; state: string; last_error: string | null }>("SELECT a.run_id, a.prospect_id, a.result_json, r.state, r.last_error FROM agent_runs a JOIN runs r USING (run_id) ORDER BY a.rowid");
  const report = {
    teams: Object.fromEntries(teams.map((team) => [team, {
      findings: (house.s.memory.entries({ prospect: team, kinds: ["finding"] }) as Entry<"finding">[]).map(({ key, value }) => ({ fact: key, ...value })),
      history: store.pipeline.history(team).map(({ stage, product }) => ({ stage, product })),
    }])),
    score: score(house.s.memory, EXPECTED, teams),
    runs: rows.map(({ run_id, prospect_id, result_json, state, last_error }) => ({ team: prospect_id, state, last_error, result: JSON.parse(result_json ?? "null") as unknown, trace: exportTrace(store, run_id, "").map(({ step, turn, stop, action, result, reason, tokens_out, tokens_total }) => ({ step, turn, stop, action, result, reason, tokens_out, tokens_total })) })),
    requests: store.db.all("SELECT agent_id, purpose, attempt, model, reported_model, state, http_status, error, input_tokens, output_tokens, total_tokens, duration_ms, billing, cost_usd FROM model_calls ORDER BY id"),
    sent: { messages_and_orders: house.count("action_ledger") }, request_limit: REQUESTS, paid_usd: 0,
  };
  console.log(log.scrub(JSON.stringify(report, null, 2)));
} finally {
  house.close(true);
}
