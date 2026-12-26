import type { RunContext } from "../jobs/worker.ts";
import { agentWith, catalogTool, type About } from "../policy/market.ts";
import type { Registry } from "../registry/load.ts";
import type { Store } from "../store/store.ts";
import { FormError } from "./forms.ts";
import type { Judging } from "./judge.ts";
import { Knowledge, type Mail, type Passage } from "./knowledge.ts";
import type { Part, QuestionId } from "./sentences.ts";
import { serveMail, type Closed } from "./serve.ts";
import { Refused, Work, type MarketParts } from "./work.ts";

/** One thing that is still to do for a customer, and the tool of the catalog that does it. */
export interface Step {
  tool: string;
  /** Its name within the work on the mail. */
  name: string;
  /** Whom to ask what. */
  person?: string;
  question?: QuestionId;
  /** The sentences that a message needs. */
  parts?: Part[];
  /** A text that somebody has to read, and what we had asked. */
  read?: { text: string; asked: string | null };
  /** A case to hold against the owner's rules. */
  facts?: readonly string[];
}
/** Where the work on a mail stands. undecided: only the owner of the market can let it go on, and then this step comes next. */
export type Standing = { state: "done"; closed: Closed } | { state: "open" | "undecided"; steps: Step[] };
/** A step that has happened, with the act that shows it. */
export interface Done extends Step { act: string; result: unknown }

/** Says yes to the steps that a tool does. */
export type Allowed = (step: Step) => boolean;
export const NONE: Allowed = () => false;

class StillOpen extends Error { readonly steps: Step[]; constructor(steps: Step[]) { super("a step is still open"); this.steps = steps; } }
class Undecided extends Error { readonly steps: Step[]; constructor(steps: Step[]) { super("the owner has not decided"); this.steps = steps; } }

/** What is known, with what a look has only thought through. Nothing of that is written. */
class Thought extends Knowledge {
  readonly #own = new Map<string, unknown>();
  override get<T>(key: string): T | undefined { return this.#own.has(key) ? this.#own.get(key) as T : super.get<T>(key); }
  override put(key: string, value: unknown): void { this.#own.set(key, value); }
  override like<T>(prefix: string): { key: string; value: T; at: string }[] {
    const own = [...this.#own].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key: key.slice(prefix.length), value: value as T, at: "" }));
    return [...super.like<T>(prefix).filter(({ key }) => !own.some((each) => each.key === key)), ...own];
  }
}

/**
 * The work on one mail as an agent does it: only the steps that its tool stands for, and it stops before the first other one. serve.ts knows what a sale needs
 * and in which order, and the ledger knows what has happened. So the same code says what is open, keeps an agent from skipping a step, and gives each act the
 * name that it has whoever does it. Without any allowed step it is a look that changes nothing.
 */
export class Stepwise extends Work {
  /** What this use has done, or had done before a restart. */
  readonly done: Done[] = [];
  /** What the market said no to, and why. It has been tried, and is not tried again as it is. */
  readonly refused: { step: Step; why: string }[] = [];
  readonly #allowed: Allowed;
  readonly #look: boolean;
  readonly #extra: readonly Passage[];
  /** Questions that are still to be asked. Those of one group do not depend on each other, so all of them are named at once. */
  #toAsk: Step[] = [];

  constructor(parts: MarketParts, context: RunContext | null, mail: Mail, agent: string, { allowed = NONE, extra = [] }: { allowed?: Allowed; extra?: readonly Passage[] } = {}) {
    super(parts, context ?? NOWHERE, "", mail.lead, { about: { source: mail.source, eventId: mail.eventId }, agent, ...(context ? {} : { know: new Thought(parts.store) }) });
    this.#allowed = allowed;
    this.#look = context === null;
    this.#extra = extra;
  }

  override put(key: string, value: unknown, source: string): void { this.#nobodyMissing(); if (this.#look) this.know.put(key, value, source); else super.put(key, value, source); }
  override tell(name: string, topic: string, text: string, lead: string | null = null): void { this.#nobodyMissing(); if (!this.#look) super.tell(name, topic, text, lead); }
  override extra(step: string): readonly Passage[] { return step === "answer" || step === "handed-over" ? this.#extra : []; }
  override undecided(accepted: boolean): void { const tool = accepted ? "market_submit_order" : "market_quote"; throw new Undecided([{ tool, name: tool }]); }

  override async act(name: string, tool: string, args: Record<string, unknown>, about: Partial<About> & { as: About["as"] }, evidence: string[] = [], origin?: string): Promise<{ id: string; result: unknown } | undefined> {
    const step = stepOf(name, tool, about);
    const known = this.store.actions.get(this.idOf(about.lead ?? "owner", name, origin));
    const settled = known !== undefined && ["succeeded", "failed", "needs_owner"].includes(known.state);
    if (settled && this.#allowed(step)) { if (known.state === "failed") this.refused.push({ step, why: known.last_error ?? "refused" }); else this.done.push({ ...step, act: known.action_id, result: JSON.parse(known.result_json ?? "null") as unknown }); }
    if (settled) return super.act(name, tool, args, about, evidence, origin);
    // The CRM is kept up to date by whoever does the step before it.
    if (step.tool === RECORD) return this.#look ? { id: "", result: null } : super.act(name, tool, args, about, evidence, origin);
    if (this.#allowed(step)) {
      if (!this.#joins(step)) this.#nobodyMissing();
      try {
        const result = await super.act(name, tool, args, about, evidence, origin);
        if (result) this.done.push({ ...step, act: result.id, result: result.result });
        return result;
      } catch (error) { if (error instanceof Refused) this.refused.push({ step, why: error.message }); throw error; }
    }
    if (!this.#joins(step)) throw new StillOpen(this.#toAsk.length > 0 ? this.#toAsk : [step]);
    if (!this.#toAsk.some(({ person, question }) => person === step.person && question === step.question)) this.#toAsk.push(step);
    return undefined;
  }

  override async read<T>(tool: string, args: Record<string, unknown>, form: (data: unknown) => T): Promise<T> {
    this.#nobodyMissing();
    // The desk asks the market for each decision and writes it down (MarketDesk).
    if (tool === "teamchat_get_approval") { const known = this.know.get<T>(`approval:${String(args["approval_id"])}`); if (known !== undefined) return known; }
    // The CRM is looked at by whoever keeps it up to date. A look at our records does not ask it.
    if (tool === "crm_get_lead") { if (this.#look) throw new FormError("the CRM is not asked here"); return super.read(tool, args, form); }
    const step: Step = { tool: READS_FOR[tool] ?? "", name: tool };
    if (!this.#allowed(step)) throw new StillOpen([step]);
    return super.read(tool, args, form);
  }

  /** A text is read by an agent, which reports what it says. Here is only looked whether that has happened. */
  override async judged<T>(name: string, ask: (judge: Judging) => Promise<T>): Promise<T | undefined> {
    this.#nobodyMissing();
    const known = this.know.get<{ value: T }>(judgedKey(this.origin, name));
    if (known) return known.value;
    const open = (step: Omit<Step, "name">): never => { throw new StillOpen([{ ...step, name }]); };
    return ask({
      read: async (_run, text, asked) => open({ tool: READING, read: { text, asked } }), check: async (_run, facts) => open({ tool: CHECKING, facts }),
      plan: async () => { throw new Error("the plan belongs to no mail"); },
    });
  }

  /** Belongs to the questions that are open already, or opens such a group. */
  #joins({ question }: Step): boolean {
    const group = GROUPS.find((each) => question !== undefined && each.includes(question));
    return group !== undefined && this.#toAsk.every((each) => group.includes(each.question!));
  }
  #nobodyMissing(): void { if (this.#toAsk.length > 0) throw new StillOpen(this.#toAsk); }

  /** Goes through the work up to the first step that is not allowed here. */
  async go(mail: Mail): Promise<Standing> {
    this.#toAsk = [];
    try { return { state: "done", closed: await serveMail(this, mail) }; } catch (error) {
      if (error instanceof StillOpen) return { state: "open", steps: error.steps };
      if (error instanceof Undecided) return { state: "undecided", steps: error.steps };
      throw error;
    }
  }
}

export const RECORD = "market_record";
export const READING = "market_report_reading";
export const CHECKING = "market_check_rules";
/** What a customer is asked before a sale, and whom of the owner's side the rules want to be asked. */
const GROUPS: readonly (readonly QuestionId[])[] = [["requirement", "decision"], ["owner-agree"]];
/** The offer belongs to the quote, and the confirmation to the order. */
const MESSAGE_OF: Readonly<Record<string, string>> = { offer: "market_quote", "order-confirmed": "market_submit_order" };
const READS_FOR: Readonly<Record<string, string>> = { calendar_list_slots: "market_book_call", teamchat_get_approval: "market_request_approval", crm_get_delivery_order: "market_submit_order" };
export const judgedKey = (origin: string, name: string): string => `judged:${origin} ${name}`;
export const originOf = ({ source, eventId }: Pick<Mail, "source" | "eventId">): string => `${source}/${eventId}`;

function stepOf(name: string, tool: string, about: Partial<About> & { as: About["as"] }): Step {
  const special = tool === "world_channel_send" ? about.parts?.map((part) => ("say" in part ? MESSAGE_OF[part.say] : undefined)).find((each) => each !== undefined) : undefined;
  return { tool: special ?? catalogTool(tool, about) ?? "", name, ...(tool === "ask_person" ? { person: about.person!, question: about.question! } : {}), ...(about.parts ? { parts: about.parts } : {}) };
}

/** A look has no run: it reads our records, and every way to act or to write is closed before it is reached. */
const NOWHERE: RunContext = { runId: "", event: { source: "", eventId: "", kind: "", payload: null }, lease: { jobId: 0, token: "" }, signal: new AbortController().signal, lastAttempt: false };

/** Where the work on a mail stands now, from our records alone. */
export const standingOf = (parts: MarketParts, mail: Mail): Promise<Standing> => new Stepwise(parts, null, mail, agentWith(parts.registry(), READING)).go(mail);

/** Who does the next step: the agent that is at it if it can, else the first one whose record has the tool. */
export function agentFor(registry: Registry, { tool }: Step, now?: string): string | undefined {
  const can = registry.agents.filter(({ status, tools }) => status === "active" && tools.some((entry) => entry.tool === tool)).map(({ id }) => id);
  return now !== undefined && can.includes(now) ? now : can[0];
}
export const mailOf = (store: Store, eventId: string): Mail | undefined => new Knowledge(store).mails.find((mail) => mail.eventId === eventId);
