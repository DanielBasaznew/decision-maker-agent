// Other versions of the records, for comparisons. Code, tools, rules, data, model and the owner's limits stay the same. The real records in
// registries/ are never changed by these.
import { crossCheck } from "../../src/registry/validate.ts";
import type { Agent, RegistryData } from "../../src/registry/schema.ts";

const agent = (data: RegistryData, id: string): Agent => data.agents.find((entry) => entry.id === id)!;
const budget = (tokens: number) => (data: RegistryData): void => { agent(data, "conversation").budget.tokens_per_day = tokens; };

/** Gives one agent everything the others have: instructions, tools, rules, triggers, context, memory and daily tokens. The others stand still. */
function merge(into: string, others: readonly string[]) {
  return (data: RegistryData): void => {
    const all = agent(data, into);
    const join = <T>(a: readonly T[], b: readonly T[], key: (item: T) => unknown = (item) => item): T[] => [...a, ...b.filter((item) => !a.some((other) => key(other) === key(item)))];
    for (const id of others) {
      const other = agent(data, id);
      // It writes to prospects itself now.
      all.instructions = join(all.instructions, other.instructions).filter((line) => line !== "Do not write to prospects yourself.");
      all.tools = join(all.tools, other.tools, ({ tool }) => tool);
      all.policies = join(all.policies, other.policies);
      all.triggers = join(all.triggers, other.triggers);
      all.context = { ...all.context, token_budget: all.context.token_budget + other.context.token_budget, sources: join(all.context.sources, other.context.sources, ({ source }) => source) };
      all.memory = { read: join(all.memory.read, other.memory.read), write: join(all.memory.write, other.memory.write) };
      all.budget = { turns_per_task: Math.max(all.budget.turns_per_task, other.budget.turns_per_task), tokens_per_day: all.budget.tokens_per_day + other.budget.tokens_per_day, usd_per_day_if_paid_use_is_authorized: all.budget.usd_per_day_if_paid_use_is_authorized + other.budget.usd_per_day_if_paid_use_is_authorized };
      all.model.max_output_tokens = Math.max(all.model.max_output_tokens, other.model.max_output_tokens);
      other.status = "paused";
      other.triggers = [];
      other.budget = { ...other.budget, tokens_per_day: 1, usd_per_day_if_paid_use_is_authorized: 0 };
    }
    // One more token for each agent that stands still must not lift the sum above the owner's limit.
    all.budget.tokens_per_day -= others.length;
    const problems = crossCheck(data);
    if (problems.length > 0) throw new Error(problems.join("\n"));
  };
}

export const VARIANTS: Record<string, (data: RegistryData) => void> = {
  "conversation-160k": budget(160_000),
  "conversation-240k": budget(240_000),
  /** With a shared limit that the sum of all agents fits into, so that no agent can take the tokens of another. */
  "conversation-240k-shared-600k": (data) => { budget(240_000)(data); data.owner.limits.model.tokens_per_day = 600_000; },
  "conversation-320k-shared-700k": (data) => { budget(320_000)(data); data.owner.limits.model.tokens_per_day = 700_000; },
  /** A: one agent does everything. */
  "one-agent": merge("lead", ["research", "outreach", "conversation", "pilot"]),
  /**
   * B: the lead does the research itself. The plan was to join the two that write to customers. The runtime refuses that: it finds the agent
   * for research by its trigger and its tool, and the joined agent would have both as well.
   */
  "four-agents": merge("lead", ["research"]),
  /** C: the records as they are. */
  "five-agents": () => {},
};
