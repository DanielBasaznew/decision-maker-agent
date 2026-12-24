// A separate operator process that runs an agent, for the recovery tests. It works until nothing is left to do or until it is
// killed. Argument: the settings as JSON.
import { mockTools } from "../../demo/agents/mock-tools.ts";
import { ActionRunner } from "../../src/actions/runner.ts";
import type { ExternalService, LookupResult } from "../../src/actions/service.ts";
import { AGENT_WORKFLOW, AgentExecutor } from "../../src/executor/executor.ts";
import { Toolbox } from "../../src/executor/tools.ts";
import { Worker } from "../../src/jobs/worker.ts";
import { ModelGateway } from "../../src/model/gateway.ts";
import { OpenAiTransport } from "../../src/model/http.ts";
import { assembleOperator } from "../../src/operator.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import type { Receipt } from "../../src/store/actions.ts";
import { Store } from "../../src/store/store.ts";
import { delay } from "../../src/util.ts";
import type { MockOptions } from "../support/mock-service.ts";
import { silent } from "../support/state.ts";

export type AgentCrash =
  | "before_dispatch" | "marked_but_not_sent" | "after_acceptance" | "before_checkpoint" | "after_checkpoint"
  /** While the provider works on the second turn. */
  | "during_model_call"
  | "in_review" | "at_the_end"
  /** Right before the graph's n-th write to the database. */
  | number;
/** Long enough for a busy computer: a process that cannot renew in time loses its run, and the counts below change. */
export const LEASE_MS = 1500;
export interface AgentTask { path: string; service: string; provider: string; options: MockOptions; crash?: AgentCrash | undefined; owner?: "asked" | "approved"; /** With it, the real operator runs: policy gate, approvals and kill switch. */ ownerKey?: string }

const print = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n");
/** SIGKILL cannot be caught: no cleanup, no rollback code and no finally block runs. */
const die = (): never => { process.kill(process.pid, "SIGKILL"); throw new Error("still alive"); };

/** Reaches the mock service, which lives in another process, over the loopback interface. */
function remote({ service: url, options, crash }: AgentTask): ExternalService {
  const call = async (path: string, body: object, signal: AbortSignal) => {
    const response = await fetch(url + path, { method: "POST", body: JSON.stringify(body), signal });
    return response.json() as Promise<unknown>;
  };
  return {
    name: "delivery",
    ...(options.idempotencyWindowMs === undefined ? {} : { idempotency: { windowMs: options.idempotencyWindowMs } }),
    ...(options.settleMs === undefined ? {} : {
      lookup: { settleMs: options.settleMs, find: async (request) => await call("/find", { key: request.idempotencyKey }, request.signal) as LookupResult },
    }),
    send: async (request) => {
      if (crash === "marked_but_not_sent") die();
      return await call("/send", { key: request.idempotencyKey, payload: request.payload }, request.signal) as Receipt;
    },
  };
}

installOfflineGuard();
const task = JSON.parse(process.argv[2]!) as AgentTask;
const { crash } = task;
const store = new Store(task.path);

const { agentRuns, db } = store;
const addStep = agentRuns.addStep.bind(agentRuns);
agentRuns.addStep = (runId, kind, detail) => {
  addStep(runId, kind, detail);
  if (crash === "before_checkpoint" && kind === "tool" && detail["does"] === "act") die();
  if (crash === "after_checkpoint" && kind === "context" && detail["turn"] === 2) die();
  if (crash === "in_review" && kind === "review") die();
  if (crash === "at_the_end" && kind === "finished") die();
};
let writes = 0;
const run = db.run.bind(db);
db.run = (sql, ...values) => {
  if (/INTO graph_/.test(sql) && ++writes === crash) die();
  return run(sql, ...values);
};

const tools = mockTools(remote(task));
const options = { leaseMs: LEASE_MS, retryBaseMs: 50 };
const transport = new OpenAiTransport(task.provider, "test-key");
const executor = new AgentExecutor({
  store, registry: () => loadRegistry("registries"), log: silent, tools: new Toolbox(tools),
  gateway: (registry) => new ModelGateway({ registry, store, transport, log: silent }),
  gate: { decide: ({ tool }) => (tool.id === "submit_pilot_order" && task.owner === "asked" ? { verdict: "wait", waitFor: "owner:order", reason: "the owner decides", stillWaiting: () => true } : { verdict: "allow" }) },
  actions: new ActionRunner(store, { authorize: () => { if (crash === "before_dispatch") die(); }, sendTimeoutMs: 5000 }),
});
const worker = task.ownerKey
  ? assembleOperator({ store, registry: () => loadRegistry("registries"), tools, sandbox: ["delivery", "factory-contract-v1"], transport, ownerKey: task.ownerKey, log: silent, worker: options, schedule: false })
  : new Worker({ store, workflows: { [AGENT_WORKFLOW]: executor.workflow }, log: silent, ...options });
for (const deadline = Date.now() + 15_000; Date.now() < deadline;) {
  const ended = await worker.runNext();
  if (ended) print({ ended });
  if (store.killSwitch.current()) break;
  if (ended !== "queued" && store.queue.runsIn("queued").length + store.queue.runsIn("running").length === 0) break;
  await delay(20);
}
if (crash === undefined) print({ writes });
store.close();
