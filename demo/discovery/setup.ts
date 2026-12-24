// What the demonstration, the live check and the comparison share: the real operator on an empty state, with local mock services.
import { join } from "node:path";
import { Discovery } from "../../src/discovery/discovery.ts";
import { receiveListing } from "../../src/discovery/intake.ts";
import { MESSAGE_WORKFLOW } from "../../src/jobs/market.ts";
import type { Logger } from "../../src/log.ts";
import type { Transport } from "../../src/model/types.ts";
import { assembleOperator, type Operator, type OperatorParts } from "../../src/operator.ts";
import { Registry, readRegistry } from "../../src/registry/load.ts";
import { crossCheck } from "../../src/registry/validate.ts";
import { coreTools } from "../../src/tools/core.ts";
import { salesTools } from "../../src/tools/sales.ts";
import { MockService } from "../../test/support/mock-service.ts";
import { MockOwner } from "../agents/mock-owner.ts";
import { Scenario } from "../memory/scenario.ts";
import { LISTINGS, OPTED_OUT } from "./market.ts";

export class House {
  readonly s: Scenario;
  readonly service: MockService;
  readonly owner: MockOwner;
  readonly #parts: { transport: Transport; log: Logger } & Pick<OperatorParts, "gateway" | "schedule">;

  constructor(registry: Registry, parts: { transport: Transport; log: Logger } & Pick<OperatorParts, "gateway" | "schedule">, dir?: string) {
    this.s = new Scenario(registry, dir);
    this.service = new MockService(join(this.s.dir, "service.db"), { settleMs: 0, idempotencyWindowMs: null });
    this.owner = new MockOwner(registry.owner.id, () => this.s.store.wall());
    this.#parts = parts;
  }

  get discovery(): Discovery { return new Discovery(this.s.memory); }

  /** The operator as the program builds it, on one local mock service. more: what a demonstration adds or replaces. */
  operator(more: Partial<OperatorParts> = {}): Operator {
    const { s, service, owner } = this;
    const services = { approvals: service, mail: service, calendar: service };
    return assembleOperator({ store: s.store, registry: () => s.registry, tools: [...coreTools(services), ...salesTools(services)], sandbox: [service.name], ownerKey: owner.key, ...this.#parts, ...more });
  }

  /** The wish not to be written to comes before the listings, as if we knew the team already. */
  optOut(): void {
    const { prospect, person, text } = OPTED_OUT;
    const { source } = this.s.reply(text, person, prospect);
    this.s.store.db.run("UPDATE jobs SET state = 'done' WHERE state = 'pending' AND run_id IN (SELECT run_id FROM runs WHERE workflow = 'test')");
    this.s.session("conversation", prospect).optOut(null, source);
  }

  receive(listings = LISTINGS): { company: string; directory: string; prospect: string; result: string }[] {
    return listings.map((listing) => ({ company: listing.company, directory: listing.directory, ...receiveListing(this.s.store, this.s.registry, listing) }));
  }

  message(id: string, { prospect, person, text }: { prospect: string; person: string; text: string }): void {
    this.s.store.queue.accept({ source: "mail", eventId: id, kind: "message", payload: { prospect, person, text } }, { workflow: MESSAGE_WORKFLOW, maxAttempts: 3 });
  }

  async work(): Promise<void> {
    const operator = this.operator();
    while (await operator.runNext()) { /* until nothing is due */ }
    const failed = this.s.store.queue.runsIn("failed").map(({ run_id, last_error }) => `${run_id}: ${last_error}`);
    if (failed.length > 0) throw new Error(failed.join("\n"));
  }

  count(sql: string): number { return this.s.store.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${sql}`)!.n; }

  close(keep = false): void {
    this.service.close();
    if (keep) this.s.store.close(); else this.s.remove();
  }
}

/**
 * The other side of the comparison: one agent that plans and researches. Only registry records differ. The lead gets everything
 * the research agent has, so it gives the work to itself. Model, limits, tools, code and data stay the same.
 */
export function singleAgentRegistry(directory = "registries"): Registry {
  const data = readRegistry(directory);
  const lead = data.agents.find(({ kind }) => kind === "lead")!;
  const research = data.agents.find(({ tools, triggers }) => triggers.includes("task_assigned") && tools.some(({ tool }) => tool === "record_findings"))!;
  const join = <T>(a: T[], b: T[], key: (item: T) => unknown = (item) => item) => [...a, ...b.filter((item) => !a.some((other) => key(other) === key(item)))];
  lead.instructions = join(lead.instructions, research.instructions);
  lead.tools = join(lead.tools, research.tools, ({ tool }) => tool);
  lead.policies = join(lead.policies, research.policies);
  lead.triggers = join(lead.triggers, research.triggers);
  lead.context = { ...lead.context, token_budget: lead.context.token_budget + research.context.token_budget, sources: join(lead.context.sources, research.context.sources, ({ source }) => source) };
  lead.memory = { read: join(lead.memory.read, research.memory.read), write: join(lead.memory.write, research.memory.write) };
  lead.budget = { ...lead.budget, tokens_per_day: lead.budget.tokens_per_day + research.budget.tokens_per_day - 1 };
  research.status = "paused";
  research.budget = { ...research.budget, tokens_per_day: 1 };
  research.tools = research.tools.filter(({ tool }) => tool !== "record_findings");
  const problems = crossCheck(data);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  return new Registry(data);
}
