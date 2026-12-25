import { statusUpdate } from "../delivery/status.ts";
import { Discovery, type Claimed, type OwnerQuestion } from "../discovery/discovery.ts";
import { PermanentError } from "../errors.ts";
import type { Stage } from "../store/pipeline.ts";
import type { Passage } from "../messages/wording.ts";
import { hasEnded, heldPassages, lastOffers } from "../policy/offers.ts";
import { optOutScope, WANTS_NO_MESSAGES } from "../policy/opt-out.ts";
import { orderFor } from "../policy/order.ts";
import type { Registry } from "../registry/load.ts";
import type { Agent } from "../registry/schema.ts";
import { corrections, rejections, type Correction } from "../schedule/corrections.ts";
import { achieved, currentWeek, endOfWeek, type Numbers } from "../schedule/progress.ts";
import { Sales, type SalesPlan } from "../sales/sales.ts";
import type { Choices, MessageOptions } from "../messages/templates.ts";
import type { ActionRow } from "../store/actions.ts";
import type { ApprovalRow } from "../store/approvals.ts";
import { errorMessage } from "../util.ts";
import type { Agreement, ForgetResult, Memory, OptOut } from "./memory.ts";
import { KINDS, ProspectId, type Entry, type Kind, type MemoryScope, type MemoryWrite, type Source, type Turn } from "./schema.ts";

interface EventRef { source: string; eventId: string }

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

  /**
   * Any person of a team can opt out a colleague or the whole team. Their words decide how far it reaches: an agent can make it wider, but
   * not narrower than what they wrote. Returns whom it concerns; null is the whole team.
   */
  optOut(person: string | null, source: Source, also: readonly EventRef[] = []): string | null {
    this.#needTool("set_opt_out");
    const prospect = this.#needProspect();
    const messages = this.#memory.entries({ prospect, kinds: ["message"] }) as Entry<"message">[];
    const all = [source, ...also.toReversed().map((event) => ({ event }))].map((each) => { const { ref } = this.#requested(each); return { ref, message: messages.find((entry) => entry.source === `event ${ref}`) }; });
    const { ref, message } = all.find((entry) => entry.message && WANTS_NO_MESSAGES.test(entry.message.value.text)) ?? all[0]!;
    const scope = message ? optOutScope(message.value.text, message.person, person) : person;
    this.#memory.optOut(prospect, scope, ref, this.#agent.id);
    this.#discovery.sync(prospect);
    return scope;
  }

  /** Everybody may know whom not to contact, but only for the prospect at hand. */
  optOuts(): OptOut[] {
    return this.#memory.optOuts(this.#needProspect());
  }

  /** True while the customer of this task has written and nothing has gone back to them. */
  owesAnswer(): boolean {
    return this.#prospect !== null && this.#sales.owedAnswer(this.#prospect) !== undefined;
  }

  /** Requests for approval or pilot orders, without their content. For one prospect, or for all when the lead looks at the whole. */
  actions(kind: "approval_request" | "pilot_order"): Pick<ActionRow, "action_id" | "business_key" | "service" | "state" | "external_id" | "updated_at">[] {
    this.#allowSource(kind === "pilot_order" ? "order_status" : "approval_status");
    if (this.#prospect === null && this.#agent.kind !== "lead") this.#needProspect();
    return this.#memory.actions(kind, this.#prospect ?? undefined).map(({ action_id, business_key, service, state, external_id, updated_at }) => ({ action_id, business_key, service, state, external_id, updated_at }));
  }

  /** What became of the orders that a channel accepted: the state, and no word of the channel. */
  deliveries(): { order: string; product: string; state: string; since: string; release: string | null }[] {
    this.#allowSource("order_status");
    if (this.#prospect === null && this.#agent.kind !== "lead") this.#needProspect();
    return this.#memory.store.deliveries.all(this.#prospect ?? undefined).map(({ action_id, product, state, changed_at, release }) => ({ order: action_id, product, state, since: changed_at, release }));
  }

  /** What the customer of this task is told about the change that the task is about, and who gets it: whoever wrote to us last. */
  statusUpdate(event: { source: string; eventId: string }): { text: string; person: string | null; evidence: string[] } {
    this.#needTool("send_status_update");
    const prospect = this.#needProspect();
    const last = this.#memory.entries({ prospect, kinds: ["message"] }).at(-1);
    return { ...statusUpdate(this.#memory.store, this.registry, prospect, event), person: last?.person ?? null };
  }

  /** What the owner was asked and what became of it, without the content. An answer here allows nothing: the policy gate reads its own records. */
  approvals(): Pick<ApprovalRow, "approval_id" | "state" | "expires_at">[] {
    this.#allowSource("approval_status");
    if (this.#prospect === null && this.#agent.kind !== "lead") this.#needProspect();
    return this.#memory.store.approvals.inState("pending", "approved", "used", "rejected", "expired")
      .filter((row) => this.#prospect === null || row.prospect_id === this.#prospect).map(({ approval_id, state, expires_at }) => ({ approval_id, state, expires_at }));
  }

  /** What the owner wants this agent to do differently, and what they rejected about the prospect of this task. */
  ownerCorrections(): { lasting: Correction[]; rejected: ReturnType<typeof rejections> } {
    this.#allowSource("owner_style_notes");
    return { lasting: corrections(this.#memory, this.#agent.id), rejected: this.#prospect === null ? [] : rejections(this.#memory, this.#prospect) };
  }

  /** What the customer of this task agreed to for one product. */
  agreement(product: string): Agreement | undefined {
    this.#allow("read", "operational");
    return this.#memory.agreement(this.#needProspect(), product);
  }

  /** The one order that follows from what the customer of this task agreed to, or why there is none. */
  pilotOrder(product: string): ReturnType<typeof orderFor> {
    this.#allow("read", "operational");
    return orderFor(this.#memory, this.#needProspect(), product);
  }

  /** Prices of an earlier offer that the prospect of this task still holds, for an agent that may see prices. */
  heldPrices(): Passage[] {
    return this.#prospect === null ? [] : heldPassages(this.#memory.store, this.registry, this.#prospect);
  }

  /** The newest offer of each product to the prospect of this task, and whether it can still be accepted. */
  offers(): { product: string; made: string; until: string | null; ended: boolean }[] {
    const { store } = this.#memory;
    return this.#prospect === null ? [] : lastOffers(store, this.#prospect).map((offer) => ({ product: offer.product, made: offer.made_at.slice(0, 10), until: offer.valid_until?.slice(0, 10) ?? null, ended: hasEnded(offer, store.clock().toISOString()) }));
  }

  // ---- Discovery (src/discovery/) ----------------------------------------------------------------

  /** Which teams to look at first, and why. It names teams by their ID, and repeats nothing that one said. */
  plan(): SalesPlan {
    this.#needWhole("read_pipeline");
    return this.#sales.plan();
  }

  /** Gives one team of the plan to the agent that works on it next. */
  delegate(prospect: string): string {
    this.#needWhole("delegate_task");
    return this.#sales.delegate(prospect);
  }

  /** Writes down what the lead expects until the end of this week. Once: a forecast that could be changed later would show nothing. */
  recordForecast(expected: Numbers, reason: string, runId: string): string {
    this.#needWhole("record_forecast");
    const { store } = this.#memory;
    const week = currentWeek(this.#memory);
    if (week === undefined) throw new AccessError("the owner's sales cycle is not running, so there is nothing to forecast");
    if (store.schedule.forecasts().some((entry) => entry.week === week)) return `The forecast for week ${week} is on record already and stays as it is.`;
    store.schedule.forecast(week, endOfWeek(store, week)!, expected, achieved(this.#memory), reason, runId);
    return `The forecast for week ${week} is recorded. It is compared with what came when the week is over.`;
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

  /** Stores answers that stand in those texts, and returns what follows from them for the fit. about: the text meant when a claim names none. */
  recordFindings(claimed: readonly Claimed[], runId: string, about?: EventRef, also: readonly EventRef[] = []): ReturnType<Discovery["recordFindings"]> {
    this.#needTool("record_findings");
    this.#allow("write", "prospect");
    const result = this.#discovery.recordFindings(this.#needProspect(), this.#agent.id, claimed, runId, about, also);
    this.#sales.refresh(this.#needProspect());
    return result;
  }

  /** The facts that an offer they accepted still lacks before it can be ordered. */
  missingForOrder(): string[] {
    this.#allow("read", "prospect");
    return this.#sales.missingFacts(this.#needProspect());
  }

  // ---- Outreach and conversation (src/sales/) ------------------------------------------------------

  /** What the next message that nobody asked for may contain, or the reason why there may be none. */
  messageOptions(runId?: string): MessageOptions {
    this.#allow("read", "prospect");
    return this.#sales.messageOptions(this.#needProspect(), runId);
  }

  compose(choices: Choices, runId: string): ReturnType<Sales["compose"]> {
    this.#allow("read", "prospect");
    return this.#sales.compose(this.#needProspect(), choices, runId);
  }

  recordDecision(event: EventRef, decision: Parameters<Sales["recordDecision"]>[3], also: readonly EventRef[] = []): string {
    this.#needTool("record_decision");
    const note = this.#sales.recordDecision(this.#needProspect(), this.#agent.id, event, decision, also);
    this.#discovery.sync(this.#needProspect());
    return note;
  }

  addScope(scope: string): string {
    this.#needTool("record_decision");
    return this.#sales.addScope(this.#needProspect(), this.#agent.id, scope);
  }

  recordCommitment(event: EventRef, commitment: Parameters<Sales["recordCommitment"]>[3], also: readonly EventRef[] = []): string {
    this.#allow("write", "operational");
    return this.#sales.recordCommitment(this.#needProspect(), this.#agent.id, event, commitment, also);
  }

  planCall(event: EventRef, call: Parameters<Sales["planCall"]>[2], runId: string, also: readonly EventRef[] = []): ReturnType<Sales["planCall"]> {
    this.#needTool("book_call");
    return this.#sales.planCall(this.#needProspect(), event, call, runId, also);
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
  get #sales(): Sales { return new Sales(this.#memory); }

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
