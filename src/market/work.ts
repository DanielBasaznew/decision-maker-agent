import { ActionFailedError, ActionUncertainError, type ActionRunner } from "../actions/runner.ts";
import { NotAuthorizedError, StoppedError, TimedWaitError, ToolRefusal, WaitError } from "../errors.ts";
import type { RunContext } from "../jobs/worker.ts";
import type { Logger } from "../log.ts";
import { ModelCancelledError, ModelUnavailableError } from "../model/errors.ts";
import type { ModelGateway } from "../model/gateway.ts";
import { agentWith, catalogTool, type About } from "../policy/market.ts";
import type { Registry } from "../registry/load.ts";
import { actionId } from "../store/actions.ts";
import type { Store } from "../store/store.ts";
import type { WorldAccess } from "../world/client.ts";
import { READ_ONLY_TOOLS } from "../world/read-only.ts";
import { FormError } from "./forms.ts";
import { Judge, type Judging } from "./judge.ts";
import { Knowledge, type Passage } from "./knowledge.ts";
import { ACT_MS, marketService, readBeside, READ_MS, serviceName, withMarket, type MarketPayload } from "./wire.ts";

export interface MarketParts {
  store: Store;
  registry: () => Registry;
  actions: ActionRunner;
  gateway: (registry: Registry) => ModelGateway;
  log: Logger;
  /** The world of the current session, or null when it is over or its token cannot be used. */
  access: () => (WorldAccess & { session: string }) | null;
  /** Told about each answer to a tool that only reads, for the evidence of the session. */
  onRead?: (read: { tool: string; arguments: Record<string, unknown>; answer: unknown }) => void;
  timeoutMs?: number;
  /** The operator's own setting: the owner of the market may decide in the place of somebody whom their rules want to be asked and who cannot be reached. */
  ownerStandsIn?: boolean;
  /** false: the fixed order of serve.ts works alone, as before ADR-15. For comparisons. */
  agents?: boolean;
}

interface WorkOptions {
  /** What the acts follow from and are named after, when that is not the event of the run: the mail that an agent works on. */
  about?: { source: string; eventId: string };
  /** The agent whose run this is. Without it, the holder of the tool of each act counts, and the run is recorded here. */
  agent?: string;
  know?: Knowledge;
}

/** The market said no to this one act. It did not happen, and nobody sends it again as it is. */
export class Refused extends ToolRefusal {}
/** The market is down for a while. */
class Outage extends Error {}
const AGAIN_MS = 5_000;
const EVIDENCE = 8;
/** So long a question of a customer waits for a model, in real time. A mail comes every two minutes. */
const MODEL_PATIENCE_MS = 240_000;

/** What one run of the market can do: read, act through the ledger, and ask a model. A run that starts again finds what it has done and goes on after it. */
export class Work {
  readonly store: Store;
  readonly registry: Registry;
  readonly know: Knowledge;
  readonly log: Logger;
  readonly #parts: MarketParts;
  readonly #context: RunContext;
  readonly #judge: () => Judge;
  readonly #agent: string | undefined;
  readonly #about: { source: string; eventId: string };

  /** tool: the tool of the catalog whose holder does this work. */
  constructor(parts: MarketParts, context: RunContext, tool: string, lead: string | null, { about, agent: agentId, know }: WorkOptions = {}) {
    this.#parts = parts;
    this.#context = context;
    this.store = parts.store;
    this.registry = parts.registry();
    this.know = know ?? new Knowledge(parts.store);
    this.#agent = agentId;
    this.#about = about ?? { source: context.event.source, eventId: context.event.eventId };
    this.log = parts.log.child({ run_id: context.runId });
    const agent = agentWith(this.registry, tool);
    if (agentId === undefined) this.fenced(() => { const { first } = this.store.agentRuns.start(context.runId, agent, lead); this.store.agentRuns.addStep(context.runId, first ? "started" : "resumed", { agent, trigger: context.event.kind, versions: this.registry.versions, prospect: lead, event: `${context.event.source}/${context.event.eventId}`, market: true }); });
    this.#judge = () => new Judge(parts.gateway(this.registry), this.registry, this.know, this.store.clock().toISOString().slice(0, 10), (count) => this.tell("passages", "market", `${count} sentences of the owner's pages do not fit into a request to the model and were left out of it.`));
  }

  fenced<T>(write: () => T): T { return this.store.queue.fenced(this.#context.lease, write); }
  put(key: string, value: unknown, source: string): void { this.fenced(() => this.know.put(key, value, source)); }
  tell(name: string, topic: string, text: string, lead: string | null = null): void { this.fenced(() => this.store.notices.tell(`market:${name}`, topic, text, ...(lead ? [lead] as const : []))); }
  assertRunning(): void { this.#context.signal.throwIfAborted(); }
  get lastAttempt(): boolean { return this.#context.lastAttempt; }
  get runId(): string { return this.#context.runId; }
  /** What the steps of this work are named after. */
  get origin(): string { return `${this.#about.source}/${this.#about.eventId}`; }
  /** Sentences of the owner that go into this answer beside those that it needs. An agent chooses them. */
  extra(_step: string): readonly Passage[] { return []; }
  /** The market has refused a question to this ID because it knows nobody of that name. */
  isUnknown(person: string): boolean {
    return this.store.db.get("SELECT 1 FROM action_ledger WHERE kind = 'market' AND state = 'failed' AND payload_json ->> '$.tool' = 'ask_person' AND payload_json ->> '$.arguments.persona_id' = ? AND last_error LIKE '%persona_unknown:%'", person) !== undefined;
  }
  /** Called when the owner of the market has been asked and has not decided. The work of an agent stops there and waits. */
  undecided(_accepted: boolean): void {}

  /** Several reads over one connection. Only tools that change nothing. */
  async reading<T>(work: (read: (tool: string, args?: Record<string, unknown>) => Promise<unknown>) => Promise<T>, signal = this.#context.signal): Promise<T> {
    const world = this.#world();
    return withMarket(world, { timeoutMs: this.#parts.timeoutMs ?? READ_MS, signal }, (call) => work(async (tool, args = {}) => {
      if (!READ_ONLY_TOOLS.has(tool)) throw new Error(`${tool} is not a tool that only reads`);
      signal.throwIfAborted();
      const answer = await call(tool, args);
      this.#parts.onRead?.({ tool, arguments: args, answer });
      if (answer.ok) return answer.data;
      if (/unavailable|outage|time_?out|temporar|busy|rate_limit|too_many/i.test(answer.code)) throw new Outage(`${tool}: ${answer.code}`);
      throw new Refused(`${tool}: ${answer.code}: ${answer.message}`.slice(0, 300));
    }));
  }

  /** One read. While the service is down, the run waits. A decision of the owner is read over another connection as well when the first one is silent, because an order can hang on it. */
  async read<T>(tool: string, args: Record<string, unknown>, form: (data: unknown) => T): Promise<T> {
    try {
      const once = (signal: AbortSignal) => this.reading((read) => read(tool, args), signal);
      const { signal } = this.#context;
      return form(await (tool === "teamchat_get_approval" ? readBeside(once, { timeoutMs: this.#parts.timeoutMs ?? READ_MS, signal }) : once(signal)));
    } catch (error) {
      if (error instanceof Refused || error instanceof FormError) throw error;
      this.#context.signal.throwIfAborted();
      throw this.wait(`market:${tool}`, error instanceof Outage ? error.message : `${tool} gave no answer`);
    }
  }

  /**
   * One act. step names it within what the run is about, so the same step of a run that starts again is the same act. It throws Refused when the market
   * said no, NotAuthorizedError when a rule forbids it, and waits when the result is open. undefined: nobody can find out what became of it, and it is not repeated.
   */
  async act(step: string, tool: string, args: Record<string, unknown>, about: Partial<About> & { as: About["as"] }, evidence: string[] = [], origin?: string): Promise<{ id: string; result: unknown } | undefined> {
    const { runId, lease, signal } = this.#context;
    const full: About = { lead: null, person: null, product: null, mail: null, ...about };
    const listed = catalogTool(tool, full);
    const own = this.#agent !== undefined && this.registry.agent(this.#agent).tools.some((entry) => entry.tool === listed) ? this.#agent : undefined;
    const agent = own ?? agentWith(this.registry, listed);
    const key = `${origin ?? this.origin} ${step}`;
    const scope = full.lead ?? "owner";
    const world = this.#world();
    const payload = { session: world.session, tool, arguments: args, about: full as unknown as Record<string, unknown> } satisfies MarketPayload;
    const trace = (status: string, action: string | null, reason?: string) => this.fenced(() => this.store.agentRuns.addStep(runId, "tool", { tool, status, does: "act", agent, action, occasion: key, evidence: evidence.slice(0, EVIDENCE), ...(reason ? { reason } : {}) }));
    const known = this.store.actions.get(actionId("market", scope, key));
    // It happened with the content it had then. A price or a reason that has changed since does not make it another act.
    if (known?.state === "succeeded") return { id: known.action_id, result: JSON.parse(known.result_json ?? "null") as unknown };
    if (known?.state === "failed") throw new Refused(known.last_error ?? "refused");
    if (known?.state === "needs_owner") return undefined;
    try {
      const done = await this.#parts.actions.perform(runId, lease, {
        kind: "market", scope, key, service: serviceName(tool), payload, registryVersions: this.registry.versions,
        basis: { agent, tool: listed ?? tool, occasion: this.#about, product: full.product, evidence },
      }, marketService(tool, this.#parts.access, this.#parts.timeoutMs ?? ACT_MS), signal);
      trace("done", done.actionId);
      return { id: done.actionId, result: done.result };
    } catch (error) {
      if (error instanceof ActionFailedError) { trace("failed", null, error.message.slice(0, 300)); throw new Refused(error.message); }
      if (error instanceof NotAuthorizedError) { trace("refused", null, error.message.slice(0, 300)); throw error; }
      if (error instanceof ActionUncertainError) throw this.wait(`market:${tool}`, error.message);
      if (error instanceof WaitError && error.waitingFor.startsWith("budget:")) throw error;
      if (error instanceof WaitError) {
        trace("failed", null, "the result is unknown, and it is not repeated");
        this.tell(`unclear:${key}`, "market", `${tool} for ${scope} got no clear answer, and it is not repeated.`, full.lead);
        return undefined;
      }
      throw error;
    }
  }

  /** Another message of the same customer has led to a request that is still being worked on, for example while the owner decides. */
  isUnderWay({ lead, eventId }: { lead: string; eventId: string }): boolean {
    // Only what they wrote before. A later message that waits for this one is no reason to drop this one.
    const mails = this.know.mails;
    return mails.slice(0, mails.findIndex((mail) => mail.eventId === eventId)).some((mail) => mail.lead === lead && this.know.get(`closed:${mail.eventId}`) === undefined) && this.store.db.get("SELECT 1 FROM action_ledger WHERE kind = 'market' AND scope = ? AND payload_json ->> '$.tool' IN ('crm_create_quote', 'teamchat_request_approval')", lead) !== undefined;
  }

  /** The ledger's ID of a step of this run. */
  idOf(scope: string, step: string, origin?: string): string { return actionId("market", scope, `${origin ?? this.origin} ${step}`); }

  /**
   * The judgement of a model, kept so that a run that starts again does not ask twice. undefined: no model answered. patient: fixed patterns cannot replace it,
   * so the run waits a few minutes for a model before it goes on without one. That helps only while no model answers. An answer that cannot be used, a limit of
   * the owner or a refused key stays the same, so nobody waits for them.
   */
  async judged<T>(step: string, ask: (judge: Judging) => Promise<T>, patient = false): Promise<T | undefined> {
    const { runId, signal } = this.#context;
    const key = `judged:${this.origin} ${step}`;
    const known = this.know.get<{ value: T }>(key);
    if (known) return known.value;
    try {
      const judge = this.#judge();
      const value = await ask(judge);
      this.fenced(() => { this.know.put(key, { value }, "model"); this.store.agentRuns.addStep(runId, "model", { ...judge.last, purpose: step, turn: 1 }); });
      return value;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof StoppedError) throw error;
      const silent = error instanceof ModelUnavailableError || error instanceof ModelCancelledError || error instanceof TimedWaitError;
      if (patient && silent) {
        const since = this.know.get<string>(`${key} since`) ?? this.store.wall().toISOString();
        this.put(`${key} since`, since, "market");
        const now = this.store.wall().getTime();
        const next = Math.max(now + 20_000, error instanceof TimedWaitError ? error.until.getTime() : 0);
        if (next - Date.parse(since) < MODEL_PATIENCE_MS) throw new TimedWaitError("market:model", "no model answers now", new Date(next));
      }
      this.log.warn("no judgement of a model; fixed patterns decide", { step, error });
      this.tell(silent ? "model" : "model-answer", "market", silent ? "A model did not answer in time, so fixed patterns read a message of a customer. Open questions go to the owner." : "An answer of a model could not be used, so fixed patterns read a message of a customer. Open questions go to the owner.");
      return undefined;
    }
  }

  wait(what: string, why: string, ms = AGAIN_MS): TimedWaitError { return new TimedWaitError(what, why.slice(0, 300), new Date(this.store.wall().getTime() + ms)); }

  #world(): WorldAccess & { session: string } {
    const world = this.#parts.access();
    if (!world) throw new Refused("no session with a usable world is open");
    return world;
  }
}
