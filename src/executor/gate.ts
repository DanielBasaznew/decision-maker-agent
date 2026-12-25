import type { ActionSpec } from "../store/actions.ts";
import type { Agent } from "../registry/schema.ts";
import type { Registry } from "../registry/load.ts";
import type { CatalogTool } from "./tools.ts";
import type { TaskPayload } from "./agent-run.ts";

/** A proposal that has passed the fixed checks: the agent has this tool, and the input matches its schema. */
export interface ProposedCall {
  runId: string;
  agent: Agent;
  prospect: string | null;
  tool: CatalogTool;
  /** The tier in the agent's record. The registry guarantees that it is not looser than the catalog's. */
  tier: Agent["tools"][number]["tier"];
  input: Record<string, unknown>;
  /** The product of the task, if it names one. */
  product: string | null;
  /** The work in a market session that the task is about. */
  market?: NonNullable<TaskPayload["market"]>;
  /** What would be sent, word for word. Absent for a tool that reaches nobody. */
  act?: ActionSpec;
  registry: Registry;
}

/** policy: the decision with its rules and reasons, for the trace. */
export type Verdict = { policy?: Record<string, unknown> } & (
  | { verdict: "allow" }
  | { verdict: "refuse"; reason: string }
  /** The run is parked until RunQueue.resume(waitFor). Then this gate is asked again; the answer itself is never passed in. */
  | { verdict: "wait"; waitFor: string; reason: string; stillWaiting: () => boolean });

/**
 * Decides whether a tool call may run. PolicyGate is the implementation. It is asked before every execution, also when a run
 * continues after a crash or a pause, so an old yes is never used. Only an explicit "allow" runs a tool: an error, or anything
 * else that comes back, does not. An act is checked once more by ActionRunner.authorize, right before it is sent.
 * It is called in one transaction, under the lease of the run and with the kill switch off.
 */
export interface ToolGate {
  decide(call: ProposedCall): Verdict;
}
