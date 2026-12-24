// What the offline demonstration and the small live run share: five tasks on invented data, mock tools and a mock service. The
// policy gate, the approvals and the kill switch are the real ones.
import { join } from "node:path";
import type { ExternalService } from "../../src/actions/service.ts";
import type { TaskPayload } from "../../src/executor/agent-run.ts";
import { AGENT_WORKFLOW } from "../../src/executor/executor.ts";
import type { Logger } from "../../src/log.ts";
import type { Transport } from "../../src/model/types.ts";
import { assembleOperator, type Operator, type OperatorParts } from "../../src/operator.ts";
import { MockService } from "../../test/support/mock-service.ts";
import type { Scenario } from "../memory/scenario.ts";
import type { MockOwner } from "./mock-owner.ts";
import { mockSandbox, mockTools } from "./mock-tools.ts";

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

/** The last argument: the team that the tasks are for, and a person there. */
export function addTasks(s: Scenario, agents = TASKS.map((task) => task.agent), prefix = "task-", [team, person] = [larch, "ada"]): Map<string, string> {
  s.agree(team, product, person);
  const { source } = s.reply("Thanks. Could it run on two repositories, and does it work without anybody watching? We release on Thursdays.", person, team);
  return new Map(TASKS.filter((task) => agents.includes(task.agent)).map((task) => [task.agent, addTask(s, `${prefix}${task.agent}`, { ...task, prospect: task.prospect && team!, ...(task.agent === "conversation" ? { about: source.event } : {}) })]));
}
export function addTask(s: Scenario, eventId: string, payload: TaskPayload): string {
  return s.store.queue.accept({ source: "runtime", eventId, kind: "agent_task", payload }, { workflow: AGENT_WORKFLOW, maxAttempts: 3 }).runId;
}
/** The events of the scenario itself are history, not work. Reminders have a demonstration of their own (demo/sales/). */
export function dropHistory(s: Scenario): void {
  s.store.db.run("UPDATE jobs SET state = 'done' WHERE state = 'pending' AND run_id IN (SELECT run_id FROM runs WHERE workflow IN ('test', 'follow_up'))");
}

export const openService = (s: Scenario) => new MockService(join(s.dir, "service.db"), { settleMs: 0, idempotencyWindowMs: null });

/** The operator as the program runs it, with mock tools and a mock service. */
export function openOperator(s: Scenario, deps: { service: ExternalService; owner: MockOwner; transport: Transport; log: Logger } & Pick<OperatorParts, "gateway" | "worker">): Operator {
  const { service, owner, ...rest } = deps;
  return assembleOperator({ store: s.store, registry: () => s.registry, tools: mockTools(service), sandbox: mockSandbox(service, s.registry), ownerKey: owner.key, schedule: false, ...rest });
}
