import type { TaskPayload } from "../executor/agent-run.ts";
import { Discovery } from "../discovery/discovery.ts";
import { AGENT_WORKFLOW, type Workflow } from "../jobs/worker.ts";
import { Memory } from "../memory/memory.ts";
import type { Registry } from "../registry/load.ts";
import type { ActBasis } from "../store/actions.ts";
import type { Store } from "../store/store.ts";
import { CALL_TOOL } from "./contact.ts";
import { Sales, writerFor } from "./sales.ts";

export const FOLLOW_UP_WORKFLOW = "follow_up";
interface FollowUp { prospect: string; after: string }

/**
 * Runs in the transaction that ends an agent's run. It writes down where the conversation stands now, and for each message that
 * was sent it plans a look at the time when a reminder is allowed.
 */
export function afterRun(store: Store, registry: () => Registry): (runId: string, prospect: string | null) => void {
  return (runId, prospect) => {
    if (prospect === null) return;
    const current = registry();
    const memory = new Memory(store, current);
    new Discovery(memory).sync(prospect, runId, true);
    for (const row of memory.actions("message", prospect)) {
      if (row.run_id !== runId || row.state !== "succeeded" || (JSON.parse(row.basis_json ?? "null") as ActBasis | null)?.tool === CALL_TOOL) continue;
      const dueAt = new Date(Date.parse(row.last_dispatched_at!) + current.owner.limits.contact.minimum_days_between * 86_400_000);
      store.queue.accept({ source: "runtime", eventId: `follow_up:${row.action_id}`, kind: "follow_up", payload: { prospect, after: row.action_id } satisfies FollowUp }, { workflow: FOLLOW_UP_WORKFLOW, maxAttempts: 3, dueAt });
    }
  };
}

/** Looks first, without a model, whether a reminder still makes sense. Usually something has happened since. */
export function followUpWorkflow(store: Store, registry: () => Registry): Workflow {
  return async ({ event, runId }) => {
    const { prospect, after } = event.payload as FollowUp;
    return () => {
      const current = registry();
      const memory = new Memory(store, current);
      const discovery = new Discovery(memory);
      discovery.sync(prospect, runId, true);
      const newest = memory.thread(prospect).at(-1);
      if (newest?.id !== after || new Sales(memory).whyNoOutreach(prospect) !== undefined) return;
      const task: TaskPayload = { agent: writerFor(current, "follow_up_due").id, trigger: "follow_up_due", prospect, instruction: "This team has not answered our last message. Send the reminder that is due now, once, with the template for it." };
      store.queue.accept({ source: "runtime", eventId: `reminder:${after}`, kind: "agent_task", payload: task }, { workflow: AGENT_WORKFLOW, maxAttempts: 5 });
    };
  };
}
