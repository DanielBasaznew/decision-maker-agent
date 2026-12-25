import type { ActionRunner } from "../actions/runner.ts";
import { ContextBudgetError } from "../context/assemble.ts";
import { PermanentError, WaitError } from "../errors.ts";
import type { RunContext, Workflow } from "../jobs/worker.ts";
import type { Logger } from "../log.ts";
import { Memory } from "../memory/memory.ts";
import { AgentSession } from "../memory/session.ts";
import { ModelBudgetError, ModelFinalError, ModelRetryableError } from "../model/errors.ts";
import type { ModelGateway } from "../model/gateway.ts";
import type { Registry } from "../registry/load.ts";
import type { Store } from "../store/store.ts";
import { errorMessage } from "../util.ts";
import { AgentRun, TaskPayload, TurnLimitError, type Assignment } from "./agent-run.ts";
import type { ToolGate } from "./gate.ts";
import { advance } from "./graph.ts";
import { LeasedSaver } from "./saver.ts";
import type { Toolbox } from "./tools.ts";

export { AGENT_WORKFLOW } from "../jobs/worker.ts";

export interface ExecutorOptions {
  store: Store;
  /** Called each time a run starts or continues, so it sees the owner's latest records. */
  registry: () => Registry;
  gateway: (registry: Registry) => ModelGateway;
  memory?: (registry: Registry) => Memory;
  tools: Toolbox;
  /** No default: nothing runs without a decision. */
  gate: ToolGate;
  actions: ActionRunner;
  log: Logger;
  /** Called in the transaction that ends a run with a result. */
  onFinished?: (runId: string, task: TaskPayload) => void;
  /** Makes what a task in the market of a session needs beside the agent's record. */
  assignment?: (task: TaskPayload, agentId: string, context: RunContext) => Assignment;
}

/**
 * Runs every agent. Which one, with which instructions, context, tools and limits, comes from the event and the registry.
 * Give `workflow` to the Worker, which holds the lease and decides what an error means for the run.
 */
export class AgentExecutor {
  #options: ExecutorOptions;

  constructor(options: ExecutorOptions) {
    options.tools.check(options.registry());
    this.#options = options;
  }

  readonly workflow: Workflow = async (context) => {
    const { store, tools, gate, actions, log } = this.#options;
    const { queue, agentRuns } = store;
    const { runId, lease, signal } = context;
    const { task, session, gateway } = this.#open(context);
    const agent = session.agent;

    const run = new AgentRun(task, session, context, { store, tools, gate, actions }, task.market && this.#options.assignment?.(task, agent.id, context));
    const generation = queue.fenced(lease, () => {
      const { row, first } = agentRuns.start(runId, agent.id, task.prospect);
      if (row.agent_id !== agent.id || row.prospect_id !== task.prospect) throw new PermanentError(`run ${runId} belongs to another agent or prospect`);
      const { versions } = session.registry;
      const available = run.tools().map((tool) => tool.id);
      run.trace(first ? "started" : "resumed", {
        agent: agent.id, trigger: task.trigger, event: `${context.event.source}/${context.event.eventId}`, prospect: task.prospect,
        versions, tools: available, tools_not_built: agent.tools.map((entry) => entry.tool).filter((tool) => !available.includes(tool) && !session.registry.catalog.tools.some(({ id, session_market }) => id === tool && session_market)),
      });
      if (!agentRuns.isIntact(runId)) {
        agentRuns.discardGraph(runId);
        run.trace("state_discarded", { reason: "the saved state was damaged" });
        log.error("damaged graph state discarded", { run_id: runId });
      }
      return agentRuns.get(runId)!.generation;
    });
    const acts = agentRuns.actsWithoutState(runId);
    if (acts > 0) throw new PermanentError(`the saved state of ${runId} is gone, but ${acts} of its acts may have reached the outside; starting again could repeat them, so somebody has to look`);
    const saver = new LeasedSaver(store.db, runId, (write) => queue.fenced(lease, () => {
      agentRuns.check(runId, generation);
      write();
    }));

    const end = await advance(run, runId, gateway, saver, signal).catch((error: unknown) => {
      if (!signal.aborted && run.goesOnWithout(error)) {
        log.warn("the agent cannot go on, and its work goes on without it", { run_id: runId, agent: agent.id, error });
        return { result: { status: "blocked" as const, summary: `The agent could not go on: ${errorMessage(error).slice(0, 300)}`, open_points: [], acts: [], unconfirmed: [], turns: 0, report: "runtime" as const } };
      }
      const result = onlyReportMissing(error, context) ? run.resultFromRecords(error) : undefined;
      // The scheduler lets it go on when the next simulated day has come.
      if (!result && error instanceof ModelBudgetError && error.day !== null) throw new WaitError(`budget:${error.day}`, error.message, () => store.clock().toISOString().slice(0, 10) <= error.day!);
      if (!result) throw error;
      log.warn("the closing report is missing; the result was made from the ledger", { run_id: runId, acts: result.acts, error });
      return { result };
    });
    if ("waiting" in end) {
      const { waitFor, reason } = end.waiting;
      throw new WaitError(waitFor, reason, run.waits.get(waitFor)!);
    }
    return () => {
      agentRuns.check(runId, generation);
      agentRuns.finish(runId, end.result);
      const { status, acts, unconfirmed, turns, report } = end.result;
      run.trace("finished", { status, unconfirmed, turns, report, ...(report === "runtime" ? { acts, notify: true } : {}) });
      this.#options.onFinished?.(runId, task);
    };
  };

  #open({ event }: RunContext) {
    const payload = TaskPayload.safeParse(event.payload);
    if (!payload.success) throw new PermanentError(`event ${event.eventId} is not a task for an agent`);
    const task = payload.data;
    const registry = this.#options.registry();
    this.#options.tools.check(registry);
    // Refuses an unknown or paused agent.
    const session = new AgentSession(this.#options.memory?.(registry) ?? new Memory(this.#options.store, registry), { agentId: task.agent, prospect: task.prospect });
    if (task.market && !this.#options.assignment) throw new PermanentError("a task in a market needs a session with a market");
    if (!session.agent.triggers.includes(task.trigger)) throw new PermanentError(`${task.agent} is not started by ${task.trigger}`);
    return { task, session, gateway: this.#options.gateway(registry) };
  }
}

/**
 * Only the report is missing: the error came up while the agent was asked for its next turn, so every call it had made was
 * answered, and the worker would now record the run as failed. An error inside a tool call may leave other calls undone.
 */
function onlyReportMissing(error: unknown, { signal, lastAttempt }: RunContext): error is Error {
  if (signal.aborted) return false;
  if ([TurnLimitError, ContextBudgetError, ModelFinalError].some((type) => error instanceof type)) return true;
  return lastAttempt && error instanceof ModelRetryableError;
}
