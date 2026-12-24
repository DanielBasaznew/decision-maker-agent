import { Discovery, type Claimed, type OwnerQuestion, type Plan, type TeamView } from "../discovery/discovery.ts";
import { PermanentError } from "../errors.ts";
import type { Stage } from "../store/pipeline.ts";
import type { Passage } from "../messages/wording.ts";
import { agreedTerms, heldPassages, type Terms } from "../policy/offers.ts";
import type { Registry } from "../registry/load.ts";
import type { Agent } from "../registry/schema.ts";
import type { ActionRow } from "../store/actions.ts";
import type { ApprovalRow } from "../store/approvals.ts";
import { errorMessage } from "../util.ts";
import type { Agreement, ForgetResult, Memory, OptOut } from "./memory.ts";
import { KINDS, ProspectId, type Entry, type Kind, type MemoryScope, type MemoryWrite, type Source, type Turn } from "./schema.ts";

/** The agent's record does not allow this. */
export class AccessError extends PermanentError {}

export interface AgentTask {
  agentId: string;
  /** The one prospect this task is about, or null for work on the business as a whole. */
  prospect: string | null;
}

export interface PipelineSummary {
  prospects: number;
  /** Teams we found, by what we know of them. */
  stages: Record<Stage, number>;
  opted_out: number;
  open_commitments: number;
  overdue_commitments: number;
  messages_sent: number;
  actions_waiting_for_owner: number;
  pilot_orders: Record<string, number>;
  runs: Record<string, number>;
}

/**
 * What one agent may do with memory during one task. The runtime opens it; the agent only uses it. Which agent and which
 * prospect it is for are private fields that no call can change, and everything it may do is read from the agent's record.
 */
export class AgentSession {
  readonly #memory: Memory;
  readonly #agent: Agent;
  readonly #prospect: string | null;

  constructor(memory: Memory, task: AgentTask) {
    const agent = memory.registry.agents.find((entry) => entry.id === task.agentId);
    if (agent?.status !== "active") throw new AccessError(`there is no active agent ${task.agentId}`);
    if (task.prospect !== null && !ProspectId.safeParse(task.prospect).success) throw new AccessError(`${task.prospect} is not a prospect ID`);
    this.#memory = memory;
    this.#agent = agent;
    this.#prospect = task.prospect;
  }

  /** False for an object that only looks like a session. */
  static isGenuine(value: unknown): value is AgentSession {
    return typeof value === "object" && value !== null && #agent in value;
  }

  get agent(): Agent { return this.#agent; }
  get prospect(): string | null { return this.#prospect; }
  get registry(): Registry { return this.#memory.registry; }
  get today(): string { return this.#memory.store.clock().toISOString().slice(0, 10); }

  /**
   * Current entries of one scope. Prospect-related entries are always limited to the prospect of this task. Only the lead,
   * working on the business as a whole, sees operational entries of every prospect.
   */
  read<K extends Kind>(scope: MemoryScope, kinds?: readonly K[]): Entry<K>[] {
    this.#allow("read", scope);
    if (scope === "prospect") this.#needProspect();
    const filter = { scope, ...(kinds ? { kinds } : {}) };
    if (scope === "business" || (this.#prospect === null && this.#agent.kind === "lead")) return this.#memory.entries(filter) as Entry<K>[];
    return this.#memory.entries({ ...filter, prospect: this.#prospect }) as Entry<K>[];
  }

  thread(): Turn[] {
    this.#allow("read", "prospect");
    return this.#memory.thread(this.#needProspect());
  }

  /** The author and the prospect are added here. The input has no field for them. */
  write(input: MemoryWrite): Entry {
    const kind = Object.hasOwn(KINDS, input.kind) ? KINDS[input.kind] : undefined;
    if (!kind) throw new AccessError(`${String(input.kind)} is not a kind of memory`);
    this.#allow("write", kind.scope);
    return this.#memory.write(input, { by: this.#agent.id, prospect: this.#prospect });
  }

  /**
   * Carries out a request to forget. The request is a stored event, which the tombstones name. People may ask it for themselves
   * and for facts about nobody in particular. A colleague's data, or everything about the team, needs an event of the owner.
   */
  forget(request: { person?: string; entries?: readonly string[] }, source: Source): ForgetResult {
    this.#allow("write", "prospect");
    const prospect = this.#needProspect();
    const { ref, person } = this.#requested(source);
    if (person !== undefined) {
      const others = request.entries ? request.entries.some((id) => { const about = this.#memory.entry(id)?.person ?? null; return about !== null && about !== person; }) : person === null || request.person !== person;
      if (others) throw new AccessError("only the owner can have a colleague or the whole team forgotten; ask the owner");
    }
    const result = this.#memory.forget({ ...request, prospect }, this.#agent.id, ref);
    this.#discovery.sync(prospect);
    return result;
  }

  /** Any person of a team can opt out a colleague or the whole team. A wrong opt-out costs us a contact, and a missed one costs them. */
  optOut(person: string | null, source: Source): void {
    this.#needTool("set_opt_out");
    this.#memory.optOut(this.#needProspect(), person, this.#requested(source).ref, this.#agent.id);
    this.#discovery.sync(this.#needProspect());
  }

  /** Everybody may know whom not to contact, but only for the prospect at hand. */
  optOuts(): OptOut[] {
    return this.#memory.optOuts(this.#needProspect());
  }

  /** Requests for approval or pilot orders, without their content. For one prospect, or for all when the lead looks at the whole. */
  actions(kind: "approval_request" | "pilot_order"): Pick<ActionRow, "action_id" | "business_key" | "service" | "state" | "external_id" | "updated_at">[] {
    this.#allowSource(kind === "pilot_order" ? "order_status" : "approval_status");
    if (this.#prospect === null && this.#agent.kind !== "lead") this.#needProspect();
    return this.#memory.actions(kind, this.#prospect ?? undefined).map(({ action_id, business_key, service, state, external_id, updated_at }) => ({ action_id, business_key, service, state, external_id, updated_at }));
  }

  /** What the owner was asked and what became of it, without the content. An answer here allows nothing: the policy gate reads its own records. */
  approvals(): Pick<ApprovalRow, "approval_id" | "state" | "expires_at">[] {
    this.#allowSource("approval_status");
    if (this.#prospect === null && this.#agent.kind !== "lead") this.#needProspect();
    return this.#memory.store.approvals.inState("pending", "approved", "used", "rejected", "expired")
      .filter((row) => this.#prospect === null || row.prospect_id === this.#prospect).map(({ approval_id, state, expires_at }) => ({ approval_id, state, expires_at }));
  }

  /** What the customer of this task agreed to for one product. */
  agreement(product: string): Agreement | undefined {
    this.#allow("read", "operational");
    return this.#memory.agreement(this.#needProspect(), product);
  }

  /** The version and price that an order for this agreement has to state. */
  agreedTerms(agreement: Agreement): Terms | undefined {
    return agreedTerms(this.#memory.store, this.registry, this.#needProspect(), agreement, agreement.acceptedAt);
  }

  /** Prices of an earlier offer that the prospect of this task still holds, for an agent that may see prices. */
  heldPrices(): Passage[] {
    return this.#prospect === null ? [] : heldPassages(this.#memory.store, this.registry, this.#prospect);
  }

  // ---- Discovery (src/discovery/) ----------------------------------------------------------------

  /** Which teams to look at first, and why. It names teams by their ID, and repeats nothing that one said. */
  discoveryPlan(): Plan {
    this.#needWhole("read_pipeline");
    return this.#discovery.plan();
  }

  /** Gives one team of the shortlist to the agent that researches. */
  delegateResearch(prospect: string): string {
    this.#needWhole("delegate_task");
    return this.#discovery.delegate(prospect);
  }

  /** What the owner was asked, answered or still has to be asked. */
  ownerQuestions(exceptRun?: string): OwnerQuestion[] {
    this.#allowSource("discovery_strategy");
    return this.#discovery.ownerQuestions(exceptRun);
  }

  /** What has to be found out about the team of this task. */
  factsToFind(productId?: string): ReturnType<Discovery["facts"]> {
    this.#allowSource("discovery_strategy");
    this.#allow("read", "prospect");
    return this.#discovery.facts(this.#needProspect(), productId);
  }

  /** The listings and messages of the team of this task, word for word. */
  originals(): (Entry<"listing"> | Entry<"message">)[] {
    this.#allowSource("prospect_sources");
    this.#allow("read", "prospect");
    return this.#discovery.originals(this.#needProspect());
  }

  /** Stores answers that stand in those texts, and returns what follows from them for the fit. */
  recordFindings(claimed: readonly Claimed[], runId: string): ReturnType<Discovery["recordFindings"]> & { view: TeamView } {
    this.#needTool("record_findings");
    this.#allow("write", "prospect");
    const prospect = this.#needProspect();
    return { ...this.#discovery.recordFindings(prospect, this.#agent.id, claimed, runId), view: this.#discovery.view(prospect) };
  }

  /** Counts only. Nothing in it names a prospect or repeats what one said. */
  pipelineSummary(): PipelineSummary {
    this.#allowSource("pipeline_summary");
    const memory = this.#memory;
    const prospects = memory.prospects();
    const open = (memory.entries({ kinds: ["commitment"] }) as Entry<"commitment">[]).filter((entry) => entry.value.status === "open");
    const messages = memory.actions("message");
    const all = [...messages, ...memory.actions("approval_request"), ...memory.actions("pilot_order")];
    const { queue } = memory.store;
    return {
      prospects: prospects.length,
      stages: this.#discovery.stages(),
      opted_out: prospects.filter((id) => memory.optOuts(id).length > 0).length,
      open_commitments: open.length,
      overdue_commitments: open.filter((entry) => entry.value.due !== null && entry.value.due < this.today).length,
      messages_sent: messages.filter((action) => action.state === "succeeded").length,
      actions_waiting_for_owner: all.filter((action) => action.state === "needs_owner").length,
      pilot_orders: count(memory.actions("pilot_order").map((action) => action.state)),
      runs: { waiting: queue.runsIn("waiting").length, failed: queue.runsIn("failed").length },
    };
  }

  get #discovery(): Discovery { return new Discovery(this.#memory); }

  #needTool(tool: string): void {
    if (!this.#agent.tools.some((entry) => entry.tool === tool)) throw new AccessError(`${this.#agent.id} does not have the tool ${tool}`);
  }

  /** For work on all teams: only the lead, and only in a task that is about none of them. */
  #needWhole(tool: string): void {
    this.#needTool(tool);
    if (this.#prospect !== null || this.#agent.kind !== "lead") throw new AccessError("only the lead sees all teams, in a task about the business as a whole");
  }

  #allow(what: "read" | "write", scope: MemoryScope): void {
    if (!this.#agent.memory[what].includes(scope)) throw new AccessError(`${this.#agent.id} may not ${what} ${scope} memory`);
  }

  #allowSource(source: string): void {
    if (!this.#agent.context.sources.some((entry) => entry.source === source)) throw new AccessError(`${source} is not in the context recipe of ${this.#agent.id}`);
  }

  #needProspect(): string {
    if (this.#prospect === null) throw new AccessError(`${this.#agent.id} is not working on a prospect in this task`);
    return this.#prospect;
  }

  #requested(source: Source): { ref: string; person: string | null | undefined } {
    try {
      return this.#memory.request(source, this.#prospect);
    } catch (error) {
      throw new AccessError(errorMessage(error));
    }
  }
}

function count(values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const value of values.sort()) out[value] = (out[value] ?? 0) + 1;
  return out;
}
