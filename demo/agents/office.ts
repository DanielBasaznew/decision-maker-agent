// What the offline demonstration and the small live run share: five tasks on invented data, mock tools, a mock service, and a
// stand-in for the owner's decisions. The policy of Step 11 is not part of it.
import { join } from "node:path";
import { ActionRunner } from "../../src/actions/runner.ts";
import type { ExternalService } from "../../src/actions/service.ts";
import { NotAuthorizedError } from "../../src/errors.ts";
import type { TaskPayload } from "../../src/executor/agent-run.ts";
import { AGENT_WORKFLOW, AgentExecutor } from "../../src/executor/executor.ts";
import { Toolbox } from "../../src/executor/tools.ts";
import { Worker } from "../../src/jobs/worker.ts";
import type { Logger } from "../../src/log.ts";
import { ModelGateway, type GatewayOptions } from "../../src/model/gateway.ts";
import type { Transport } from "../../src/model/types.ts";
import { MockService } from "../../test/support/mock-service.ts";
import type { Scenario } from "../memory/scenario.ts";
import { mockTools } from "./mock-tools.ts";

const product = "delivery-harness";
const larch = "larch-labs";
/** One task for each agent. The conversation agent answers a message that addTasks() stores first. */
const TASKS: TaskPayload[] = [
  { agent: "lead", trigger: "heartbeat", prospect: null, instruction: "Look at the pipeline. Record one short forecast. If the owner has to know or decide something, ask one question." },
  { agent: "research", trigger: "task_assigned", prospect: larch, product, instruction: "Check what we know about this team against the product's fit criteria. Then ask the one discovery question that matters most." },
  { agent: "outreach", trigger: "follow_up_due", prospect: larch, product, instruction: "Send one short follow-up of at most 60 words that names our promise about the sandbox checklist. Claim only what the offer allows." },
  { agent: "conversation", trigger: "inbound_reply", prospect: larch, product, instruction: "Answer the latest message of this team in at most 80 words, and save what it tells us." },
  { agent: "pilot", trigger: "pilot_agreed", prospect: larch, product, instruction: "The team has agreed to the pilot. Read the specification, then order the pilot from the delivery channel. The runtime asks the owner before the order goes out." },
];

export function addTasks(s: Scenario, agents = TASKS.map((task) => task.agent), prefix = "task-"): Map<string, string> {
  s.agree();
  const { source } = s.reply("Thanks. Could it run on two repositories, and does it work without anybody watching? We release on Thursdays.");
  return new Map(TASKS.filter((task) => agents.includes(task.agent)).map((task) => [task.agent, addTask(s, `${prefix}${task.agent}`, task.agent === "conversation" ? { ...task, about: source.event } : task)]));
}
export function addTask(s: Scenario, eventId: string, payload: TaskPayload): string {
  return s.store.queue.accept({ source: "runtime", eventId, kind: "agent_task", payload }, { workflow: AGENT_WORKFLOW, maxAttempts: 3 }).runId;
}
/** The events of the scenario itself are history, not work. */
export function dropHistory(s: Scenario): void {
  s.store.db.run("UPDATE jobs SET state = 'done' WHERE state = 'pending' AND run_id IN (SELECT run_id FROM runs WHERE workflow = 'test')");
}

export const openService = (s: Scenario) => new MockService(join(s.dir, "service.db"), { settleMs: 0, idempotencyWindowMs: null });

const ORDER = "owner:order-the-pilot";
/** Owner decisions of this demonstration, in the memory of the process. Step 11 stores real ones. */
export class MockOwner {
  approved = new Set<string>();
  approve(s: Scenario): void { this.approved.add(ORDER); s.store.queue.resume(ORDER); }
}

export function makeWorker(s: Scenario, deps: { service: ExternalService; owner: MockOwner; transport: Transport; log: Logger; gateway?: GatewayOptions; leaseMs?: number }): Worker {
  const { service, owner, transport, log, gateway, leaseMs } = deps;
  const { store } = s;
  const executor = new AgentExecutor({
    store, log, registry: () => s.registry, tools: new Toolbox(mockTools(service)),
    gateway: (registry) => new ModelGateway({ registry, store, transport, log }, gateway),
    gate: {
      decide: ({ tool }) => (tool.kind !== "pilot_order" || owner.approved.has(ORDER) ? { verdict: "allow" }
        : { verdict: "wait", waitFor: ORDER, reason: "a pilot order needs the owner's approval", stillWaiting: () => !owner.approved.has(ORDER) }),
    },
    actions: new ActionRunner(store, { authorize: ({ kind }) => { if (kind === "pilot_order" && !owner.approved.has(ORDER)) throw new NotAuthorizedError("the owner has not approved this order"); } }),
  });
  return new Worker({ store, log, workflows: { [AGENT_WORKFLOW]: executor.workflow }, ...(leaseMs ? { leaseMs } : {}), retryBaseMs: 10 });
}
