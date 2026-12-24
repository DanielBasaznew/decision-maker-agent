import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { json } from "node:stream/consumers";
import { meets } from "../../demo/memory/scenario.ts";
import { AGENT_WORKFLOW } from "../../src/executor/executor.ts";
import { Memory } from "../../src/memory/memory.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { Store } from "../../src/store/store.ts";
import { delay } from "../../src/util.ts";
import { call, finish as finishTurn, say, turnOf } from "../support/agent-bench.ts";
import { MockProvider } from "../support/mock-provider.ts";
import { MockService, type MockOptions } from "../support/mock-service.ts";
import { State } from "../support/state.ts";
import type { AgentTask } from "./agent-process.ts";

export interface Child { process: ChildProcess; lines: string[]; exited: Promise<{ signal: string | null; code: number | null; errors: string }> }

/** Starts one of the process files of this folder with its settings. */
export function start(file: "queue-process" | "agent-process", settings: object): Child {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", `test/recovery/${file}.ts`, JSON.stringify(settings)], { stdio: ["ignore", "pipe", "pipe"] });
  const lines: string[] = [];
  let [output, errors] = ["", ""];
  child.stdout.on("data", (chunk: Buffer) => { output += chunk; lines.splice(0, Infinity, ...output.split("\n").filter(Boolean)); });
  child.stderr.on("data", (chunk: Buffer) => { errors += chunk; });
  return { process: child, lines, exited: new Promise((resolve) => child.on("close", (code, signal) => resolve({ signal, code, errors }))) };
}

export async function finish(child: Child): Promise<string[]> {
  const { code, errors } = await child.exited;
  assert.deepEqual([code, errors], [0, ""]);
  return child.lines;
}

export const until = async (ready: () => boolean) => { while (!ready()) await delay(5); };

/** Serves a mock over HTTP. onAccepted runs after the effect is stored and before the answer; true drops the answer. */
export async function serve(state: State, options: MockOptions) {
  const service = new MockService(join(state.dir, "service.db"), options);
  const hooks = { onAccepted: (): boolean => false };
  const server = createServer(async (request, response) => {
    const { key, payload } = await json(request) as { key: string; payload: unknown };
    const answer = request.url === "/find" ? service.find(key) : service.apply(key, payload);
    if (request.url === "/send" && hooks.onAccepted()) return void request.socket.destroy();
    response.end(JSON.stringify(answer));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { service, hooks, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close(); service.close(); } };
}

/**
 * One accepted task for the pilot agent, and what its processes need. The agent reads the specification and orders the pilot in
 * its first turn, and reports in its second. Provider and service run in the test's process, so they remember everything.
 */
export async function setUpAgent(t: TestContext, options: MockOptions) {
  const state = new State();
  const served = await serve(state, options);
  const provider = new MockProvider();
  await provider.start();
  provider.script = (body) => (turnOf(body) === 1 ? say(call("read_pilot_spec"), call("submit_pilot_order", { product: "delivery-harness" })) : say(finishTurn(["submit_pilot_order"])));
  const store = new Store(state.path);
  const memory = new Memory(store, loadRegistry("registries"));
  /** The customer's agreement, and the task to order what it says. */
  const agreedOrder = (prospect: string, eventId: string): string => {
    const history = store.queue.accept({ source: "mail", eventId, kind: "message", payload: { prospect, person: "ada", text: "We agree to the pilot." } }, { workflow: "test", maxAttempts: 1 });
    store.db.run("UPDATE jobs SET state = 'done' WHERE run_id = ?", history.runId);
    store.db.run("UPDATE runs SET state = 'succeeded' WHERE run_id = ?", history.runId);
    const value = { product: { id: "delivery-harness", version: "1.0.0" }, scope: "Release checks for one repository", agreed_on: "2027-01-04", missing: [] };
    memory.write({ kind: "pilot_specification", key: "pilot", value, source: { event: { source: "mail", eventId } }, confidence: "confirmed" }, { by: "test", prospect });
    meets(memory, "delivery-harness", { event: { source: "mail", eventId } }, prospect);
    const payload = { agent: "pilot", trigger: "pilot_agreed", prospect, instruction: "Order the agreed pilot." };
    return store.queue.accept({ source: "runtime", eventId: `task-${eventId}`, kind: "agent_task", payload }, { workflow: AGENT_WORKFLOW, maxAttempts: 5 }).runId;
  };
  const runId = agreedOrder("larch-labs", "agreed");
  t.after(() => { store.close(); provider.stop(); served.close(); state.remove(); });
  const task = { path: state.path, service: served.url, provider: provider.url, options };
  return {
    ...served, provider, store, runId, agreedOrder, task,
    launch: (more: Partial<AgentTask> = {}): Child => start("agent-process", { ...task, ...more }),
    steps: (kind: string) => store.agentRuns.steps(runId).filter((step) => step.kind === kind).map((step) => step.detail),
    result: () => JSON.parse(store.agentRuns.get(runId)?.result_json ?? "null"),
    row: () => store.db.get<{ action_id: string; state: string }>("SELECT * FROM action_ledger"),
    graphRows: () => store.db.get<{ n: number }>("SELECT (SELECT COUNT(*) FROM graph_checkpoints) + (SELECT COUNT(*) FROM graph_writes) AS n")!.n,
  };
}
