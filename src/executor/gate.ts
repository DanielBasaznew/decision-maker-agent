import type { Agent } from "../registry/schema.ts";
import type { Registry } from "../registry/load.ts";
import type { CatalogTool } from "./tools.ts";

/** A proposal that has passed the fixed checks: the agent has this tool, and the input matches its schema. */
export interface ProposedCall {
  runId: string;
  agent: Agent;
  prospect: string | null;
  tool: CatalogTool;
  /** The tier in the agent's record. The registry guarantees that it is not looser than the catalog's. */
  tier: Agent["tools"][number]["tier"];
  input: Record<string, unknown>;
  registry: Registry;
}

export type Verdict =
  | { verdict: "allow" }
  | { verdict: "refuse"; reason: string }
  /** The run is parked until RunQueue.resume(waitFor). Then this gate is asked again; the answer itself is never passed in. */
  | { verdict: "wait"; waitFor: string; reason: string; stillWaiting: () => boolean };

/**
 * Decides whether a tool call may run. **The policy engine of Step 11 goes here.** It is asked before every execution, also when
 * a run continues after a crash or a pause, so an old yes is never used. Only an explicit "allow" runs a tool: an error, or
 * anything else that comes back, does not. An act is checked once more by ActionRunner.authorize, right before it is sent.
 */
export interface ToolGate {
  decide(call: ProposedCall): Verdict;
}

/** The gate until Step 11: reading and our own records only. Nothing that needs a notice, an approval or a service gets through. */
export const closedGate: ToolGate = {
  decide: ({ tool, tier }) => tier === "act" && tool.kind === "internal"
    ? { verdict: "allow" }
    : { verdict: "refuse", reason: `${tool.id} needs the policy check, which does not exist yet` },
};
