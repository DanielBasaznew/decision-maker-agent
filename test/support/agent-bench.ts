import { join } from "node:path";
import * as z from "zod";
import { mockTools } from "../../demo/agents/mock-tools.ts";
import { Scenario } from "../../demo/memory/scenario.ts";
import { ActionRunner } from "../../src/actions/runner.ts";
import { AGENT_WORKFLOW, AgentExecutor, type ExecutorOptions } from "../../src/executor/executor.ts";
import type { ToolGate, Verdict } from "../../src/executor/gate.ts";
import type { ExternalService } from "../../src/actions/service.ts";
import { defineTool, Toolbox, type AgentTool } from "../../src/executor/tools.ts";
import { Worker } from "../../src/jobs/worker.ts";
import type { AgentRunRow, TraceKind } from "../../src/store/agent-runs.ts";
import { ModelGateway } from "../../src/model/gateway.ts";
import { OpenAiTransport } from "../../src/model/http.ts";
import type { TaskPayload } from "../../src/executor/agent-run.ts";
import type { Db } from "../../src/store/db.ts";
import { KEY, MockProvider, type Reply } from "./mock-provider.ts";
import { MockService, type MockOptions } from "./mock-service.ts";
import { silent } from "./state.ts";

export const allowAll: ToolGate = { decide: () => ({ verdict: "allow" }) };
/** Reading and our own records only. */
export const closedGate: ToolGate = {
  decide: ({ tool, tier }) => (tier === "act" && tool.kind === "internal" ? { verdict: "allow" } : { verdict: "refuse", reason: `${tool.id} is closed in this test` }),
};

/** One tool call of a scripted model. */
export const call = (name: string, input: unknown = {}, id?: string) => ({ name, arguments: typeof input === "string" ? input : JSON.stringify(input), ...(id ? { id } : {}) });
export const say = (...toolCalls: ReturnType<typeof call>[]): Reply => ({ toolCalls });
export const finish = (acts: string[] = [], summary = "Finished.") => call("finish", { status: "done", summary, open_points: [], acts });

/** Turn number of a request: how often the model has already answered in this conversation, plus one. */
export const turnOf = (body: any): number => body.messages.filter((message: any) => message.role === "assistant").length + 1;
export const systemOf = (body: any): string => body.messages[0].content;
export const offered = (body: any): string[] => (body.tools ?? []).map((tool: any) => tool.function.name);
export const lastResults = (body: any): string[] => body.messages.slice(body.messages.findLastIndex((m: any) => m.role === "assistant") + 1).map((m: any) => m.content);

/**
 * The mock tools, but one task may send several messages: each `purpose` stands for an event of its own. Only for tests of the
 * executor. In the real rule an act belongs to one stored event, and a model cannot name it (test/actions/identity.test.ts).
 */
export function severalMessages(service: ExternalService, db: Db): AgentTool[] {
  const input = z.strictObject({ purpose: z.string(), person: z.string().nullable(), text: z.string() });
  return mockTools(service).map((tool) => (tool.does !== "act" || tool.kind !== "message" ? tool : defineTool({
    id: tool.id, description: tool.description, does: "act", kind: "message", input,
    occasion: ({ purpose }) => {
      db.run("INSERT OR IGNORE INTO inbound_events (source, event_id, kind, payload_json, payload_sha256, received_at) VALUES ('test', ?, 'purpose', '{}', '', '2027-01-04T08:00:00.000Z')", purpose);
      return { source: "test", eventId: purpose };
    },
    plan: ({ person, text }) => ({ service, payload: { person, text } }),
  })));
}

/** The five agents on invented data, with a scripted model, mock tools and a mock service with its own database. */
export class AgentBench {
  readonly scenario: Scenario;
  readonly provider = new MockProvider();
  readonly service: MockService;
  gate: ToolGate = allowAll;
  authorize: () => void = () => {};
  #count = 0;

  /** scenario: another beginning than the usual two prospects. */
  constructor(options: MockOptions = { settleMs: 0, idempotencyWindowMs: null }, scenario?: Scenario) {
    this.scenario = scenario ?? new Scenario().seed();
    if (!scenario) this.scenario.agree();
    this.service = new MockService(join(this.scenario.dir, "service.db"), options);
  }

  get store() { return this.scenario.store; }

  /** Moves real time instead of taking it. */
  async #pause(ms: number): Promise<void> {
    if (this.scenario.wall === undefined) this.scenario.ahead += ms;
    else this.scenario.wall += ms;
  }

  worker(options: Partial<ExecutorOptions> & { leaseMs?: number; timeoutMs?: number; maxAttempts?: number; maxWaitMs?: number } = {}): Worker {
    const { leaseMs = 60_000, timeoutMs = 5_000, maxAttempts = 2, maxWaitMs = 90_000, ...rest } = options;
    const { store } = this;
    // The scenario's own events are history, not work.
    store.db.run("UPDATE jobs SET state = 'done' WHERE state = 'pending' AND run_id IN (SELECT run_id FROM runs WHERE workflow = 'test')");
    const executor = new AgentExecutor({
      store, registry: () => this.scenario.registry, log: silent, tools: new Toolbox(severalMessages(this.service, store.db)), gate: this.gate,
      gateway: (registry) => new ModelGateway({ registry, store, transport: new OpenAiTransport(this.provider.url, KEY), log: silent }, { sleep: (ms) => this.#pause(ms), timeoutMs, maxAttempts, maxWaitMs }),
      actions: new ActionRunner(store, { authorize: () => this.authorize(), sendTimeoutMs: 500 }), ...rest,
    });
    return new Worker({ store, log: silent, workflows: { [AGENT_WORKFLOW]: executor.workflow }, leaseMs, retryBaseMs: 1 });
  }

  /** Gives one agent a task. Its trigger defaults to the first one in its record. */
  assign(agent: string, change: Partial<TaskPayload> = {}, maxAttempts = 5): string {
    const payload = { agent, trigger: this.scenario.registry.agents.find((entry) => entry.id === agent)?.triggers[0] ?? "x", prospect: agent === "lead" ? null : "larch-labs", instruction: "Do what is next.", ...change };
    return this.store.queue.accept({ source: "runtime", eventId: `task-${++this.#count}`, kind: "agent_task", payload }, { workflow: AGENT_WORKFLOW, maxAttempts }).runId;
  }

  run(runId: string) { return this.store.queue.run(runId)!; }
  record(runId: string): AgentRunRow { return this.store.agentRuns.get(runId)!; }
  result(runId: string): any { return JSON.parse(this.record(runId).result_json ?? "null"); }
  steps(runId: string, kind: TraceKind): any[] { return this.store.agentRuns.steps(runId).filter((step) => step.kind === kind).map((step) => step.detail); }
  /** Everything the graph has saved for all runs, as text. */
  savedState(): string {
    return ["checkpoint", "metadata"].map((column) => this.store.db.all<{ v: Uint8Array }>(`SELECT ${column} AS v FROM graph_checkpoints`)).concat(this.store.db.all<{ v: Uint8Array }>("SELECT value AS v FROM graph_writes")).flat().map(({ v }) => Buffer.from(v).toString("utf8")).join("\n");
  }

  close(): void {
    this.provider.stop();
    this.service.close();
    this.scenario.remove();
  }
}

/** A gate with a list of answers of the owner, for tests of the executor alone. test/policy/ has those of the real gate. */
export function ownerGate(needsOwner: readonly string[], decisions: Map<string, "approved" | "rejected">): ToolGate {
  return {
    decide: ({ runId, tool }): Verdict => {
      if (!needsOwner.includes(tool.id)) return { verdict: "allow" };
      const key = `owner:${runId}:${tool.id}`;
      const decision = decisions.get(key);
      if (decision === undefined) return { verdict: "wait", waitFor: key, reason: `${tool.id} waits for the owner`, stillWaiting: () => !decisions.has(key) };
      return decision === "approved" ? { verdict: "allow" } : { verdict: "refuse", reason: "the owner rejected it" };
    },
  };
}
