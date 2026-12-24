import type { TaskPayload } from "../executor/agent-run.ts";
import { AGENT_WORKFLOW } from "../jobs/worker.ts";
import type { Registry } from "../registry/load.ts";
import type { Store } from "../store/store.ts";

export type LeadTrigger = "new_prospect" | "owner_decision" | "owner_change" | "heartbeat" | "report_due";

const PLAN = "Plan prospect research: read the pipeline. If its plan needs a forecast, record that first. Then give the teams on the shortlist to research while places are free, give away the teams listed under outreach, and ask the owner the questions that are still open.";
const BECAUSE: Partial<Record<LeadTrigger, string>> = {
  owner_change: "The owner has changed the records that you plan by, and the new ones hold from now on. ",
  report_due: "A week is over, and the owner has the report about it. Compare the forecasts in the plan with what came, and expect less or more accordingly. ",
};
const ATTEMPTS = 5;
/** Agents' work on the business as a whole that has not ended. started: it has used a tool, so it may have read the plan already. */
const OPEN = `SELECT r.run_id, EXISTS (SELECT 1 FROM trace_steps t WHERE t.run_id = r.run_id AND t.kind = 'tool') AS started
  FROM runs r WHERE r.workflow = ? AND r.prospect_id IS NULL AND r.state IN ('queued', 'running', 'waiting') ORDER BY r.created_at, r.rowid`;

const openPlanning = (store: Store) => store.db.all<{ run_id: string; started: 0 | 1 }>(OPEN, AGENT_WORKFLOW);
export const isPlanning = (store: Store): boolean => openPlanning(store).length > 0;

/**
 * Gives the lead one planning task for an occasion. The same occasion again gives none, and neither does another one while a
 * planning task waits that has read nothing yet: it will see everything that is new. undefined: no lead is at work.
 */
export function wakeLead(store: Store, registry: Registry, trigger: LeadTrigger, occasion: string): string | undefined {
  const lead = registry.agents.find(({ kind, status, triggers }) => kind === "lead" && status === "active" && triggers.includes(trigger));
  if (!lead) return undefined;
  const waiting = openPlanning(store).find(({ started }) => started === 0);
  if (waiting) return waiting.run_id;
  const payload: TaskPayload = { agent: lead.id, trigger, prospect: null, instruction: `${BECAUSE[trigger] ?? ""}${PLAN}` };
  return store.queue.accept({ source: "runtime", eventId: `${trigger}:${occasion}`, kind: "agent_task", payload }, { workflow: AGENT_WORKFLOW, maxAttempts: ATTEMPTS }).runId;
}
